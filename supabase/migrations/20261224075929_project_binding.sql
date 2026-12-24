-- This table has at most one row. Only the protected worker records a verified identity.
-- Keep upgraded sessions usable until the project has been reconciled and bound.
begin;
create table salon.installation (
  singleton boolean primary key default true check (singleton),
  shop_id text not null check (shop_id ~ '^shop_[a-z0-9]{4,40}$'),
  environment text not null check (environment in ('local','development','staging','production')),
  project_ref text not null check (project_ref ~ '^[a-z]{20}$')
);
alter table salon.installation enable row level security;
revoke all on salon.installation from public, anon, authenticated, flash_access;
create or replace function salon.session_user_id(require_mfa boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.user_id from auth.sessions s where s.user_id=auth.uid()
    and s.id=(auth.jwt()->>'session_id')::uuid
    and (s.not_after is null or s.not_after>now())
    and (not require_mfa or auth.jwt()->>'aal'='aal2')
    and not exists (
      select from salon.installation i
      where (auth.jwt()->>'iss') is distinct from 'https://'||i.project_ref||'.supabase.co/auth/v1'
    )
$$;
revoke all on function salon.session_user_id(boolean) from public, anon, authenticated;
grant execute on function salon.session_user_id(boolean) to flash_access;
-- No client writes to branding. Upload reviewed public graphics only, never receipts.
insert into storage.buckets(id,name,public) values ('branding','branding',true);
commit;
