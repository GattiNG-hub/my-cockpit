begin;
-- Use two synthetic identities; no auth.users inserts or real report reads.
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select count(*)=0 as synthetic_identity_cannot_read_existing_reports from public.briefings;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select count(*)=0 as second_identity_cannot_read_existing_reports from public.briefings;
rollback;