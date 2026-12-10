import { createClient } from "npm:@supabase/supabase-js@2";
import { eventDays, rangeMetadata, readCalendarRange, romeLocal } from "../_shared/calendar-range.ts";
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
 const r=await fetch(endpoint,{method,redirect:"manual",headers:{Authorization:auth,"Content-Type":"application/xml; charset=utf-8",Depth:depth},body,signal:timeout()});
 if([301,302,307,308].includes(r.status)){const loc=r.headers.get("location");await r.body?.cancel();if(!loc)throw Error("Redirect missing");endpoint=safe(loc,endpoint);continue;}
 if(!r.ok){await r.body?.cancel();throw Error("HTTP "+r.status);}
 const xml=await r.text();if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error("Unsafe XML");
 const parsed=parser.parse(xml);
 if(!Object.hasOwn(parsed,"multistatus"))throw Error("Invalid CalDAV response");
 return {endpoint,rows:parsed.multistatus?.response||[]};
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
 return result.rows.map((r:any)=>{
   const data=props(r)["calendar-data"];
   if(typeof data!=="string")throw Error("Incomplete CalDAV calendar data");
   return {data};
 });
 }};
 stage="calendar_processing";
 const names=["Family","Babbo e Mamma","GATTI","Personale"];
 const agenda:object[]=[],calendars:object[]=[];let partial=false;
 for(const name of names){
 const matches=list.filter(c=>c.displayName===name);
 if(matches.length!==1){partial=true;calendars.push({name,status:"missing_or_ambiguous"});continue;}
 try{
 const objects=await dav.fetchCalendarObjects({calendar:matches[0],timeRange:{start:range.start.toISOString(),end:range.end.toISOString()}});
 let truncated=false;
 for(const obj of objects){
 const root=new ICAL.Component(ICAL.parse(obj.data));
 for(const tz of root.getAllSubcomponents("vtimezone")){const zone=new ICAL.Timezone(tz);ICAL.TimezoneService.register(zone);}
 const components=root.getAllSubcomponents("vevent");
 const events=components.map(c=>new ICAL.Event(c));
 const masters=events.filter(e=>!e.isRecurrenceException());
 const exceptions=events.filter(e=>e.isRecurrenceException());
 const instant=(t: any) => {
   if(!t.isDate && (!t.zone || t.zone.tzid==="floating"))return romeLocal(t.toString());
   return t.toJSDate();
 };
 const seen=new Set<string>();
 const add=(e:any,s:any,finish:any)=>{
   if(String(e.component.getFirstPropertyValue("status")).toUpperCase()==="CANCELLED")return;
   const key=e.uid+"|"+s.toString()+"|"+finish.toString();
   if(seen.has(key))return;
   seen.add(key);
   agenda.push(...eventDays(range,{title:e.summary||"Appuntamento",scope:"Personale",source:"iCloud "+name,uid:e.uid,
       busyState:String(e.component.getFirstPropertyValue("transp")).toUpperCase()==="TRANSPARENT"?"free":undefined},
     s.isDate?{start:s.toString(),end:finish.toString(),allDay:true}:{start:instant(s),end:instant(finish),allDay:false}));
 };
 for(const event of masters){
   if(String(event.component.getFirstPropertyValue("status")).toUpperCase()==="CANCELLED")continue;
   for(const ex of exceptions.filter(e=>e.uid===event.uid))event.relateException(ex);
   if(!event.isRecurring()){add(event,event.startDate,event.endDate);continue;}
   const iterator=event.iterator();let occurrence,n=0;
   while((occurrence=iterator.next())){
     if(++n>25000||deadline.aborted){truncated=true;break;}
     const beyond=occurrence.isDate?occurrence.toString()>=range.endDate:instant(occurrence)>=range.end;
     if(beyond)break;
     const detail=event.getOccurrenceDetails(occurrence);
     add(detail.item,detail.startDate,detail.endDate);
   }
 }
 // A detached instance may move into the window from an original date after it.
 for(const ex of exceptions){
   if(!masters.some(m=>m.uid===ex.uid&&String(m.component.getFirstPropertyValue("status")).toUpperCase()==="CANCELLED"))
     add(ex,ex.startDate,ex.endDate);
 }
 }
 if(truncated)partial=true;
 calendars.push({name,status:truncated?"partial":"ok"});
 }catch{partial=true;calendars.push({name,status:"unavailable"});}
 }
 return reply(200,{...metadata,sources:{iCloud:partial?"partial":"ok"},agenda,calendars,revision:"calendar-range-1"});
 }catch(e){const message=e instanceof Error?e.message:"";const status=message.match(/\b(401|403|404|429|500|502|503|504)\b/)?.[1]||null;console.warn("iCloud diagnostic",stage,status||"unknown");return reply(200,{...metadata,sources:{iCloud:"unavailable"},agenda:[],calendars:[],diagnostic:{stage,status,revision:"calendar-range-1"}});}
});