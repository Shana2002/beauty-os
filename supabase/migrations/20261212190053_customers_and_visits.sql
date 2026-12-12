begin;
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
grant usage on schema extensions to flash_access;

-- Only an invalidation counter is published. Read the actual day through the checked RPC.
create table public.calendar_revision (
  singleton boolean primary key default true check(singleton),
  revision bigint not null default 0
);
insert into public.calendar_revision default values;
alter table public.calendar_revision enable row level security;
revoke all on public.calendar_revision from public, anon, authenticated;
grant select on public.calendar_revision to authenticated;
grant select,update on public.calendar_revision to flash_access;
create policy calendar_read on public.calendar_revision for select to authenticated
  using ((select salon.actor(false)) is not null);
create policy calendar_notify on public.calendar_revision for all to flash_access using (true) with check (true);
do $$ begin
  if exists(select from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.calendar_revision;
  end if;
end $$;

set local role flash_access;
set local search_path=pg_catalog,extensions,public;
create table salon.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 100),
  mobile text not null check(mobile ~ '^\+947[0-9]{8}$'),
  birthday date check(isfinite(birthday) and birthday >= date '0001-01-01'),
  marketing boolean not null default false,
  revision int not null default 1
);
create index customer_mobile on salon.customers(mobile);
create index customer_name on salon.customers(lower(name));

create table salon.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references salon.customers,
  status text not null default 'booked' check(status in
    ('booked','checked_in','in_service','completed','cancelled','no_show')),
  revision int not null default 1,
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  bill_id uuid unique,
  check(bill_id is null or status='completed')
);
create index visit_customer on salon.appointments(customer_id,starts_at desc);
create index visit_calendar on salon.appointments(starts_at);
create table salon.shifts (
  employee_id uuid not null references salon.employees,
  day date not null,
  opens time not null,
  closes time not null check(closes>opens),
  primary key(employee_id,day)
);
-- Timed leave and calendar blocks compete with visits for the same resource.
create table salon.appointment_slots (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references salon.appointments,
  item_id uuid references salon.catalog_items,
  employee_id uuid not null references salon.employees,
  kind text not null check(kind in ('service','leave','block')),
  during tstzrange not null check(not isempty(during) and lower_inc(during) and not upper_inc(during)),
  active boolean not null default true,
  check((kind='service')=(appointment_id is not null) and (kind='service')=(item_id is not null)),
  exclude using gist (employee_id with =, during with &&) where (active)
);
create index slot_visit on salon.appointment_slots(appointment_id);
create index slot_employee on salon.appointment_slots(employee_id);
create index slot_item on salon.appointment_slots(item_id);
alter table salon.invoices
  add column appointment_id uuid unique references salon.appointments,
  add column customer_id uuid references salon.customers;
create index invoice_customer on salon.invoices(customer_id);
alter table salon.customers enable row level security;
alter table salon.appointments enable row level security;
alter table salon.shifts enable row level security;
alter table salon.appointment_slots enable row level security;
revoke all on salon.customers,salon.appointments,salon.shifts,salon.appointment_slots from public,anon,authenticated;

