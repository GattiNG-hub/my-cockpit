import { createClient } from "npm:@supabase/supabase-js@2";
import { eventDays, rangeMetadata, readCalendarRange } from "../_shared/calendar-range.ts";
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
 const range=await readCalendarRange(req);
 if(!range)return reply(400,{error:"Invalid calendar range"});
 const metadata=rangeMetadata(range);
 const deadline=AbortSignal.timeout(25000);
 const timeout=()=>AbortSignal.any([deadline,req.signal,AbortSignal.timeout(10000)]);


 const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw Error("configuration");return v};
 const agenda:object[]=[],sources:Record<string,string>={"Google 1":"not_connected","Google 2":"not_connected"},calendars:object[]=[];
 try{
 const admin=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const raw=Uint8Array.from(atob(env("COCKPIT_TOKEN_KEY")),c=>c.charCodeAt(0));if(raw.length!==32)throw Error("key");
 const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"]);
 const dec=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const allowed=env("GOOGLE_ALLOWED_EMAILS").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
 for(const email of allowed){
 const provider="google:"+email;const label=email.startsWith("gattinicola79@")?"Google 1":"Google 2";
 try{
 const {data:row,error:e}=await admin.from("cockpit_oauth").select("refresh_token").eq("owner_id",owner).eq("provider",provider).maybeSingle();
 if(e)throw Error("storage");if(!row?.refresh_token){sources[label]="not_connected";continue;}
 const [v,iv,cipher]=row.refresh_token.split(".");if(v!=="v1")throw Error("format");
 const refresh=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:dec(iv),additionalData:new TextEncoder().encode(owner+":"+provider)},key,dec(cipher)));
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:env("GOOGLE_CLIENT_ID"),client_secret:env("GOOGLE_CLIENT_SECRET"),grant_type:"refresh_token",refresh_token:refresh}),signal:timeout()});
 if(!r.ok){sources[label]=r.status===400?"reauthorize":"unavailable";continue;}const t=await r.json();
 const get=async(u:string)=>{const a=await fetch(u,{headers:{Authorization:"Bearer "+t.access_token},signal:timeout()});if(!a.ok)throw Error("Google HTTP "+a.status);return a.json()};
 const me=await get("https://openidconnect.googleapis.com/v1/userinfo");if(me.email_verified!==true||String(me.email).toLowerCase()!==email)throw Error("identity");
 const list: any[]=[];let page="",pages=0;do{const u=new URL("https://www.googleapis.com/calendar/v3/users/me/calendarList");u.search=new URLSearchParams({maxResults:"250",...(page?{pageToken:page}:{})}).toString();const j=await get(u.href);list.push(...(j.items||[]));page=j.nextPageToken||"";pages++;}while(page&&pages<10);
 if(page)throw Error("calendar pagination");
 const rules=email==="gattinicola79@gmail.com"?[["NG","Consulenza"],["Gestione Ragazzi","Personale"],["Compleanni da ricordare","Personale"],["FamigliaGatti","Personale"]]:email==="nicola@famigliagatti.com"?[["@primary","Personale"],["Bar-Ga","Personale"]]:[];
 let partial=false;
 for(const [name,scope] of rules){
   const matches=list.filter(c=>name==="@primary"?c.primary===true:c.summary===name);
   if(matches.length!==1){partial=true;calendars.push({account:label,name,status:"missing_or_ambiguous"});continue;}
   const c=matches[0];
   let page="",pages=0,calendarStatus="ok";
   try{
     do{
       const u=new URL("https://www.googleapis.com/calendar/v3/calendars/"+encodeURIComponent(c.id)+"/events");
       u.search=new URLSearchParams({timeMin:range.start.toISOString(),timeMax:range.end.toISOString(),singleEvents:"true",timeZone:"Europe/Rome",maxResults:"250",...(page?{pageToken:page}:{})}).toString();
       const j=await get(u.href);
       if(j.items!==undefined&&!Array.isArray(j.items))throw Error("Invalid calendar response");
       for(const x of j.items||[]){
         if(x.status==="cancelled")continue;
         try {
           agenda.push(...eventDays(range,{title:x.summary||"Appuntamento",scope,source:"Google "+name,url:x.htmlLink,uid:x.iCalUID,busyState:x.transparency==="transparent"?"free":undefined},
             x.start?.dateTime?{start:new Date(x.start.dateTime),end:new Date(x.end?.dateTime),allDay:false}:{start:x.start?.date,end:x.end?.date,allDay:true}));
         }catch{calendarStatus="partial";}
       }
       page=j.nextPageToken||"";
       pages++;
     }while(page&&pages<10);
     if(page)calendarStatus="partial";
   }catch{calendarStatus="unavailable";}
   if(calendarStatus!=="ok")partial=true;
   calendars.push({account:label,name,status:calendarStatus});
 }
 sources[label]=partial?"partial":"ok";
 }catch{sources[label]="unavailable";}
 }
 return reply(200,{...metadata,sources,agenda,calendars});
 }catch{return reply(503,{error:"Google configuration unavailable"});}
});