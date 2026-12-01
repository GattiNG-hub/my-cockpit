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
 const key=Deno.env.get("GROQ_API_KEY");
 if(!key) return reply(503,{error:"Groq secret missing"});
 try {
 const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:"openai/gpt-oss-20b",messages:[{role:"user",content:"Reply with OK only. Synthetic connectivity test."}],max_completion_tokens:128}),signal:AbortSignal.timeout(15000)});
 if(!r.ok) return reply(502,{ok:false,provider_status:r.status});
 const j=await r.json();
 return reply(200,{ok:!!j.choices?.[0]?.message,provider:"groq",test:"synthetic"});
 }catch{return reply(502,{ok:false,error:"Provider unavailable"});}
});