begin;
set local role flash_access;

-- Reuse the actor/key namespace. Results now identify inventory and drawer
-- records as well as employees. The actor FK and existing results stay intact.
alter table salon.request_keys drop constraint request_keys_result_fkey;

create table salon.catalog_items (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),
  kind text not null check(kind in ('service','product')),
  name text not null check(length(trim(name)) between 1 and 100),
  category text not null check(length(trim(category)) between 1 and 70),
  price_cents salon.lkr_cents not null check(price_cents between 0 and 99999999999),
  duration_min integer,
  low_stock integer,
  active boolean not null default false,
  quick_pick boolean not null default true,
  revision integer not null default 1,
  check(case when kind='service' then duration_min is not null and duration_min between 1 and 1440 and low_stock is null
    else duration_min is null and low_stock is not null and low_stock>=0 end)
);
create table salon.stock_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references salon.catalog_items(id),
  kind text not null check(kind in ('opening','receipt','adjustment')),
  units integer not null,
  reason text check(length(trim(reason)) between 1 and 300),
  actor uuid not null references salon.employees(id),
  posted_at timestamptz not null default clock_timestamp(),
  check ((kind='opening' and units>=0) or (kind='receipt' and units>0)
    or (kind='adjustment' and units<>0 and reason is not null))
);
create unique index first_count_per_product on salon.stock_moves(item_id) where kind='opening';
create index stock_moves_item_time on salon.stock_moves(item_id,posted_at desc);
create index stock_moves_actor on salon.stock_moves(actor);

create table salon.accounts (
  code text primary key check(code in ('drawer','bank','transit')),
  name text not null
);
insert into salon.accounts(code,name) values
  ('drawer','Cash drawer'),('bank','Studio bank account'),('transit','Cash in transit');

-- Opening float is a starting balance, never a sale or cash receipt.
create table salon.drawer_sessions (
  id uuid primary key default gen_random_uuid(),
  account text not null default 'drawer' references salon.accounts(code) check(account='drawer'),
  business_date date not null default (now() at time zone 'Asia/Colombo')::date,
  opened_at timestamptz not null default now(),
  opened_by uuid not null references salon.employees(id),
  opening_cents salon.lkr_cents not null check(opening_cents>=0),
  previous_close_cents salon.lkr_cents,
  opening_note text check(length(trim(opening_note)) between 1 and 300),
  closed_at timestamptz,
  accepted_cents salon.lkr_cents check(accepted_cents>=0),
  unique(account,business_date),
  check(previous_close_cents is null or previous_close_cents=opening_cents or opening_note is not null),
  check((closed_at is null)=(accepted_cents is null))
);
create unique index one_open_drawer on salon.drawer_sessions(account) where closed_at is null;
create index drawer_session_actor on salon.drawer_sessions(opened_by);

alter table salon.catalog_items enable row level security;
alter table salon.stock_moves enable row level security;
alter table salon.accounts enable row level security;
alter table salon.drawer_sessions enable row level security;
revoke all on salon.catalog_items,salon.stock_moves,salon.accounts,salon.drawer_sessions from public, anon, authenticated;

-- Only called by the private write functions. Serialize retries before locking
-- inventory or the shared drawer. A failed write also rolls back its key.
create function salon.begin_write(who uuid, k uuid, op text, payload jsonb) returns uuid
language plpgsql set search_path='' as $$
declare
  prior salon.request_keys%rowtype;
  fingerprint bytea := sha256(convert_to(op||':'||payload::text,'UTF8'));
begin
  if who is null then raise insufficient_privilege; end if;
  if k is null or payload is null then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(who::text||k::text,0));
  select * into prior from salon.request_keys where actor=who and request_key=k;
  if prior.input_hash is distinct from fingerprint and found then
    raise exception 'Request key already used with different input' using errcode='22023';
  end if;
  return prior.result;
end $$;
create function salon.finish_write(who uuid,k uuid,op text,payload jsonb,target uuid) returns uuid
language plpgsql set search_path='' as $$
begin
  insert into salon.request_keys(actor,request_key,input_hash,result)
    values(who,k,sha256(convert_to(op||':'||payload::text,'UTF8')),target);
  insert into salon.audit_events(actor,action,record_id) values(who,op,target);
  return target;
