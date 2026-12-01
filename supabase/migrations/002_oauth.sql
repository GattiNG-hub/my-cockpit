begin;
create table if not exists public.cockpit_oauth (
 owner_id uuid not null references auth.users(id) on delete cascade,
 provider text not null,
 state_hash text,
 verifier text,
 expires_at timestamptz,
 refresh_token text,
 primary key(owner_id,provider)
);
alter table public.cockpit_oauth enable row level security;
alter table public.cockpit_oauth force row level security;
revoke all on public.cockpit_oauth from public,anon,authenticated;
grant select,insert,update,delete on public.cockpit_oauth to service_role;
commit;