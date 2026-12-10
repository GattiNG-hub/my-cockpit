begin;

create table public.cockpit_projects (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null default gen_random_uuid()::text,
  name text not null check (length(btrim(name)) between 1 and 250),
  description text not null default '',
  status text not null default 'Pianificato',
  archived boolean not null default false,
  source jsonb not null default '{}' check (jsonb_typeof(source) = 'object'),
  created_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table public.cockpit_project_items (
  owner_id uuid not null default auth.uid(),
  project_id text not null,
  id text not null default gen_random_uuid()::text,
  kind text not null default 'issue' check (kind in ('issue','document','milestone','update','comment','resource')),
  title text not null check (length(btrim(title)) between 1 and 500),
  description text not null default '',
  status text not null default 'Da fare',
  due_date date,
  archived boolean not null default false,
  source jsonb not null default '{}' check (jsonb_typeof(source) = 'object'),
  created_at timestamptz not null default now(),
  primary key (owner_id, project_id, kind, id),
  foreign key (owner_id, project_id) references public.cockpit_projects(owner_id, id)
);

create table public.cockpit_ideas (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  body text not null check (length(btrim(body)) between 1 and 4000),
  origin text not null check (origin in ('written','siri')),
  intent text not null check (intent in ('idea','action','decision','reference')),
  dispatch_started_at timestamptz,
  todoist_id text,
  created_at timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table public.cockpit_projects enable row level security;
alter table public.cockpit_project_items enable row level security;
alter table public.cockpit_ideas enable row level security;

create policy projects_owner on public.cockpit_projects for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy project_items_owner on public.cockpit_project_items for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy ideas_owner_read on public.cockpit_ideas for select to authenticated
  using (owner_id = (select auth.uid()));
create policy ideas_owner_capture on public.cockpit_ideas for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy ideas_owner_classify on public.cockpit_ideas for update to authenticated
  using (owner_id = (select auth.uid()) and dispatch_started_at is null)
  with check (owner_id = (select auth.uid()) and dispatch_started_at is null);

revoke all on public.cockpit_projects, public.cockpit_project_items, public.cockpit_ideas from public, anon, authenticated;
grant select on public.cockpit_projects, public.cockpit_project_items, public.cockpit_ideas to authenticated;
grant insert (id, name, description, status), update (name, description, status, archived)
  on public.cockpit_projects to authenticated;
grant insert (id, project_id, title, description, status, due_date), update (title, description, status, due_date, archived)
  on public.cockpit_project_items to authenticated;
grant insert (id, body, origin, intent), update (intent)
  on public.cockpit_ideas to authenticated;
grant select, insert, update on public.cockpit_projects, public.cockpit_project_items, public.cockpit_ideas to service_role;

commit;