end $$;

create function salon.catalog_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare admin_view boolean := salon.actor(true) is not null;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('units',m.units) order by i.name,i.code)
      from salon.catalog_items i left join
        (select item_id,sum(units) units from salon.stock_moves group by item_id) m on i.id=m.item_id
      where admin_view or i.active),'[]'::jsonb),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
      from salon.employees where active),'[]'::jsonb));
end $$;

create function salon.save_catalog_item(request_key uuid, item jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  target uuid := (item->>'id')::uuid;
  code_in text := upper(trim(item->>'code'));
  is_active boolean := (item->>'active')::boolean;
  opening integer := (item->>'opening_units')::integer;
  operation text := case when target is null then 'catalog.created' else 'catalog.updated' end;
  replay uuid := salon.begin_write(who,request_key,operation,item);
begin
  if replay is not null then return replay; end if;
  if target is null then
    insert into salon.catalog_items(code,kind,name,category,price_cents,duration_min,low_stock,quick_pick,active)
      values(code_in,item->>'kind',trim(item->>'name'),trim(item->>'category'),(item->>'price_cents')::bigint,
        (item->>'duration_min')::int,(item->>'low_stock')::int,(item->>'quick_pick')::boolean,is_active)
      returning id into target;
  else
    update salon.catalog_items set name=trim(item->>'name'),category=trim(item->>'category'),
      price_cents=(item->>'price_cents')::bigint,duration_min=(item->>'duration_min')::int,
      low_stock=(item->>'low_stock')::int,quick_pick=(item->>'quick_pick')::boolean,
      active=is_active,revision=revision+1
      where id=target and code=code_in and kind=item->>'kind' and revision=(item->>'revision')::int;
    if not found then raise exception 'Refresh item before editing' using errcode='40001'; end if;
  end if;
  if opening is not null then
    if item->>'kind'<>'product' then raise invalid_parameter_value; end if;
    insert into salon.stock_moves(item_id,kind,units,actor) values(target,'opening',opening,who);
  end if;
  if is_active and item->>'kind'='product' and not exists(
     select from salon.stock_moves where item_id=target and kind='opening') then
    raise exception 'Count opening stock before activation' using errcode='22023';
  end if;
  return salon.finish_write(who,request_key,operation,item,target);
end $$;

-- Import metadata only. Existing prices, activation and counts never change on reimport.
create function salon.import_catalog(request_key uuid, items jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  replay uuid := salon.begin_write(who,request_key,'catalog.imported',items);
begin
  if replay is not null then return replay; end if;
  if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500 then
    raise invalid_parameter_value;
  end if;
  with added as (
    insert into salon.catalog_items(code,kind,name,category,price_cents,duration_min,low_stock,quick_pick)
    select upper(trim(x->>'code')),x->>'kind',trim(x->>'name'),trim(x->>'category'),
      (x->>'price_cents')::bigint,(x->>'duration_min')::int,(x->>'low_stock')::int,
      coalesce((x->>'quick_pick')::boolean,true)
    from jsonb_array_elements(items) x order by 1
    on conflict(code) do nothing returning id
  ) insert into salon.audit_events(actor,action,record_id) select who,'catalog.created',id from added;
  return salon.finish_write(who,request_key,'catalog.imported',items,gen_random_uuid());
end $$;

create function salon.record_stock(request_key uuid, movement jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  replay uuid := salon.begin_write(who,request_key,'stock.recorded',movement);
  target uuid := (movement->>'item_id')::uuid;
  amount int := (movement->>'units')::integer;
  balance bigint;
  movement_id uuid;
begin
  if replay is not null then return replay; end if;
  if movement->>'kind' not in ('receipt','adjustment') then raise invalid_parameter_value; end if;
  perform 1 from salon.catalog_items where id=target and kind='product' for update;
  if not found then raise invalid_parameter_value; end if;
  select sum(units) into balance from salon.stock_moves where item_id=target;
  if balance is null or balance+amount not between 0 and 2147483647 then
    raise exception 'Invalid stock balance' using errcode='22023';
  end if;
  insert into salon.stock_moves(item_id,kind,units,reason,actor)
    values(target,movement->>'kind',amount,nullif(trim(movement->>'reason'),''),who)
    returning id into movement_id;
  update salon.catalog_items set revision=revision+1 where id=target;
  return salon.finish_write(who,request_key,'stock.recorded',movement,movement_id);
end $$;

create function salon.stock_history(item_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform salon.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(m) order by m.posted_at desc) from (
    select s.id,s.posted_at,s.kind,s.units,s.reason,e.name as employee
    from salon.stock_moves s join salon.employees e on s.actor=e.id
    where s.item_id=stock_history.item_id order by s.posted_at desc limit 30
  ) m),'[]'::jsonb);
end $$;

create function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),'previous_close_cents',
    (select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'session',(select jsonb_build_object('id',d.id,'business_date',d.business_date,
      'opened_by',e.name,'opened_at',d.opened_at,'opening_cents',d.opening_cents)
      from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by where d.closed_at is null));
