-- Read-only, no business rows or function bodies returned.
with inventory as (
 select 'relation' kind, n.nspname||'.'||c.relname ident,
 concat_ws('|',c.relkind,c.relrowsecurity,c.relacl,case when c.relkind='v' then pg_get_viewdef(c.oid) end) detail
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where (n.nspname='salon' or n.nspname='public' and c.relname='calendar_revision') and c.relkind in ('r','v','m','S')
 union all
 select 'column',table_schema||'.'||table_name||'.'||column_name,concat_ws('|',data_type,is_nullable,column_default)
 from information_schema.columns where table_schema='salon' or (table_schema='public' and table_name='calendar_revision')
 union all
 select 'function',n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
 concat_ws('|',md5(pg_get_functiondef(p.oid)),p.proacl,p.prosecdef)
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('salon','public') and p.prokind='f'
 union all
 select 'trigger',tgname,pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and
 (tgrelid in (select oid from pg_class where relnamespace='salon'::regnamespace) or tgname='flash_link_invitation')
 union all
 select 'constraint',conrelid::regclass::text||'.'||conname,pg_get_constraintdef(oid) from pg_constraint where connamespace='salon'::regnamespace
 union all
 select 'policy',schemaname||'.'||tablename||'.'||policyname,concat_ws('|',cmd,roles,qual,with_check)
 from pg_policies where schemaname in ('salon','public','storage')
 union all select 'extension',extname,extversion from pg_extension
)
select md5(string_agg(concat_ws('|',kind,ident,detail),E'\n' order by kind,ident,detail)) fingerprint,
 (select md5(string_agg(detail,E'\n' order by detail)) from (
   select concat_ws('|',schemaname,tablename,indexname,indexdef) detail from pg_indexes
   where schemaname in ('salon','public')
   union all select concat_ws('|',n.nspname,c.relname,c.relforcerowsecurity,c.relowner::regrole,
     a.attname,format_type(a.atttypid,a.atttypmod),a.attacl,a.attidentity,a.attgenerated)
     from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
     where n.nspname in ('salon','public') and a.attnum>0 and not a.attisdropped
   union all select concat_ws('|',nspname,nspacl) from pg_namespace where nspname in ('salon','public')
   union all select concat_ws('|',tgrelid::regclass,tgname,tgenabled) from pg_trigger
     where not tgisinternal and (tgrelid in (select oid from pg_class where relnamespace='salon'::regnamespace) or tgname='flash_link_invitation')
 ) structure) structure,
 jsonb_agg(jsonb_build_array(kind,ident,md5(detail)) order by kind,ident) inventory,
 (select count(*) from pg_tables where schemaname='salon' and not rowsecurity) exposed,
 (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('issue_invoice','my_access','owner_report','invite_target') and has_function_privilege('authenticated',oid,'execute') and not has_function_privilege('anon',oid,'execute')) allowed,
 (select count(*) from pg_policies where schemaname='storage' and policyname in ('receipt_read','receipt_insert')) policies,
 exists(select from storage.buckets where id='receipts' and not public) private_receipts
 from inventory