create function salon.mobile_number(input text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(regexp_replace(input,'[ ()-]','','g'),'^(\+94|94|0)?(7[0-9]{8})$','+94\2')
$$;
create function salon.save_customer(request_key uuid,profile jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'customer.saved',profile);
  target uuid:=(profile->>'id')::uuid;
  phone text:=salon.mobile_number(profile->>'mobile');
  dob date:=nullif(profile->>'birthday','')::date;
  opt_in boolean:=(profile->>'marketing')::boolean;
  label text:=trim(profile->>'name');
begin
  if prior is not null then return prior; end if;
  if profile - array['id','revision','name','mobile','birthday','marketing','allow_shared'] <> '{}'
     or phone is null or phone !~ '^\+947[0-9]{8}$' or dob>salon.business_day()
     or nullif(label,'') is null or opt_in is null then raise invalid_parameter_value; end if;
  -- Serialize duplicate checks without imposing uniqueness on a family phone.
  perform pg_advisory_xact_lock(hashtextextended(phone,1));
  if (profile->>'allow_shared')::boolean is not true and exists(
    select from salon.customers where mobile=phone and id is distinct from target
  ) then raise exception 'A profile already uses this mobile. Check the matches or confirm a shared number.'; end if;
  if target is null then
    insert into salon.customers(name,mobile,birthday,marketing) values(label,phone,dob,opt_in) returning id into target;
  else
    update salon.customers set name=label,mobile=phone,birthday=dob,marketing=opt_in,revision=revision+1
      where id=target and revision=(profile->>'revision')::int;
    if not found then raise exception 'Profile changed. Reopen it before saving.'; end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  return salon.finish_write(who,request_key,'customer.saved',profile,target);
end $$;

create function salon.find_customers(search text,mode text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  term text:=trim(search);
  phone text:=salon.mobile_number(term);
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  if mode in ('duplicates','birthdays') then perform salon.require_admin();
  elsif mode is distinct from 'search' then raise invalid_parameter_value; end if;
  return coalesce((select jsonb_agg(to_jsonb(matches)) from (
    select c.*, exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id) as shared
    from salon.customers c where case mode
      when 'duplicates' then exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id)
      when 'birthdays' then c.birthday is not null
      else strpos(lower(c.name),lower(term))>0 or c.mobile=phone or
        (term ~ '[0-9]' and strpos(c.mobile,regexp_replace(regexp_replace(term,'[^0-9]','','g'),'^0','94'))>0)
      end
    order by case when mode='duplicates' then c.mobile end, c.mobile=phone desc,lower(c.name),c.id
    limit case when mode='search' then 50 end
  ) matches),'[]');
end $$;

create function salon.visit_lines(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('item_id',s.item_id,'name',i.name,'employee_id',e.id,
    'performer',e.name,'minutes',extract(epoch from upper(s.during)-lower(s.during))/60)
    order by lower(s.during))
  from salon.appointment_slots s join salon.catalog_items i on s.item_id=i.id
  join salon.employees e on e.id=s.employee_id where s.appointment_id=target
$$;
create function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',i.number,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;
create function salon.customer_visits(customer_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null or customer_id is null then raise insufficient_privilege; end if;
  return salon.visits(null,customer_id);
end $$;
create function salon.day_schedule(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=day::date;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('visits',salon.visits(d,null),'roster',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
      'start',to_char(coalesce(h.opens,e.shift_start),'HH24:MI'),
      'end',to_char(coalesce(h.closes,e.shift_end),'HH24:MI'),'custom',h.day is not null) order by e.name,e.id)
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d where e.active),'[]'),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'employee',e.name,'kind',s.kind,
      'start',lower(s.during),'end',upper(s.during)) order by lower(s.during))
      from salon.appointment_slots s join salon.employees e on e.id=s.employee_id
      where s.active and s.kind<>'service' and (lower(s.during) at time zone 'Asia/Colombo')::date=d),'[]'));
end $$;

create function salon.book_visit(request_key uuid,visit jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'visit.booked',visit);
  target uuid:=(visit->>'id')::uuid;
  customer uuid:=(visit->>'customer_id')::uuid;
  d date:=(visit->>'day')::date;
  first_time timestamptz:=(d+(visit->>'start')::time) at time zone 'Asia/Colombo';
  slot_start timestamptz:=first_time;
  slot_end timestamptz;
  line jsonb;
  stylist uuid;
  service uuid;
  minutes int;
  shift_open time;
  shift_close time;
