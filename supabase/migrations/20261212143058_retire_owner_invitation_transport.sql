-- Remove only the transport created in the dedicated setup schema.
do $$
begin
  if exists(select from pg_extension e join pg_namespace n on n.oid=e.extnamespace
    where e.extname='http' and n.nspname='flash_invite_setup') then
    drop extension http;
    drop schema flash_invite_setup;
  end if;
end $$;
