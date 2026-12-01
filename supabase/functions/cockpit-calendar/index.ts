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


 try {
 const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw Error("Configuration missing");return v};
 const admin=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:row,error:db}=await admin.from("cockpit_oauth").select("refresh_token").eq("owner_id",owner).eq("provider","microsoft").maybeSingle();
 if(db)throw Error("Token storage unavailable");
 if(!row?.refresh_token)return reply(200,{sources:{Microsoft:"not_connected"},agenda:[]});
 const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const raw=decode(env("COCKPIT_TOKEN_KEY"));if(raw.length!==32)throw Error("Invalid key");
 const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
 const aad=new TextEncoder().encode(owner+":microsoft");
 const [version,iv,cipher]=row.refresh_token.split(".");if(version!=="v1")throw Error("Token format");
 const refresh=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(iv),additionalData:aad},key,decode(cipher)));
 const r=await fetch("https://login.microsoftonline.com/"+encodeURIComponent(env("MS_TENANT_ID"))+"/oauth2/v2.0/token",{method:"POST",body:new URLSearchParams({client_id:env("MS_CLIENT_ID"),client_secret:env("MS_CLIENT_SECRET"),grant_type:"refresh_token",refresh_token:refresh,scope:"https://graph.microsoft.com/Calendars.ReadBasic https://graph.microsoft.com/User.Read offline_access"}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Microsoft token HTTP "+r.status);const t=await r.json();if(!t.access_token)throw Error("Missing access token");
 const graph=async(u:string)=>{const a=await fetch(u,{headers:{Authorization:"Bearer "+t.access_token,Prefer:'outlook.timezone="W. Europe Standard Time"'},signal:AbortSignal.timeout(15000)});if(!a.ok)throw Error("Graph HTTP "+a.status);return a.json()};
 const me=await graph("https://graph.microsoft.com/v1.0/me?$select=userPrincipalName");if(String(me.userPrincipalName).toLowerCase()!==env("MS_ALLOWED_EMAIL").trim().toLowerCase())throw Error("Account mismatch");
 if(t.refresh_token){const nonce=crypto.getRandomValues(new Uint8Array(12));const enc=await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,additionalData:aad},key,new TextEncoder().encode(t.refresh_token));const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));const {error:e}=await admin.from("cockpit_oauth").update({refresh_token:"v1."+b64(nonce)+"."+b64(new Uint8Array(enc))}).eq("owner_id",owner).eq("provider","microsoft").eq("refresh_token",row.refresh_token);if(e)throw Error("Token update failed");}
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const next=new Date(today+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+1);const tomorrow=next.toISOString().slice(0,10);
 const offset=(d:string)=>{const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Rome",timeZoneName:"longOffset"}).formatToParts(new Date(d+"T00:00:00Z"));return parts.find(p=>p.type==="timeZoneName")!.value.replace("GMT","")};
 const u=new URL("https://graph.microsoft.com/v1.0/me/calendarView");u.search=new URLSearchParams({startDateTime:today+"T00:00:00"+offset(today),endDateTime:tomorrow+"T00:00:00"+offset(tomorrow),"$select":"id,subject,start,end,isAllDay,isCancelled,webLink,iCalUId","$top":"100"}).toString();
 let link=u.href,count=0;const agenda:object[]=[];do{const p=await graph(link);for(const x of p.value||[]){if(x.isCancelled)continue;const time=x.isAllDay?"":x.start?.dateTime?.slice(11,16)||"";agenda.push({title:x.subject||"Appuntamento",scope:"Consulenza",source:"Microsoft NG",time,period:time?(time<"13:00"?"Mattina":"Pomeriggio"):"Senza orario",dueDate:today,url:x.webLink,uid:x.iCalUId});}link=p["@odata.nextLink"]||"";if(link&&!link.startsWith("https://graph.microsoft.com/"))throw Error("Invalid pagination");count++;}while(link&&count<10);
 return reply(200,{date:today,sources:{Microsoft:link?"partial":"ok"},agenda});
 }catch(e){console.warn("Calendar diagnostic:",e instanceof Error?e.message:"Unknown");return reply(200,{sources:{Microsoft:"unavailable"},agenda:[]});}
});