begin
  if prior is not null then return prior; end if;
  if jsonb_typeof(visit->'lines') is distinct from 'array' or jsonb_array_length(visit->'lines') not between 1 and 30
      or first_time is null or not isfinite(d) or d<salon.business_day()
      or visit->>'start' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise invalid_parameter_value; end if;
  if target is null then
    insert into salon.appointments(customer_id,starts_at,ends_at) values(customer,first_time,first_time+interval '1 minute')
      returning id into target;
  else
    update salon.appointments set starts_at=first_time,ends_at=first_time+interval '1 minute',revision=revision+1
      where id=target and status='booked' and revision=(visit->>'revision')::int and customer_id=customer;
    if not found then raise exception 'This visit changed. Refresh the calendar.'; end if;
    delete from salon.appointment_slots where appointment_id=target;
  end if;
  -- Lock all assigned staff in deterministic order, including against day-shift edits.
  perform from salon.employees where id in (
    select (x->>'employee_id')::uuid from jsonb_array_elements(visit->'lines') x
  ) order by id for share;
  for line in select value from jsonb_array_elements(visit->'lines') loop
    stylist:=(line->>'employee_id')::uuid;
    service:=(line->>'item_id')::uuid;
    select duration_min into minutes from salon.catalog_items where id=service and active and kind='service' for share;
    if not found then raise exception 'Select an active service.'; end if;
    slot_end:=slot_start+make_interval(mins=>minutes);
    select coalesce(h.opens,e.shift_start),coalesce(h.closes,e.shift_end) into shift_open,shift_close
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d
      where e.id=stylist and e.active;
    if not found or slot_start<((d+shift_open) at time zone 'Asia/Colombo')
        or slot_end>((d+shift_close) at time zone 'Asia/Colombo') then
      raise exception 'The service falls outside the employee’s shift.';
    end if;
    insert into salon.appointment_slots(appointment_id,item_id,employee_id,kind,during)
      values(target,service,stylist,'service',tstzrange(slot_start,slot_end,'[)'));
    slot_start:=slot_end;
  end loop;
  update salon.appointments set ends_at=slot_end where id=target;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'visit.booked',visit,target);
end $$;

create function salon.set_availability(request_key uuid,entry jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'availability.saved',entry);
  stylist uuid:=(entry->>'employee_id')::uuid;
  op text:=entry->>'kind';
  d date:=(entry->>'day')::date;
  start_time time:=(entry->>'start')::time;
  end_time time:=(entry->>'end')::time;
  period tstzrange;
  target uuid;
begin
  if prior is not null then return prior; end if;
  if op='release' then
    update salon.appointment_slots set active=false where id=(entry->>'id')::uuid and active and kind<>'service'
      returning id into target;
    if not found then raise exception 'This block has changed. Refresh the calendar.'; end if;
  else
    perform from salon.employees where id=stylist and active for update;
    if not found or not isfinite(d) or d is null or d<salon.business_day() then raise invalid_parameter_value; end if;
    if op='reset' then
      select shift_start,shift_end into start_time,end_time from salon.employees where id=stylist;
    end if;
    if start_time is null or end_time is null or start_time>=end_time then
      raise exception 'The end must be after the start.';
    end if;
    period:=tstzrange((d+start_time) at time zone 'Asia/Colombo',(d+end_time) at time zone 'Asia/Colombo','[)');
    if op in ('shift','reset') then
      if exists(select from salon.appointment_slots s where s.employee_id=stylist and active and kind='service'
        and (lower(during) at time zone 'Asia/Colombo')::date=d and not during <@ period)
        then raise exception 'This shift would exclude an appointment.'; end if;
      delete from salon.shifts where employee_id=stylist and day=d;
      if op='shift' then insert into salon.shifts values(stylist,d,start_time,end_time); end if;
      target:=stylist;
    elsif op in ('block','leave') then
      insert into salon.appointment_slots(employee_id,kind,during) values(stylist,op,period) returning id into target;
    else raise invalid_parameter_value; end if;
  end if;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'availability.saved',entry,target);
end $$;

create function salon.visit_action(request_key uuid,change jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  op text:=change->>'action';
  prior uuid:=salon.begin_write(who,request_key,'visit.'||op,change);
  v salon.appointments%rowtype;
  target uuid;
begin
  if prior is not null then return prior; end if;
  select * into v from salon.appointments where id=(change->>'id')::uuid for update;
  if not found then raise invalid_parameter_value; end if;
  if op='create_bill' and v.status='completed' then
    target:=coalesce(v.bill_id,gen_random_uuid());
    if v.bill_id is null then
      update salon.appointments set bill_id=target,revision=revision+1 where id=v.id;
    end if;
  else
    if v.revision is distinct from (change->>'revision')::int or op is null or not (
      (v.status='booked' and op in ('checked_in','cancelled','no_show')) or
      (v.status='checked_in' and op in ('in_service','cancelled')) or
      (v.status='in_service' and op='completed')
    ) then raise exception 'Invalid or outdated status. Refresh the calendar.'; end if;
    target:=v.id;
    update salon.appointments set status=op,revision=revision+1 where id=target;
    if op in ('cancelled','no_show') then
      update salon.appointment_slots set active=false where appointment_id=target;
    end if;
  end if;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'visit.'||op,change,target);
