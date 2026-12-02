begin;
create table if not exists public.cockpit_agenda_snapshots (
 owner_id uuid not null references auth.users(id) on delete cascade,
 report_date date not null,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 updated_at timestamptz not null default now(),
 primary key(owner_id,report_date)
);
alter table public.cockpit_agenda_snapshots enable row level security;
alter table public.cockpit_agenda_snapshots force row level security;
revoke all on public.cockpit_agenda_snapshots from public,anon,authenticated;
grant select on public.cockpit_agenda_snapshots to authenticated;
grant select,insert,update,delete on public.cockpit_agenda_snapshots to service_role;
create policy cockpit_snapshot_owner_read on public.cockpit_agenda_snapshots for select to authenticated using ((select auth.uid())=owner_id);
commit;