end $$;

create function salon.open_drawer(request_key uuid, opening jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  replay uuid := salon.begin_write(who,request_key,'drawer.opened',opening);
  target uuid;
  previous bigint;
begin
  if replay is not null then return replay; end if;
  perform 1 from salon.accounts where code='drawer' for update;
  if exists(select from salon.drawer_sessions where closed_at is null) then
    raise exception 'Drawer already open' using errcode='55000';
  end if;
  select accepted_cents into previous from salon.drawer_sessions
    where closed_at is not null order by closed_at desc limit 1;
  insert into salon.drawer_sessions(opened_by,opening_cents,previous_close_cents,opening_note)
    values(who,(opening->>'opening_cents')::bigint,previous,nullif(trim(opening->>'note'),''))
    returning id into target;
  return salon.finish_write(who,request_key,'drawer.opened',opening,target);
end $$;

reset role;

create function public.catalog_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.catalog_snapshot()
$$;
revoke all on function public.catalog_snapshot(), salon.catalog_snapshot() from public, anon;
grant execute on function public.catalog_snapshot(), salon.catalog_snapshot() to authenticated;

create function public.save_catalog_item(request_key uuid, item jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.save_catalog_item($1,$2)
$$;
revoke all on function public.save_catalog_item(uuid,jsonb), salon.save_catalog_item(uuid,jsonb) from public, anon;
grant execute on function public.save_catalog_item(uuid,jsonb), salon.save_catalog_item(uuid,jsonb) to authenticated;

create function public.import_catalog(request_key uuid, items jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.import_catalog($1,$2)
$$;
revoke all on function public.import_catalog(uuid,jsonb), salon.import_catalog(uuid,jsonb) from public, anon;
grant execute on function public.import_catalog(uuid,jsonb), salon.import_catalog(uuid,jsonb) to authenticated;

create function public.record_stock(request_key uuid, movement jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.record_stock($1,$2)
$$;
revoke all on function public.record_stock(uuid,jsonb), salon.record_stock(uuid,jsonb) from public, anon;
grant execute on function public.record_stock(uuid,jsonb), salon.record_stock(uuid,jsonb) to authenticated;

create function public.stock_history(item_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.stock_history($1)
$$;
revoke all on function public.stock_history(uuid), salon.stock_history(uuid) from public, anon;
grant execute on function public.stock_history(uuid), salon.stock_history(uuid) to authenticated;

create function public.drawer_status() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.drawer_status()
$$;
revoke all on function public.drawer_status(), salon.drawer_status() from public, anon;
grant execute on function public.drawer_status(), salon.drawer_status() to authenticated;

create function public.open_drawer(request_key uuid, opening jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.open_drawer($1,$2)
$$;
revoke all on function public.open_drawer(uuid,jsonb), salon.open_drawer(uuid,jsonb) from public, anon;
grant execute on function public.open_drawer(uuid,jsonb), salon.open_drawer(uuid,jsonb) to authenticated;

commit;
