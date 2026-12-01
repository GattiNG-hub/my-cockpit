import { createClient } from "npm:@supabase/supabase-js@2";
Deno.serve(async (req) => {
 const headers = {"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":"https://gatting-hub.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
 const reply=(status:number,body:object)=>new Response(JSON.stringify(body),{status,headers});
 if(req.method!=="POST") return reply(405,{error:"POST required"});
 const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!token) return reply(401,{error:"Unauthorized"});
 const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!anon) return reply(503,{error:"Auth configuration missing"});
 const client=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.getUser(token);
 if(error||!data.user) return reply(401,{error:"Unauthorized"});
 const owner=Deno.env.get("COCKPIT_OWNER_ID");
 if(!owner||data.user.id!==owner) return reply(403,{error:"Forbidden"});

 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const agenda:object[]=[];const sources:Record<string,string>={};
 const request=async(url:string,init:RequestInit)=>{const r=await fetch(url,{...init,signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("HTTP "+r.status);return await r.json()};
 const period=(date:string,time:string,labels:string[])=>date<today?"Arretrati":time?(time<"13:00"?"Mattina":"Pomeriggio"):labels.some(x=>["Mattina","AM – Mattina"].includes(x))?"Mattina":labels.some(x=>["Pomeriggio","PM – Pomeriggio"].includes(x))?"Pomeriggio":"Senza orario";
 try{
 const key=Deno.env.get("LINEAR_API_KEY");if(!key)throw Error("Secret missing");
 let cursor=null;let count=0;do{
 const j=await request("https://api.linear.app/graphql",{method:"POST",headers:{Authorization:key,"Content-Type":"application/json"},body:JSON.stringify({query:"query($cursor:String){viewer{assignedIssues(first:50,after:$cursor){nodes{identifier title dueDate url state{type} labels{nodes{name}}} pageInfo{hasNextPage endCursor}}}}",variables:{cursor}})});
 if(j.errors||!j.data?.viewer?.assignedIssues)throw Error("GraphQL error");const p=j.data.viewer.assignedIssues;
 for(const x of p.nodes){if(!x.dueDate||x.dueDate>today||["completed","canceled"].includes(x.state?.type))continue;agenda.push({title:x.identifier+" · "+x.title,scope:"Consulenza",period:period(x.dueDate,"",x.labels.nodes.map((l:{name:string})=>l.name)),dueDate:x.dueDate,source:"Linear",url:x.url});}
 cursor=p.pageInfo.hasNextPage?p.pageInfo.endCursor:null;count++;
 }while(cursor&&count<20);sources.Linear=cursor?"partial":"ok";
 }catch(e){sources.Linear="unavailable";console.warn("Linear diagnostic:",e instanceof Error?e.message:"Unknown error");}
 try{
 const key=Deno.env.get("TODOIST_API_KEY");if(!key)throw Error("Secret missing");let cursor=null;let count=0;do{
 const u=new URL("https://api.todoist.com/api/v1/tasks");u.searchParams.set("limit","100");if(cursor)u.searchParams.set("cursor",cursor);
 const j=await request(u.href,{headers:{Authorization:"Bearer "+key}});if(!Array.isArray(j.results))throw Error("Unexpected response");
 for(const x of j.results){if(!x.due?.date||x.is_completed||x.checked)continue;let date=x.due.date.slice(0,10),time="";const dt=x.due.datetime|| (x.due.date.includes("T")?x.due.date:null);if(dt){const d=new Date(dt);if(!Number.isNaN(d.valueOf())){date=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);time=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);}}if(date>today)continue;agenda.push({title:x.content,scope:"Personale",period:period(date,time,x.labels||[]),time,dueDate:date,source:"Todoist",url:"https://app.todoist.com/app/task/"+encodeURIComponent(x.id)});}
 cursor=j.next_cursor;count++;
 }while(cursor&&count<20);sources.Todoist=cursor?"partial":"ok";
 }catch{sources.Todoist="unavailable";}
 return reply(200,{date:today,agenda,sources});
});