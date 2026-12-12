-- Keep tables off the Data API. Only the named RPCs below are client entry points.
begin;
create role flash_access nologin noinherit;
grant flash_access to postgres;
create schema salon authorization flash_access;
revoke all on schema salon from public, anon, authenticated;
revoke create on schema public from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- The only functions needing access to managed Auth tables have no client grants.
create function salon.session_user_id(require_mfa boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.user_id from auth.sessions s where s.user_id = auth.uid()
    and s.id = (auth.jwt()->>'session_id')::uuid
    and (s.not_after is null or s.not_after > now())
    and (not require_mfa or auth.jwt()->>'aal'='aal2')
$$;
revoke all on function salon.session_user_id(boolean) from public, anon, authenticated;
grant execute on function salon.session_user_id(boolean) to flash_access;

set local role flash_access;
alter default privileges revoke execute on functions from public;
create domain salon.lkr_cents as bigint check (value between -9007199254740991 and 9007199254740991);

create table salon.employees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  job text not null check (length(job) between 1 and 80),
  shift_start time not null,
  shift_end time not null check (shift_end > shift_start),
  active boolean not null default true,
  revision integer not null default 1,
  created_at timestamptz not null default now()
);
-- No account row means scheduling only. An unbound row reserves an invitation.
create table salon.staff_accounts (
  employee_id uuid primary key references salon.employees(id),
  user_id uuid unique,
  email text unique not null check (email = lower(trim(email)) and length(email) <= 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  role text not null check (role in ('admin','staff'))
);
create table salon.audit_events (
  id bigint generated always as identity primary key,
  actor uuid not null references salon.employees(id),
  action text not null,
  record_id uuid not null,
  occurred_at timestamptz not null default now()
);
create table salon.request_keys (
  actor uuid not null references salon.employees(id),
  request_key uuid not null,
  input_hash bytea not null,
  result uuid not null references salon.employees(id),
  created_at timestamptz not null default now(),
  primary key (actor,request_key)
);
alter table salon.employees enable row level security;
alter table salon.staff_accounts enable row level security;
alter table salon.audit_events enable row level security;
alter table salon.request_keys enable row level security;
revoke all on all tables in schema salon from public, anon, authenticated;

create index audit_events_actor_idx on salon.audit_events(actor);
create index request_keys_result_idx on salon.request_keys(result);

create function salon.actor(admin_only boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select e.id from salon.employees e join salon.staff_accounts a on e.id=a.employee_id
  where a.user_id=salon.session_user_id(false) and e.active
    and (a.role='staff' or a.user_id=salon.session_user_id(true))
    and (a.role='admin' or not admin_only)
$$;

create function salon.my_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when salon.actor(false) is null then jsonb_build_object('role','mfa')
    else jsonb_build_object('id',e.id,'name',e.name,'job',e.job,'role',a.role,
      'start',to_char(e.shift_start,'HH24:MI'),'end',to_char(e.shift_end,'HH24:MI')) end
  from salon.staff_accounts a join salon.employees e on a.employee_id=e.id
  where a.user_id=salon.session_user_id(false) and e.active
$$;

create function salon.require_admin() returns uuid
language plpgsql stable set search_path = '' as $$
declare actor_id uuid := salon.actor(true);
begin
  if actor_id is null then raise insufficient_privilege using message='Active administrator with MFA required'; end if;
  return actor_id;
end $$;

create function salon.owner_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select jsonb_build_object('active',count(*) filter(where e.active),
    'accounts',count(a.user_id) filter(where e.active),
    'pending',count(a.email) filter(where e.active and a.user_id is null))
    from salon.employees e left join salon.staff_accounts a on e.id=a.employee_id);
end $$;

create function salon.list_employees() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
    'job',e.job,'active',e.active,'revision',e.revision,
    'start',to_char(e.shift_start,'HH24:MI'),'end',to_char(e.shift_end,'HH24:MI'),
    'email',a.email,'role',coalesce(a.role,'none'),'linked',a.user_id is not null)
    order by e.active desc,e.name,e.id),'[]'::jsonb)
    from salon.employees e left join salon.staff_accounts a on e.id=a.employee_id);
end $$;

