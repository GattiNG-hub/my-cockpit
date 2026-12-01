-- Read-only inspection: no personal report content.
select schemaname,tablename,policyname,roles,cmd,qual,with_check
from pg_policies where schemaname='public' and tablename='briefings';
select relrowsecurity,relforcerowsecurity from pg_class
where oid='public.briefings'::regclass;
select has_table_privilege('anon','public.briefings','SELECT') as anon_read,
has_table_privilege('anon','public.briefings','INSERT') as anon_write;