end $$;

-- Reuse Phase 3 inside the same transaction. Only the checked wrapper may call the old function.
alter function salon.issue_invoice(uuid,jsonb) rename to post_cash;
revoke all on function salon.post_cash(uuid,jsonb) from public,anon,authenticated;
create function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb:=payload->'bill';
  customer uuid:=(bill->>'customer_id')::uuid;
  visit_id uuid:=(bill->>'appointment_id')::uuid;
  v salon.appointments%rowtype;
  result jsonb;
  services jsonb;
begin
  if prior is not null then return salon.receipt(prior); end if;
  if visit_id is not null or bill->>'bill_id' is not null then
    select * into v from salon.appointments where id=visit_id for update;
    if not found or v.status<>'completed' or v.bill_id is null
      or v.bill_id is distinct from (bill->>'bill_id')::uuid or v.customer_id is distinct from customer then
      raise exception 'Open the completed visit from the calendar.';
    end if;
    if exists(select from salon.invoices where appointment_id=v.id) then
      raise exception 'This visit has already been paid. Check the receipt before taking cash.';
    end if;
  elsif customer is not null and not exists(select from salon.customers where id=customer) then
    raise exception 'Select an existing customer.';
  end if;
  result:=salon.post_cash(request_key,payload);
  if visit_id is not null then
    select jsonb_agg(jsonb_build_array(item_id,provider) order by position) into services
      from salon.invoice_lines where invoice_id=(result->>'id')::uuid and provider is not null;
    if services is distinct from (select jsonb_agg(jsonb_build_array(item_id,employee_id) order by lower(during))
        from salon.appointment_slots where appointment_id=visit_id and active) then
      raise exception 'Keep all booked services and their assigned performers.';
    end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  if customer is not null then
    update salon.invoices set customer_id=customer,appointment_id=visit_id where id=(result->>'id')::uuid;
  end if;
  return result;
end $$;
reset role;

create or replace function public.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.issue_invoice($1,$2)
$$;
grant execute on function salon.issue_invoice(uuid,jsonb) to authenticated;

create function public.save_customer(request_key uuid,profile jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.save_customer($1,$2)
$$;
revoke all on function public.save_customer(uuid,jsonb), salon.save_customer(uuid,jsonb) from public, anon;
grant execute on function public.save_customer(uuid,jsonb), salon.save_customer(uuid,jsonb) to authenticated;

create function public.find_customers(search text,mode text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.find_customers($1,$2)
$$;
revoke all on function public.find_customers(text,text), salon.find_customers(text,text) from public, anon;
grant execute on function public.find_customers(text,text), salon.find_customers(text,text) to authenticated;

create function public.customer_visits(customer_id uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.customer_visits($1)
$$;
revoke all on function public.customer_visits(uuid), salon.customer_visits(uuid) from public, anon;
grant execute on function public.customer_visits(uuid), salon.customer_visits(uuid) to authenticated;

create function public.day_schedule(day text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.day_schedule($1)
$$;
revoke all on function public.day_schedule(text), salon.day_schedule(text) from public, anon;
grant execute on function public.day_schedule(text), salon.day_schedule(text) to authenticated;

create function public.book_visit(request_key uuid,visit jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.book_visit($1,$2)
$$;
revoke all on function public.book_visit(uuid,jsonb), salon.book_visit(uuid,jsonb) from public, anon;
grant execute on function public.book_visit(uuid,jsonb), salon.book_visit(uuid,jsonb) to authenticated;

create function public.set_availability(request_key uuid,entry jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.set_availability($1,$2)
$$;
revoke all on function public.set_availability(uuid,jsonb), salon.set_availability(uuid,jsonb) from public, anon;
grant execute on function public.set_availability(uuid,jsonb), salon.set_availability(uuid,jsonb) to authenticated;

create function public.visit_action(request_key uuid,change jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.visit_action($1,$2)
$$;
revoke all on function public.visit_action(uuid,jsonb), salon.visit_action(uuid,jsonb) from public, anon;
grant execute on function public.visit_action(uuid,jsonb), salon.visit_action(uuid,jsonb) to authenticated;

commit;
