import { createClient } from 'npm:@supabase/supabase-js@2';
Deno.serve(async(req)=>{
 const headers={'Content-Type':'application/json','Cache-Control':'private, no-store','Access-Control-Allow-Origin':'https://gatting-hub.github.io','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
 const reply=(status:number,body:object)=>new Response(JSON.stringify(body),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405,{});
 const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return reply(401,{});
 try{
 const auth=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await auth.auth.getUser(token);
 if(error||!data.user)return reply(401,{});
 if(data.user.id!==Deno.env.get('COCKPIT_OWNER_ID'))return reply(403,{});
 const key=Deno.env.get('TODOIST_API_KEY');if(!key)return reply(503,{});
 async function read(path:string){
 const rows=[];let cursor='';
 for(let page=0;page<50;page++){
 const u=new URL('https://api.todoist.com/api/v1/'+path);u.searchParams.set('limit','100');if(cursor)u.searchParams.set('cursor',cursor);
 const res=await fetch(u,{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error('Todoist');const result=await res.json();if(!Array.isArray(result.results))throw Error('Formato');
 rows.push(...result.results);cursor=result.next_cursor;if(!cursor)return rows;
 }throw Error('Limite');
 }
 const [projects,tasks,sections]=await Promise.all([read('projects'),read('tasks'),read('sections')]);
 const active=projects.filter(p=>!p.is_archived&&!p.is_deleted&&!p.inbox_project&&!p.is_inbox_project&&p.name.trim().toLowerCase()!=='vallina');
 const allowed=new Set(active.map(p=>p.id));const names=new Map(sections.map(s=>[s.id,s.name]));
 return reply(200,{projects:active.map(p=>({id:p.id,name:p.name,parent:p.parent_id,description:p.description||''})),tasks:tasks.filter(t=>allowed.has(t.project_id)&&!t.is_completed&&!t.checked&&!t.is_deleted).map(t=>({id:t.id,project_id:t.project_id,parent:t.parent_id,title:t.content,description:(t.description||'').slice(0,1200),labels:t.labels||[],section:names.get(t.section_id)||'',priority:t.priority,order:t.child_order,due_date:t.due?.date?.slice(0,10)||null,deadline:t.deadline?.date||null}))});
 }catch{return reply(502,{error:'Progetti non disponibili'});}
});