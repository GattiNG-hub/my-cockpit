import { createClient } from "npm:@supabase/supabase-js@2";
async function cockpit_tasks(url:string,owner:string){
 const reply=(status:number,body:object)=>({status,body});


 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const agenda:object[]=[];const sources:Record<string,string>={};
 const deadline = Date.now() + 45000;
 let failure = "unexpected_response";
 let pages = 0;
 const request = async (url: string, init: RequestInit) => {
   for (let attempt = 1; attempt <= 3; attempt++) {
     const remaining = deadline - Date.now();
     if (remaining <= 0) {
       failure = "time_budget";
       break;
     }
     let response: Response | undefined;
     let retryDelay = 500 * 2 ** (attempt - 1);
     try {
       response = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.min(remaining, 10000)) });
     } catch (error) {
       failure = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
         ? "timeout" : "network";
     }
     if (response?.ok) {
       failure = "invalid_response";
       return await response.json();
     }
     if (response) {
       failure = "http_" + response.status;
       const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
       if (!retryable) break;
       const header = response.headers.get("Retry-After");
       if (header) {
         const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
         if (Number.isFinite(delay)) retryDelay = Math.max(retryDelay, delay);
       } else if (response.status === 429) {
         const error = await response.json().catch(() => null);
         const seconds = error?.error_extra?.retry_after;
         if (typeof seconds === "number" && Number.isFinite(seconds)) {
           retryDelay = Math.max(retryDelay, seconds * 1000);
         }
       }
     }
     if (attempt === 3 || retryDelay >= deadline - Date.now()) break;
     console.warn("Scheduled Todoist retry", { reason: failure, attempt });
     await new Promise(resolve => setTimeout(resolve, retryDelay));
   }
   throw Error("Todoist request failed");
 };
 const period=(date:string,time:string,labels:string[])=>date<today?"Arretrati":time?(time<"13:00"?"Mattina":"Pomeriggio"):labels.some(x=>["Mattina","AM – Mattina"].includes(x))?"Mattina":labels.some(x=>["Pomeriggio","PM – Pomeriggio"].includes(x))?"Pomeriggio":"Senza orario";
 try{
 const key=Deno.env.get("TODOIST_API_KEY");if(!key){failure="missing_configuration";throw Error("Todoist configuration unavailable");}let cursor=null;let count=0;do{
 const u=new URL("https://api.todoist.com/api/v1/tasks");u.searchParams.set("limit","100");if(cursor)u.searchParams.set("cursor",cursor);
 const j=await request(u.href,{headers:{Authorization:"Bearer "+key}});if(!Array.isArray(j.results))throw Error("Unexpected response");
 for(const x of j.results){if(!x.due?.date||x.is_completed||x.checked)continue;let date=x.due.date.slice(0,10),time="";const dt=x.due.datetime|| (x.due.date.includes("T")?x.due.date:null);if(dt){const d=new Date(dt);if(!Number.isNaN(d.valueOf())){date=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);time=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);}}if(date>today)continue;agenda.push({title:x.content,scope:"Personale",period:period(date,time,x.labels||[]),time,dueDate:date,source:"Todoist",url:"https://app.todoist.com/app/task/"+encodeURIComponent(x.id)});}
 cursor=j.next_cursor;count++;pages++;
 }while(cursor&&count<20);sources.Todoist=cursor?"partial":"ok";
 }catch{
   sources.Todoist = pages ? "partial" : "unavailable";
   console.warn("Scheduled Todoist unavailable", { reason: failure, pages });
 }
 return reply(200,{date:today,agenda,sources});

}
async function cockpit_calendar(url:string,owner:string,span=1){
 const reply=(status:number,body:object)=>({status,body});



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
 const next=new Date(today+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+span);const tomorrow=next.toISOString().slice(0,10);
 const offset=(d:string)=>{const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Rome",timeZoneName:"longOffset"}).formatToParts(new Date(d+"T00:00:00Z"));return parts.find(p=>p.type==="timeZoneName")!.value.replace("GMT","")};
 const u=new URL("https://graph.microsoft.com/v1.0/me/calendarView");u.search=new URLSearchParams({startDateTime:today+"T00:00:00"+offset(today),endDateTime:tomorrow+"T00:00:00"+offset(tomorrow),"$select":"id,subject,start,end,isAllDay,isCancelled,webLink,iCalUId","$top":"100"}).toString();
 let link=u.href,count=0;const agenda:object[]=[];do{const p=await graph(link);for(const x of p.value||[]){if(x.isCancelled)continue;const time=x.isAllDay?"":x.start?.dateTime?.slice(11,16)||"";agenda.push({title:x.subject||"Appuntamento",scope:"Consulenza",source:"Microsoft NG",time,period:time?(time<"13:00"?"Mattina":"Pomeriggio"):"Senza orario",dueDate:x.start?.dateTime?.slice(0,10)||today,endTime:x.isAllDay?"":x.end?.dateTime?.slice(11,16),busyState:x.showAs,url:x.webLink,uid:x.iCalUId});}link=p["@odata.nextLink"]||"";if(link&&!link.startsWith("https://graph.microsoft.com/"))throw Error("Invalid pagination");count++;}while(link&&count<10);
 return reply(200,{date:today,sources:{Microsoft:link?"partial":"ok"},agenda});
 }catch(e){console.warn("Calendar diagnostic:",e instanceof Error?e.message:"Unknown");return reply(200,{sources:{Microsoft:"unavailable"},agenda:[]});}

}
async function cockpit_google_calendar(url:string,owner:string,span=1){
 const reply=(status:number,body:object)=>({status,body});



 const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw Error("configuration");return v};
 const agenda:object[]=[],sources:Record<string,string>={},calendars:object[]=[];
 try{
 const admin=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const raw=Uint8Array.from(atob(env("COCKPIT_TOKEN_KEY")),c=>c.charCodeAt(0));if(raw.length!==32)throw Error("key");
 const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"]);
 const dec=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const next=new Date(today+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+span);const tomorrow=next.toISOString().slice(0,10);
 const offset=(d:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Rome",timeZoneName:"longOffset"}).formatToParts(new Date(d+"T00:00:00Z")).find(p=>p.type==="timeZoneName")!.value.replace("GMT","");
 const allowed=env("GOOGLE_ALLOWED_EMAILS").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
 for(const email of allowed){
 const provider="google:"+email;const label=email.startsWith("gattinicola79@")?"Google 1":"Google 2";
 try{
 const {data:row,error:e}=await admin.from("cockpit_oauth").select("refresh_token").eq("owner_id",owner).eq("provider",provider).maybeSingle();
 if(e)throw Error("storage");if(!row?.refresh_token){sources[label]="not_connected";continue;}
 const [v,iv,cipher]=row.refresh_token.split(".");if(v!=="v1")throw Error("format");
 const refresh=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:dec(iv),additionalData:new TextEncoder().encode(owner+":"+provider)},key,dec(cipher)));
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:env("GOOGLE_CLIENT_ID"),client_secret:env("GOOGLE_CLIENT_SECRET"),grant_type:"refresh_token",refresh_token:refresh}),signal:AbortSignal.timeout(15000)});
 if(!r.ok){sources[label]=r.status===400?"reauthorize":"unavailable";continue;}const t=await r.json();
 const get=async(u:string)=>{const a=await fetch(u,{headers:{Authorization:"Bearer "+t.access_token},signal:AbortSignal.timeout(15000)});if(!a.ok)throw Error("Google HTTP "+a.status);return a.json()};
 const me=await get("https://openidconnect.googleapis.com/v1/userinfo");if(me.email_verified!==true||String(me.email).toLowerCase()!==email)throw Error("identity");
 const list: any[]=[];let page="";do{const u=new URL("https://www.googleapis.com/calendar/v3/users/me/calendarList");u.search=new URLSearchParams({maxResults:"250",...(page?{pageToken:page}:{})}).toString();const j=await get(u.href);list.push(...(j.items||[]));page=j.nextPageToken||"";}while(page&&list.length<2500);
 if(page)throw Error("calendar pagination");
 const rules=email==="gattinicola79@gmail.com"?[["NG","Consulenza"],["Gestione Ragazzi","Personale"],["Compleanni da ricordare","Personale"],["FamigliaGatti","Personale"]]:email==="nicola@famigliagatti.com"?[["@primary","Personale"],["Bar-Ga","Personale"]]:[];
 let partial=false;
 for(const [name,scope] of rules){const matches=list.filter(c=>name==="@primary"?c.primary===true:c.summary===name);if(matches.length!==1){partial=true;calendars.push({account:label,name,status:"missing_or_ambiguous"});continue;}const c=matches[0];calendars.push({account:label,name,status:"ok"});let p="",n=0;do{const u=new URL("https://www.googleapis.com/calendar/v3/calendars/"+encodeURIComponent(c.id)+"/events");u.search=new URLSearchParams({timeMin:today+"T00:00:00"+offset(today),timeMax:tomorrow+"T00:00:00"+offset(tomorrow),singleEvents:"true",timeZone:"Europe/Rome",maxResults:"250",...(p?{pageToken:p}:{})}).toString();const j=await get(u.href);for(const x of j.items||[]){if(x.status==="cancelled")continue;const time=x.start?.dateTime?new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(x.start.dateTime)):"";agenda.push({title:x.summary||"Appuntamento",scope,source:"Google "+name,time,period:time?(time<"13:00"?"Mattina":"Pomeriggio"):"Senza orario",dueDate:x.start?.date||romeDay(new Date(x.start.dateTime)),endTime:x.end?.dateTime?romeClock(new Date(x.end.dateTime)):"",availability:x.transparency==="transparent"?"free":x.status,url:x.htmlLink,uid:x.iCalUID});}p=j.nextPageToken||"";n++;}while(p&&n<10);if(p)partial=true;}
 sources[label]=partial?"partial":"ok";
 }catch{sources[label]="unavailable";}
 }
 return reply(200,{date:today,sources,agenda,calendars});
 }catch{return reply(503,{error:"Google configuration unavailable"});}

}
async function cockpit_icloud_calendar(url:string,owner:string,span=1){
 const reply=(status:number,body:object)=>({status,body});



 let stage="configuration";
 try{
 const username=Deno.env.get("ICLOUD_USERNAME"),password=Deno.env.get("ICLOUD_APP_PASSWORD");
 if(!username||!password)return reply(503,{error:"iCloud configuration missing"});
 stage="load_ical_library";
 const ICAL=(await import("npm:ical.js@2.2.1")).default;
 const {XMLParser}=await import("npm:fast-xml-parser@4.5.3");
 const parser=new XMLParser({removeNSPrefix:true,ignoreAttributes:true,parseTagValue:false,trimValues:false,isArray:(name:string)=>name==="response"||name==="propstat"});
 const auth="Basic "+btoa(String.fromCharCode(...new TextEncoder().encode(username.trim()+":"+password.trim())));
 const safe=(value:string,base:string)=>{const u=new URL(value,base);if(u.protocol!=="https:"||u.username||u.password||u.port||!(/^(?:p[0-9]+-)?caldav\.icloud\.com$/i.test(u.hostname)))throw Error("Untrusted CalDAV endpoint");return u.href;};
 const request=async(target:string,method:string,body:string,depth:string)=>{
 let endpoint=safe(target,"https://caldav.icloud.com/");
 for(let i=0;i<6;i++){
 const r=await fetch(endpoint,{method,redirect:"manual",headers:{Authorization:auth,"Content-Type":"application/xml; charset=utf-8",Depth:depth},body,signal:AbortSignal.timeout(15000)});
 if([301,302,307,308].includes(r.status)){const loc=r.headers.get("location");await r.body?.cancel();if(!loc)throw Error("Redirect missing");endpoint=safe(loc,endpoint);continue;}
 if(!r.ok){await r.body?.cancel();throw Error("HTTP "+r.status);}
 const xml=await r.text();if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error("Unsafe XML");
 const parsed=parser.parse(xml);return {endpoint,rows:parsed.multistatus?.response||[]};
 }throw Error("Redirect limit");
 };
 const props=(row:any)=>Object.assign({},...(row.propstat||[]).filter((p:any)=>/\s200\s/.test(p.status||"")).map((p:any)=>p.prop||{}));
 const pf=(u:string,fields:string,depth="0")=>request(u,"PROPFIND",'<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>'+fields+'</d:prop></d:propfind>',depth);
 stage="principal_discovery";
 const principal=await pf("https://caldav.icloud.com/","<d:current-user-principal/>");
 const href=principal.rows.map((r:any)=>props(r)["current-user-principal"]?.href).find((x:any)=>typeof x==="string");
 if(!href)throw Error("Principal missing");
 stage="home_discovery";
 const home=await pf(safe(href,principal.endpoint),"<c:calendar-home-set/>");
 const homeHref=home.rows.map((r:any)=>props(r)["calendar-home-set"]?.href).find((x:any)=>typeof x==="string");
 if(!homeHref)throw Error("Calendar home missing");
 stage="calendar_list";
 const listing=await pf(safe(homeHref,home.endpoint),"<d:displayname/><d:resourcetype/>","1");
 const list=listing.rows.filter((r:any)=>Object.hasOwn(props(r).resourcetype||{},"calendar")).map((r:any)=>({displayName:String(props(r).displayname||"").trim(),url:safe(r.href,listing.endpoint)}));
 const dav={fetchCalendarObjects:async({calendar,timeRange}:any)=>{
 const stamp=(x:string)=>x.replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
 const body='<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="'+stamp(timeRange.start)+'" end="'+stamp(timeRange.end)+'"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>';
 const result=await request(calendar.url,"REPORT",body,"1");
 return result.rows.map((r:any)=>({data:props(r)["calendar-data"]})).filter((r:any)=>typeof r.data==="string");
 }};
 stage="calendar_processing";
 const names=["Family","Babbo e Mamma","GATTI","Personale"];
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const next=new Date(today+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+span);const tomorrow=next.toISOString().slice(0,10);
 const offset=(d:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Rome",timeZoneName:"longOffset"}).formatToParts(new Date(d+"T00:00:00Z")).find(p=>p.type==="timeZoneName")!.value.replace("GMT","");
 const start=new Date(today+"T00:00:00"+offset(today)),end=new Date(tomorrow+"T00:00:00"+offset(tomorrow));
 const agenda:object[]=[],calendars:object[]=[];let partial=false;
 for(const name of names){
 const matches=list.filter(c=>c.displayName===name);
 if(matches.length!==1){partial=true;calendars.push({name,status:"missing_or_ambiguous"});continue;}
 try{
 const objects=await dav.fetchCalendarObjects({calendar:matches[0],timeRange:{start:start.toISOString(),end:end.toISOString()}});
 for(const obj of objects){
 if(!obj.data)continue;
 const root=new ICAL.Component(ICAL.parse(obj.data));
 for(const tz of root.getAllSubcomponents("vtimezone")){const zone=new ICAL.Timezone(tz);ICAL.TimezoneService.register(zone);}
 const components=root.getAllSubcomponents("vevent");
 const events=components.map(c=>new ICAL.Event(c));
 const masters=events.filter(e=>!e.isRecurrenceException());
 for(const event of masters){
 if(event.component.getFirstPropertyValue("status")==="CANCELLED")continue;
 for(const ex of events.filter(e=>e.isRecurrenceException()&&e.uid===event.uid))event.relateException(ex);
 const add=(e:any,s:any,finish:any)=>{
 if(e.component.getFirstPropertyValue("status")==="CANCELLED")return;
 const date=s.toJSDate(),last=finish.toJSDate();
 const allDay=s.isDate;
 if(allDay?(s.toString()>=tomorrow||finish.toString()<=today):(date>=end||last<start))return;
 const time=allDay?"":new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Rome",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
 agenda.push({title:e.summary||"Appuntamento",scope:"Personale",source:"iCloud "+name,time,period:time?(time<"13:00"?"Mattina":"Pomeriggio"):"Senza orario",dueDate:allDay?s.toString().slice(0,10):romeDay(date),endTime:allDay?"":romeClock(last),uid:e.uid});
 };
 if(!event.isRecurring()){add(event,event.startDate,event.endDate);continue;}
 const iterator=event.iterator();let occurrence,n=0;
 while((occurrence=iterator.next())&&n++<100000){if(occurrence.toJSDate()>=end)break;const detail=event.getOccurrenceDetails(occurrence);add(detail.item,detail.startDate,detail.endDate);}
 if(n>=100000)partial=true;
 }
 }
 calendars.push({name,status:"ok"});
 }catch{partial=true;calendars.push({name,status:"unavailable"});}
 }
 return reply(200,{date:today,sources:{iCloud:partial?"partial":"ok"},agenda,calendars,revision:"0122"});
 }catch(e){const message=e instanceof Error?e.message:"";const status=message.match(/\b(401|403|404|429|500|502|503|504)\b/)?.[1]||null;console.warn("iCloud diagnostic",stage,status||"unknown");return reply(200,{sources:{iCloud:"unavailable"},agenda:[],calendars:[],diagnostic:{stage,status,revision:"0122"}});}

}
Deno.serve(async(req)=>{
 const reply=(status:number,body:object)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
 if(req.method!=="POST")return reply(405,{error:"method"});
 const secret=Deno.env.get("COCKPIT_CRON_SECRET"),provided=req.headers.get("x-cockpit-cron");
 if(!secret||secret.length<32||!provided)return reply(401,{error:"unauthorized"});
 const hash=async(s:string)=>new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
 const a=await hash(secret),b=await hash(provided);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];if(diff)return reply(401,{error:"unauthorized"});
 const url=Deno.env.get("SUPABASE_URL"),owner=Deno.env.get("COCKPIT_OWNER_ID"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");if(!url||!owner||!key)return reply(503,{error:"configuration"});
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Rome",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const jobs=[["tasks",cockpit_tasks],["microsoft",cockpit_calendar],["google",cockpit_google_calendar],["icloud",cockpit_icloud_calendar]] as const;
 const results=await Promise.all(jobs.map(async([name,fn])=>{try{const r=await fn(url,owner);return [name,r?.status===200?r.body:{sources:{[name]:"unavailable"},agenda:[],date}];}catch{return [name,{sources:{[name]:"unavailable"},agenda:[],date}];}}));
 const payload=Object.fromEntries(results);
 const {error}=await admin.from("cockpit_agenda_snapshots").upsert({owner_id:owner,report_date:date,payload,updated_at:new Date().toISOString()},{onConflict:"owner_id,report_date"});
 if(!error){
 const scan=async()=>{
 const horizon:Record<string,unknown>={date,days:124};
 await Promise.all([["microsoft",cockpit_calendar],["google",cockpit_google_calendar],["icloud",cockpit_icloud_calendar]].map(async pair=>{
 const name=String(pair[0]);const fn=pair[1] as typeof cockpit_calendar;
 try { const response=await fn(url,owner,124);horizon[name]=response.status===200?response.body:null; }catch{horizon[name]=null;}
 }));
 const {error:err}=await admin.from("cockpit_horizon").upsert({owner_id:owner,payload:horizon,updated_at:new Date().toISOString()},{onConflict:"owner_id"});if(err)console.warn('Horizon storage unavailable');
 };
 EdgeRuntime.waitUntil(scan());
 }
 return error?reply(500,{error:"storage"}):reply(200,{ok:true,date});
});
function romeDay(d:Date){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
function romeClock(d:Date){return new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d)}
