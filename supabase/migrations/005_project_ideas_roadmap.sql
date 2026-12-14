begin;

alter table public.cockpit_project_items drop constraint cockpit_project_items_kind_check;
alter table public.cockpit_project_items add constraint cockpit_project_items_kind_check
  check (kind in ('issue','document','milestone','update','comment','resource','risk','kpi'));
alter table public.cockpit_project_items
  add column wbs_code text check (wbs_code is null or (wbs_code ~ '^[1-9][0-9]{0,3}(\.[1-9][0-9]{0,3}){0,7}$' and kind = 'issue')),
  add column likelihood smallint check (likelihood is null or (likelihood between 1 and 5 and kind = 'risk')),
  add column impact smallint check (impact is null or (impact between 1 and 5 and kind = 'risk')),
  add column kpi_target numeric check (kpi_target is null or (kind = 'kpi')),
  add column kpi_actual numeric check (kpi_actual is null or (kind = 'kpi')),
  add column kpi_unit text check (kpi_unit is null or (length(kpi_unit) <= 40 and kind = 'kpi'));
create unique index cockpit_project_wbs_code on public.cockpit_project_items (owner_id, project_id, wbs_code)
  where wbs_code is not null;
grant insert (kind,wbs_code,likelihood,impact,kpi_target,kpi_actual,kpi_unit),
  update (wbs_code,likelihood,impact,kpi_target,kpi_actual,kpi_unit)
  on public.cockpit_project_items to authenticated;

create table public.cockpit_project_dependencies (
  owner_id uuid not null default auth.uid(),
  project_id text not null,
  predecessor_kind text not null check (predecessor_kind in ('issue','milestone')),
  predecessor_id text not null,
  successor_kind text not null check (successor_kind in ('issue','milestone')),
  successor_id text not null,
  primary key (owner_id, project_id, predecessor_kind, predecessor_id, successor_kind, successor_id),
  foreign key (owner_id, project_id, predecessor_kind, predecessor_id)
    references public.cockpit_project_items (owner_id, project_id, kind, id),
  foreign key (owner_id, project_id, successor_kind, successor_id)
    references public.cockpit_project_items (owner_id, project_id, kind, id)
);
alter table public.cockpit_project_dependencies enable row level security;
revoke all on public.cockpit_project_dependencies from public, anon, authenticated;
grant select, delete on public.cockpit_project_dependencies to authenticated;
grant insert (project_id, predecessor_kind, predecessor_id, successor_kind, successor_id)
  on public.cockpit_project_dependencies to authenticated;
create policy dependency_owner on public.cockpit_project_dependencies to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create function public.cockpit_check_dependency() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'cockpit-dependency:' || new.owner_id || ':' || new.project_id, 0));
  if exists (
    with recursive reachable(kind, id) as (
      select new.successor_kind, new.successor_id
      union
      select d.successor_kind, d.successor_id
      from public.cockpit_project_dependencies d join reachable r
        on d.predecessor_kind = r.kind and d.predecessor_id = r.id
      where d.owner_id = new.owner_id and d.project_id = new.project_id
    )
    select 1 from reachable where kind = new.predecessor_kind and id = new.predecessor_id
  ) then
    raise exception 'La dipendenza creerebbe un ciclo.';
  end if;
  return new;
end $$;
create trigger cockpit_dependency_before_insert before insert on public.cockpit_project_dependencies
  for each row execute function public.cockpit_check_dependency();

-- Preserve the existing source payload and populate editable structures from it.
with recursive source_issues as (
  select i.owner_id, i.project_id, i.id, i.source->>'uuid' as source_uuid,
    p.id as parent_id, row_number() over (partition by i.owner_id, i.project_id, p.id
      order by i.created_at, i.id) as sequence
  from public.cockpit_project_items i
  left join public.cockpit_project_items p on p.owner_id = i.owner_id and p.project_id = i.project_id
    and p.kind = 'issue' and p.source->>'uuid' = i.source->>'parentId'
  where i.kind = 'issue' and i.source ? 'uuid'
), hierarchy as (
  select owner_id, project_id, id, sequence::text as code, 1 as depth
  from source_issues where parent_id is null and sequence < 10000
  union all
  select child.owner_id, child.project_id, child.id, h.code || '.' || child.sequence, h.depth + 1
  from hierarchy h join source_issues child on child.owner_id = h.owner_id and child.project_id = h.project_id
    and child.parent_id = h.id
  where h.depth < 8 and child.sequence < 10000
)
update public.cockpit_project_items i set wbs_code = h.code
from hierarchy h where i.kind = 'issue' and i.owner_id = h.owner_id and i.project_id = h.project_id and i.id = h.id;

