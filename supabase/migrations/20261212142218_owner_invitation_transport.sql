-- Hosted initial setup only. Do not change a pre-existing HTTP extension.
-- Never replay an email when provisioning a different project.
do $$
begin
  if exists(select from pg_available_extensions where name='http' and installed_version is null)
     and exists(select from salon.staff_accounts where role='admin' and user_id is null) then
    create schema flash_invite_setup;
    revoke all on schema flash_invite_setup from public, anon, authenticated;
    create extension http with schema flash_invite_setup;
    revoke execute on all functions in schema flash_invite_setup from public, anon, authenticated;
  end if;
end $$;
