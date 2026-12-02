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
 const next=new Date(today+"T00:00:00Z");next.setUTCDate(next.getUTCDate()+1);const tomorrow=next.toISOString().slice(0,10);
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
 agenda.push({title:e.summary||"Appuntamento",scope:"Personale",source:"iCloud "+name,time,period:time?(time<"13:00"?"Mattina":"Pomeriggio"):"Senza orario",dueDate:today,uid:e.uid});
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
});