create function salon.save_employee(request_key uuid, profile jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid;
  target uuid := (profile->>'id')::uuid;
  action text := case when target is null then 'employee.created' else 'employee.updated' end;
  access_role text := profile->>'role';
  address text := nullif(lower(trim(profile->>'email')),'');
  enabled boolean := (profile->>'active')::boolean;
  previous salon.staff_accounts%rowtype;
  prior salon.request_keys%rowtype;
  digest bytea := sha256(convert_to('save_employee:'||profile::text,'UTF8'));
begin
  -- Serialize rare team writes, including concurrent role changes and retries.
  perform salon.require_admin();
  lock table salon.employees in share row exclusive mode;
  caller := salon.require_admin();
  select * into prior from salon.request_keys r
    where r.actor=caller and r.request_key=save_employee.request_key;
  if found then
    if prior.input_hash is distinct from digest then
      raise exception 'Request key already used with different input' using errcode='22023';
    end if;
    return prior.result;
  end if;
  if access_role is null or access_role not in ('staff','admin','none')
    or (access_role='none') <> (address is null)
    or (profile->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or (profile->>'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Invalid access or shift' using errcode='22023';
  end if;
  if target is null then
    insert into salon.employees(name,job,shift_start,shift_end,active)
      values(trim(profile->>'name'),trim(profile->>'job'),(profile->>'start')::time,
        (profile->>'end')::time,enabled) returning id into target;
  else
    select * into previous from salon.staff_accounts where employee_id=target for update;
    if previous.email is not null and previous.email is distinct from address then
      raise exception 'Account email cannot be reassigned' using errcode='22023';
    end if;
    if target=caller and (not enabled or access_role<>'admin') then
      raise exception 'Cannot remove your own access' using errcode='42501';
    end if;
    update salon.employees set name=trim(profile->>'name'),job=trim(profile->>'job'),
      shift_start=(profile->>'start')::time,shift_end=(profile->>'end')::time,
      active=enabled,revision=revision+1
    where id=target and revision=(profile->>'revision')::int;
    if not found then raise exception 'Reload this profile before editing' using errcode='40001'; end if;
  end if;
  if access_role<>'none' then
    insert into salon.staff_accounts(employee_id,email,role) values(target,address,access_role)
      on conflict(employee_id) do update set role=excluded.role;
  end if;
  insert into salon.audit_events(actor,action,record_id) values(caller,action,target);
  insert into salon.request_keys(actor,request_key,input_hash,result)
    values(caller,request_key,digest,target);
  return target;
end $$;

-- Only use the reserved address, never a client-supplied role or Auth user ID.
create function salon.invite_target(employee uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select a.email from salon.staff_accounts a join salon.employees e on a.employee_id=e.id
    where e.id=employee and e.active and a.user_id is null);
end $$;

create function salon.link_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  -- Auth may insert the user first, then set invited_at in the same transaction.
  -- Only email addresses reserved by the owner can enter this project.
  if tg_op='INSERT' and not exists (
    select from salon.staff_accounts a join salon.employees e on e.id=a.employee_id
    where a.email=lower(new.email) and e.active and a.user_id is null
  ) then
    raise insufficient_privilege using message='A studio invitation is required';
  end if;
  if new.invited_at is not null then
    update salon.staff_accounts set user_id=new.id
      where email=lower(new.email) and user_id is null returning employee_id into target;
    if found then
      insert into salon.audit_events(actor,action,record_id) values(target,'account.linked',target);
    end if;
  end if;
  return new;
end $$;

grant usage on schema salon to authenticated;
grant execute on function salon.my_access(), salon.owner_summary(), salon.list_employees(),
  salon.save_employee(uuid,jsonb), salon.invite_target(uuid) to authenticated;
grant execute on function salon.actor(boolean) to authenticated;
reset role;
alter table salon.staff_accounts add foreign key(user_id) references auth.users(id) on delete restrict;
-- Keep elevated implementations outside the exposed schema. Public wrappers
-- run as the caller and preserve the API consumed by the two clients.
create function public.my_access() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.my_access() $$;
create function public.owner_summary() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.owner_summary() $$;
create function public.list_employees() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.list_employees() $$;
create function public.save_employee(request_key uuid, profile jsonb) returns uuid
language sql security invoker set search_path = '' as $$ select salon.save_employee($1,$2) $$;
create function public.invite_target(employee uuid) returns text
language sql stable security invoker set search_path = '' as $$ select salon.invite_target($1) $$;
revoke all on function public.my_access(), public.owner_summary(), public.list_employees(),
  public.save_employee(uuid,jsonb), public.invite_target(uuid) from public, anon;
grant execute on function public.my_access(), public.owner_summary(), public.list_employees(),
  public.save_employee(uuid,jsonb), public.invite_target(uuid) to authenticated;
create trigger flash_link_invitation after insert or update of invited_at on auth.users
  for each row execute function salon.link_invitation();

-- A public signup for a reserved address must not pre-empt the real invitation.
-- At commit, Auth must have marked it invited or confirmed by an administrator.
create function salon.check_registration() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from auth.users u where u.id=new.id and u.invited_at is null
    and u.email_confirmed_at is null) then
    raise insufficient_privilege using message='A studio invitation is required';
  end if;
  return null;
end $$;
revoke all on function salon.check_registration() from public, anon, authenticated;
create constraint trigger flash_check_registration after insert on auth.users
  deferrable initially deferred for each row execute function salon.check_registration();

-- Invalidate sessions on either access transition, including reactivation. Old JWTs
-- cannot regain access because session_user_id also checks the exact session ID.
create function salon.revoke_sessions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='employees' then
    delete from auth.sessions where user_id=(select a.user_id from salon.staff_accounts a where a.employee_id=new.id);
  else
    delete from auth.sessions where user_id=new.user_id;
  end if;
  return new;
end $$;
revoke all on function salon.revoke_sessions() from public, anon, authenticated;
create trigger flash_status_change after update of active on salon.employees
  for each row when (old.active is distinct from new.active) execute function salon.revoke_sessions();
create trigger flash_role_change after update of role on salon.staff_accounts
  for each row when (old.role is distinct from new.role) execute function salon.revoke_sessions();

insert into storage.buckets(id,name,public) values ('receipts','receipts',false);
create policy receipt_read on storage.objects for select to authenticated using (
  bucket_id='receipts' and ((select salon.actor(true)) is not null or
    ((select salon.actor(false)) is not null and split_part(name,'/',1)=(select auth.uid())::text))
);
create policy receipt_insert on storage.objects for insert to authenticated with check (
  bucket_id='receipts' and (select salon.actor(false)) is not null and split_part(name,'/',1)=(select auth.uid())::text
);
commit;
