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


 const id=Deno.env.get("GOOGLE_CLIENT_ID"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const emails=(Deno.env.get("GOOGLE_ALLOWED_EMAILS")||"").split(",").map(x=>x.trim().toLowerCase());
 const body=await req.json().catch(()=>({}));const email=String(body.email||"").toLowerCase();
 if(!id||!service)return reply(503,{error:"Configuration missing"});
 if(!email||!emails.includes(email))return reply(400,{error:"Account not allowed"});
 const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
 const hash=async(s:string)=>b64(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))));
 const state=random(),verifier=random();
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {error:e}=await admin.from("cockpit_oauth").upsert({owner_id:owner,provider:"google:"+email,state_hash:await hash(state),verifier,expires_at:new Date(Date.now()+600000).toISOString()},{onConflict:"owner_id,provider"});
 if(e)return reply(503,{error:"State storage failed"});
 const auth=new URL("https://accounts.google.com/o/oauth2/v2/auth");
 auth.search=new URLSearchParams({client_id:id,response_type:"code",redirect_uri:url+"/functions/v1/cockpit-google-callback",scope:"openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly",state,code_challenge:await hash(verifier),code_challenge_method:"S256",access_type:"offline",prompt:"consent select_account",login_hint:email}).toString();
 return reply(200,{url:auth.href});
});