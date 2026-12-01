begin;
create table if not exists public.briefings (
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 report_date date not null,
 payload jsonb not null check (jsonb_typeof(payload)='object'),
 updated_at timestamptz not null default now(),
 primary key(owner_id,report_date)
);
alter table public.briefings enable row level security;
alter table public.briefings force row level security;
revoke all on public.briefings from anon;
grant select,insert,update,delete on public.briefings to authenticated;
create policy "owner_select" on public.briefings for select to authenticated using ((select auth.uid())=owner_id);
create policy "owner_insert" on public.briefings for insert to authenticated with check ((select auth.uid())=owner_id);
create policy "owner_update" on public.briefings for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
create policy "owner_delete" on public.briefings for delete to authenticated using ((select auth.uid())=owner_id);
commit;