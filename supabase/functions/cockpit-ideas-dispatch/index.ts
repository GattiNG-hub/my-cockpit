import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "https://gatting-hub.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { error: "POST required" });
  const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply(401, { error: "Unauthorized" });
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const owner = Deno.env.get("COCKPIT_OWNER_ID");
  const todoist = Deno.env.get("TODOIST_API_KEY");
  if (!url || !anon || !service || !owner || !todoist) return reply(503, { error: "Configuration unavailable" });

  try {
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const { data: auth, error: authError } = await createClient(url, anon, options).auth.getUser(token);
    if (authError || !auth.user) return reply(401, { error: "Unauthorized" });
    if (auth.user.id !== owner) return reply(403, { error: "Forbidden" });
    const input = await req.json().catch(() => null);
    const id = typeof input?.id === "string" ? input.id : "";
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return reply(400, { error: "Invalid idea" });

    const project_id=String(input?.project_id||''),date=String(input?.date||'');
    if(!/^[a-zA-Z0-9_-]{5,64}$/.test(project_id)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return reply(400,{error:'Project and date required'});
    const authHeader={Authorization:'Bearer '+todoist};
    const res=await fetch('https://api.todoist.com/api/v1/projects/'+project_id,{headers:authHeader,signal:AbortSignal.timeout(12000)});
    if(!res.ok)return reply(400,{error:'Project not available'});
    const p=await res.json();
    if(p.id!==project_id||p.inbox_project||p.is_inbox_project||p.is_archived||p.is_deleted||/^(inbox|vallina)$/i.test(p.name.trim()))return reply(400,{error:'Select an active project'});
    if(input?.newTask===true){
      const content=String(input.content||'').trim();if(!content||content.length>400)return reply(400,{error:'Invalid task'});
      const add=await fetch('https://api.todoist.com/api/v1/tasks',{method:'POST',headers:{...authHeader,'Content-Type':'application/json','X-Request-Id':id},body:JSON.stringify({content,project_id,due_date:date}),signal:AbortSignal.timeout(15000)});
      if(!add.ok)return reply(502,{error:'Creation failed'});
      const saved=await add.json();return reply(200,{id:saved.id});
    }
    const admin = createClient(url, service, options);
    const idea = () => admin.from("cockpit_ideas").select("body,intent,dispatch_started_at,todoist_id")
      .eq("owner_id", owner).eq("id", id).maybeSingle();
    let { data: row, error } = await idea();
    if (error) return reply(503, { error: "Storage unavailable" });
    if (!row || row.intent !== "action") return reply(404, { error: "Action not found" });
    if (row.todoist_id) return reply(200, { id: row.todoist_id });

    if (!row.dispatch_started_at) {
      const { error: claimError } = await admin.from("cockpit_ideas")
        .update({ dispatch_started_at: new Date().toISOString() })
        .eq("owner_id", owner).eq("id", id).eq("intent", "action").is("dispatch_started_at", null);
      if (claimError) return reply(503, { error: "Storage unavailable" });
      ({ data: row, error } = await idea());
      if (error || !row?.dispatch_started_at) return reply(409, { error: "Action changed" });
      if (row.todoist_id) return reply(200, { id: row.todoist_id });
    }

    // Todoist deduplicates successful Sync commands for at least 14 days.
    if (Date.now() - Date.parse(row.dispatch_started_at) > 13 * 86400000) {
      return reply(409, { error: "Delivery needs reconciliation" });
    }
    const [firstLine] = row.body.trim().split(/\r?\n/, 1);
    const command = {
      type: "item_add", uuid: id, temp_id: id,
      args: { content: Array.from(firstLine).slice(0, 400).join(""), description: row.body, project_id, due:{date} },
    };
    const response = await fetch("https://api.todoist.com/api/v1/sync", {
      method: "POST",
      headers: { Authorization: "Bearer " + todoist },
      body: new URLSearchParams({ commands: JSON.stringify([command]) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return reply(502, { error: "Todoist unavailable" });
    const result = await response.json();
    const task = result.temp_id_mapping?.[id];
    if (result.sync_status?.[id] !== "ok" || typeof task !== "string" || !task) {
      return reply(502, { error: "Todoist did not confirm delivery" });
    }
    const { error: saveError } = await admin.from("cockpit_ideas")
      .update({ todoist_id: task }).eq("owner_id", owner).eq("id", id);
    return saveError ? reply(503, { error: "Storage unavailable" }) : reply(200, { id: task });
  } catch {
    return reply(503, { error: "Delivery unavailable" });
  }
});
