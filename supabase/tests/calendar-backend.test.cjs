const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { registerHooks } = require("node:module");
registerHooks({load(url, context, nextLoad) {
  return nextLoad(url, url.endsWith(".ts") && url.includes("/supabase/functions/") ? {...context,format:"module-typescript"} : context);
}});
const { addDays, eventDays, readCalendarRange, romeDate } = require("../functions/_shared/calendar-range.ts");

const sample = new Date("2031-03-29T12:00:00Z");
const payload = (body, headers = {}) => new Request("https://example.test/function", {
  method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body)
});
const author = {Authorization:"Bearer owner"};
const rangeFrom = (startDate, endDate, now = sample) => readCalendarRange(payload({startDate,endDate}), now);

test("validates and bounds explicit and legacy request bodies", async () => {
  const valid = await rangeFrom("2031-03-29", "2031-04-12");
  assert.equal(valid.start.toISOString(), "2031-03-28T23:00:00.000Z");
  assert.equal(valid.end.toISOString(), "2031-04-11T22:00:00.000Z");
  for (const [start,end] of [["2031-03-28","2031-03-30"],["2031-03-29","2031-03-29"],["2031-03-29","2031-04-13"],["2031-03-29","2031-03-32"],["2031-03-29",null]]) assert.equal(await rangeFrom(start,end), null);
  const legacy = await readCalendarRange(payload(), sample);
  assert.equal(legacy.startDate, "2031-03-29");
  assert.equal(legacy.endDate, "2031-03-30");
  assert.equal(await readCalendarRange(payload({data:"x".repeat(1024)}),sample), null);
  assert.equal(await readCalendarRange(payload([]),sample), null);
});

test("clips overnight holds and all-day spans without treating exclusive ends as occupied", async () => {
  const range = await rangeFrom("2031-03-29","2031-04-01");
  const fields = {title:"Synthetic",source:"Calendar"};
  const rows = eventDays(range,fields,{
    start:new Date("2031-03-29T22:30Z"),end:new Date("2031-03-30T22:00Z"),allDay:false
  });
  assert.deepEqual(rows.map(x=>[x.dueDate,x.time,x.endTime]),[
    ["2031-03-29","23:30","24:00"],["2031-03-30","00:00","24:00"]
  ]);
  assert.deepEqual(eventDays(range, fields,{start:"2031-03-26",end:"2031-03-30",allDay:true}).map(x=>x.dueDate),["2031-03-29"]);
  assert.throws(()=>eventDays(range,fields,{start:new Date("bad"),end:new Date(),allDay:false}));
});

