import { createClient } from "npm:@supabase/supabase-js@2";
Deno.serve(async req=>{
 const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Type":"text/plain; charset=utf-8"};
 const fail=()=>new Response("Autorizzazione non completata. Torna a My Cockpit e riprova.",{status:400,headers});
 try{
 if(req.method!=="GET")return fail();
 const q=new URL(req.url).searchParams,state=q.get("state"),code=q.get("code");
 if(!state||!code||state.length>128||code.length>8192)return fail();
 const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw Error("configuration");return v};
 const owner=env("COCKPIT_OWNER_ID"),url=env("SUPABASE_URL");
 const admin=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
 const hash=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(state)))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 const {data:pending,error:readError}=await admin.from("cockpit_oauth").select("verifier").eq("owner_id",owner).eq("provider","microsoft").eq("state_hash",hash).gt("expires_at",new Date().toISOString()).maybeSingle();
 if(readError||!pending?.verifier)return fail();
 const {data,error}=await admin.from("cockpit_oauth").update({state_hash:null,verifier:null,expires_at:null}).eq("owner_id",owner).eq("provider","microsoft").eq("state_hash",hash).gt("expires_at",new Date().toISOString()).select("owner_id").maybeSingle();
 if(error||!data)return fail();
 const r=await fetch("https://login.microsoftonline.com/"+encodeURIComponent(env("MS_TENANT_ID"))+"/oauth2/v2.0/token",{method:"POST",body:new URLSearchParams({client_id:env("MS_CLIENT_ID"),client_secret:env("MS_CLIENT_SECRET"),grant_type:"authorization_code",code,redirect_uri:url+"/functions/v1/cockpit-ms-callback",code_verifier:pending.verifier}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)return fail();const t=await r.json();if(!t.access_token||!t.refresh_token)return fail();
 const me=await fetch("https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,mail",{headers:{Authorization:"Bearer "+t.access_token},signal:AbortSignal.timeout(15000)});
 if(!me.ok)return fail();const profile=await me.json();
 if(String(profile.userPrincipalName||"").toLowerCase()!==env("MS_ALLOWED_EMAIL").trim().toLowerCase())return fail();
 const raw=Uint8Array.from(atob(env("COCKPIT_TOKEN_KEY")),c=>c.charCodeAt(0));if(raw.length!==32)return fail();
 const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt"]);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(owner+":microsoft")},key,new TextEncoder().encode(t.refresh_token));
 const {error:saveError}=await admin.from("cockpit_oauth").update({refresh_token:"v1."+b64(iv)+"."+b64(new Uint8Array(encrypted))}).eq("owner_id",owner).eq("provider","microsoft");
 if(saveError)return fail();
 return new Response(null,{status:303,headers:{...headers,Location:"https://gatting-hub.github.io/my-cockpit/?ms=connected"}});
 }catch{return fail()}
});