insert into public.cockpit_project_dependencies
  (owner_id, project_id, predecessor_kind, predecessor_id, successor_kind, successor_id)
select distinct i.owner_id, i.project_id, 'issue',
  case when relation.direction = 'blocks' then i.id else target.id end,
  'issue', case when relation.direction = 'blocks' then target.id else i.id end
from public.cockpit_project_items i
cross join lateral (values ('blocks'), ('blockedBy')) as relation(direction)
cross join lateral jsonb_array_elements(coalesce(i.source->'relations'->relation.direction, '[]'::jsonb)) entry
join public.cockpit_project_items target on target.owner_id = i.owner_id and target.project_id = i.project_id
  and target.kind = 'issue' and target.id <> i.id
  and (target.id = entry->>'id' or target.source->>'uuid' = entry->>'id')
where i.kind = 'issue';

alter table public.cockpit_ideas
  add column original_text text check (length(original_text) between 1 and 4000),
  add column project_id text,
  add constraint cockpit_idea_project foreign key (owner_id, project_id)
    references public.cockpit_projects(owner_id,id);
alter table public.cockpit_ideas drop constraint cockpit_ideas_intent_check;
alter table public.cockpit_ideas add constraint cockpit_ideas_intent_check
  check (intent in ('idea','action','decision','reference','project'));
grant insert (original_text), update (project_id) on public.cockpit_ideas to authenticated;
drop policy ideas_owner_classify on public.cockpit_ideas;
create policy ideas_owner_update on public.cockpit_ideas for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create function public.cockpit_keep_dispatched_intent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.dispatch_started_at is not null and new.intent is distinct from old.intent then
    raise exception 'L’intenzione è bloccata dopo l’avvio dell’invio.';
  end if;
  return new;
end $$;
create trigger cockpit_lock_dispatched_intent before update of intent on public.cockpit_ideas
  for each row execute function public.cockpit_keep_dispatched_intent();

create function public.cockpit_capture_ideas(capture_origin text, original text, entries jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  owner uuid := auth.uid();
  entry jsonb;
  idea_body text;
  idea_key text;
  added integer := 0;
begin
  if owner is null or capture_origin is null or capture_origin not in ('written','siri')
    or original is null or length(btrim(original)) not between 1 and 4000
    or entries is null or jsonb_typeof(entries) <> 'array' then
    raise exception 'Acquisizione non valida.';
  end if;
  if jsonb_array_length(entries) not between 1 and 24 then
    raise exception 'Salva da 1 a 24 voci alla volta.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cockpit-ideas:' || owner, 0));
  for entry in select value from jsonb_array_elements(entries) loop
    idea_body := btrim(entry->>'body');
    if idea_body is null or length(idea_body) not between 1 and 4000
      or entry->>'intent' is null or (entry->>'intent') not in ('idea','action','decision','reference','project') then
      raise exception 'Testo o intenzione non validi.';
    end if;
    idea_key := btrim(regexp_replace(lower(idea_body), '[[:space:][:punct:]]+', ' ', 'g'));
    if idea_key = '' then raise exception 'Scrivi un testo per ogni voce.'; end if;
    if not exists (
      select 1 from public.cockpit_ideas i where i.owner_id = owner
      and btrim(regexp_replace(lower(i.body), '[[:space:][:punct:]]+', ' ', 'g')) = idea_key
    ) then
      insert into public.cockpit_ideas (body, origin, intent, original_text)
      values (idea_body, capture_origin, entry->>'intent', original);
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

create function public.cockpit_promote_idea(idea_id uuid, project_name text)
returns text language plpgsql set search_path = '' as $$
declare
  idea public.cockpit_ideas%rowtype;
  new_project text := pg_catalog.gen_random_uuid()::text;
begin
  select * into idea from public.cockpit_ideas where owner_id = auth.uid() and id = idea_id for update;
  if not found then raise exception 'Idea non disponibile.'; end if;
  if idea.project_id is not null then return idea.project_id; end if;
  insert into public.cockpit_projects (id, name, description)
  values (new_project, btrim(project_name), idea.body);
  update public.cockpit_ideas set project_id = new_project where owner_id = auth.uid() and id = idea_id;
  return new_project;
end $$;

revoke execute on function public.cockpit_capture_ideas(text,text,jsonb),
  public.cockpit_promote_idea(uuid,text) from public, anon;
grant execute on function public.cockpit_capture_ideas(text,text,jsonb),
  public.cockpit_promote_idea(uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