test("deployed handler entrypoints require the owner and report pagination and missing calendars", async (t) => {
  const googleSource = readFileSync(require.resolve("../functions/cockpit-google-calendar/index.ts"), "utf8");
  const configuredGoogleAccount = /const rules=email==="([^"]+)"/.exec(googleSource)[1];
  const vars = {
    SUPABASE_URL:"https://example.test", SUPABASE_ANON_KEY:"fixture",
    COCKPIT_OWNER_ID:"fixture-owner", SUPABASE_SERVICE_ROLE_KEY:"fixture",
    COCKPIT_TOKEN_KEY:"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    MS_TENANT_ID:"fixture", MS_ALLOWED_EMAIL:"microsoft@example.test", MS_CLIENT_ID:"fixture", MS_CLIENT_SECRET:"fixture",
    GOOGLE_ALLOWED_EMAILS:configuredGoogleAccount, GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
    ICLOUD_USERNAME:"calendar@example.test", ICLOUD_APP_PASSWORD:"fixture",
  };
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw",new Uint8Array(32),"AES-GCM",false,["encrypt"]);
  const iv = new Uint8Array(12);
  const wrapped = async (provider) => "v1."+Buffer.from(iv).toString("base64")+"."+Buffer.from(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode("fixture-owner:"+provider)},key,enc.encode("fixture-refresh"))).toString("base64");
  globalThis.__client = () => ({
    auth:{getUser:async token => token==="bad"?{data:{},error:true}:{data:{user:{id:token==="owner"?"fixture-owner":"someone-else"}}}},
    from:()=>({select:()=>({eq:()=>({eq:(_,provider)=>({maybeSingle:async()=>({data:{refresh_token:await wrapped(provider)}})})})})}),
  });
  const hook = registerHooks({resolve(specifier,context,nextResolve) {
    if(specifier==="npm:@supabase/supabase-js@2")return {shortCircuit:true,url:"data:text/javascript,export const createClient=globalThis.__client"};
    if(specifier.startsWith("npm:"))return nextResolve(specifier.slice(4,specifier.lastIndexOf("@")),context);
    return nextResolve(specifier,context);
  }});
  let handler;
  globalThis.Deno = {env:{get:k=>vars[k]},serve:fn=>{handler=fn}};
  const originalFetch = globalThis.fetch;
  t.after(()=>{hook.deregister();delete globalThis.Deno;delete globalThis.__client;globalThis.fetch=originalFetch});
  const get = name => {require("../functions/"+name+"/index.ts");return handler};
  const today = romeDate(new Date()), tomorrow = addDays(today,1), next = addDays(today,2);
  const body = {startDate:today,endDate:next};
  let calls = 0;
  let mode = "microsoft";
  const xml = (s) => new Response('<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'+s+'</d:multistatus>',{status:207});
  const row = (href,props) => '<d:response><d:href>'+href+'</d:href><d:propstat><d:prop>'+props+'</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
  globalThis.fetch = async (target, options) => {
    calls++;
    const u = new URL(target);
    if(u.hostname==="login.microsoftonline.com"||u.hostname==="oauth2.googleapis.com")return Response.json({access_token:"fixture"});
    if(u.pathname==="/v1.0/me")return Response.json({userPrincipalName:"microsoft@example.test"});
    if(u.pathname==="/v1.0/me/calendarView") {
      assert.ok(u.searchParams.get("endDateTime").endsWith("Z"));
      assert.equal(options.headers.Prefer,'outlook.timezone="UTC"');
      return Response.json({value:[{subject:"Synthetic meeting",start:{dateTime:tomorrow+"T10:00:00",timeZone:"UTC"},end:{dateTime:tomorrow+"T11:00:00",timeZone:"UTC"},showAs:"busy"}]});
    }
    if(u.hostname==="openidconnect.googleapis.com")return Response.json({email_verified:true,email:vars.GOOGLE_ALLOWED_EMAILS});
    if(u.pathname.endsWith("/calendarList"))return Response.json({items:[{id:"fixture",summary:"FamigliaGatti"}]});
    if(u.pathname.endsWith("/events")){
      assert.equal(u.searchParams.get("singleEvents"),"true");
      if(!u.searchParams.get("pageToken"))return Response.json({items:[{summary:"[NG] Synthetic fixture",start:{date:tomorrow},end:{date:next}}],nextPageToken:"fixture-page-two"});
      return Response.json({items:[]});
    }
    if(u.hostname==="caldav.icloud.com"){
      if(options.method==="REPORT") {
        assert.match(options.body,/<c:time-range start="[\dTZ]+" end="[\dTZ]+"/);
        if(mode==="icloud-failed")return new Response(null,{status:503});
        const date = tomorrow.replace(/-/g,""), after = next.replace(/-/g,"");
        const ics = [
          "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Synthetic Test//EN","BEGIN:VEVENT",
          "UID:synthetic-custody","SUMMARY:Synthetic home guidance","DTSTART;VALUE=DATE:"+date,
          "DTEND;VALUE=DATE:"+after,"RRULE:FREQ=DAILY;COUNT=3","END:VEVENT","END:VCALENDAR"
        ].join("&#13;&#10;");
        // CalDAV returns ordinary newline characters in calendar-data.
        return xml(row("/family/event.ics","<c:calendar-data>"+ics.replaceAll("&#13;&#10;","\r\n")+"</c:calendar-data>"));
      }
      if(u.pathname==="/")return xml(row("/","<d:current-user-principal><d:href>/principal/</d:href></d:current-user-principal>"));
      if(u.pathname==="/principal/")return xml(row("/principal/","<c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>"));
      if(u.pathname==="/home/")return xml(row("/family/","<d:displayname>Babbo e Mamma</d:displayname><d:resourcetype><c:calendar/></d:resourcetype>"));
    }
    assert.fail("Unexpected upstream "+u.hostname+u.pathname);
  };
  let call = get("cockpit-calendar");
  assert.equal((await call(payload(body))).status,401);
  assert.equal((await call(payload(body,{Authorization:"Bearer someone-else"}))).status,403);
  assert.equal((await call(payload({startDate:today},author))).status,400);
  assert.equal(calls,0);
  let reply = await (await call(payload(body,author))).json();
  assert.deepEqual(reply.range,body);
  assert.equal(reply.sources.Microsoft,"ok");
  assert.equal(reply.agenda[0].dueDate,tomorrow);
  assert.equal(reply.agenda[0].busyState,"busy");
  assert.equal((await (await call(payload(undefined,author))).json()).agenda.length,0);

  call = get("cockpit-google-calendar");
  reply = await (await call(payload(body,author))).json();
  assert.equal(reply.sources["Google 1"],"partial");
  assert.equal(reply.sources["Google 2"],"not_connected");
  assert.ok(reply.calendars.some(x=>x.name==="FamigliaGatti"&&x.status==="ok"));
  assert.equal(reply.agenda[0].source,"Google FamigliaGatti");
  assert.equal(reply.agenda[0].dueDate,tomorrow);

  let hasIcalDeps = false;
  try { require.resolve("ical.js");require.resolve("fast-xml-parser");hasIcalDeps = true; } catch {}
  await t.test("iCloud projection and filtered failure", {skip:!hasIcalDeps && "Optional CalDAV fixture dependencies not installed"}, async ()=>{
    call = get("cockpit-icloud-calendar");
    reply = await (await call(payload(body,author))).json();
    assert.equal(reply.sources.iCloud,"partial");
    assert.ok(reply.calendars.some(x=>x.name==="Babbo e Mamma"&&x.status==="ok"));
    assert.deepEqual(reply.agenda.map(x=>[x.dueDate,x.allDay,x.source]),[[tomorrow,true,"iCloud Babbo e Mamma"]]);
    mode="icloud-failed";
    reply = await (await call(payload(body,author))).json();
    assert.equal(reply.sources.iCloud,"partial");
    assert.ok(reply.calendars.some(x=>x.name==="Babbo e Mamma"&&x.status==="unavailable"));
    assert.deepEqual(reply.agenda,[]);
  });
});
