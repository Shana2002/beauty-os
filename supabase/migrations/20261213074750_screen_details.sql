begin;
set local role flash_access;
-- Keep the checked read RPCs and their grants. Calendar lists only need a masked mobile.
create or replace function salon.find_customers(search text,mode text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  term text:=trim(search);
  phone text:=salon.mobile_number(term);
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  if mode in ('duplicates','birthdays') then perform salon.require_admin();
  elsif mode is distinct from 'search' then raise invalid_parameter_value; end if;
  return coalesce((select jsonb_agg(to_jsonb(matches)) from (
    select c.*,stats.visits,stats.last_visit, exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id) as shared
    from salon.customers c
    cross join lateral (
      select count(*) as visits, (max(a.starts_at) at time zone 'Asia/Colombo')::date as last_visit
      from salon.appointments a where a.customer_id=c.id and a.status='completed'
    ) stats where case mode
      when 'duplicates' then exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id)
      when 'birthdays' then c.birthday is not null
      else strpos(lower(c.name),lower(term))>0 or c.mobile=phone or
        (term ~ '[0-9]' and strpos(c.mobile,regexp_replace(regexp_replace(term,'[^0-9]','','g'),'^0','94'))>0)
      end
    order by case when mode='duplicates' then c.mobile end, c.mobile=phone desc,stats.last_visit desc nulls last,lower(c.name),c.id
    limit case when mode='search' then 50 end
  ) matches),'[]');
end $$;

create or replace function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,
    'mobile_hint','0'||substr(c.mobile,4,2)||' ••• '||right(c.mobile,4),'total_cents',i.total_cents,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',i.number,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;

create or replace function salon.day_schedule(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=day::date;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('visits',salon.visits(d,null),'roster',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
      'start',to_char(coalesce(h.opens,e.shift_start),'HH24:MI'),
      'end',to_char(coalesce(h.closes,e.shift_end),'HH24:MI'),'custom',h.day is not null) order by e.name,e.id)
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d where e.active),'[]'),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'employee',e.name,'employee_id',e.id,'kind',s.kind,
      'start',lower(s.during),'end',upper(s.during)) order by lower(s.during))
      from salon.appointment_slots s join salon.employees e on e.id=s.employee_id
      where s.active and s.kind<>'service' and (lower(s.during) at time zone 'Asia/Colombo')::date=d),'[]'));
end $$;

create or replace function salon.transaction_history(kind text,search text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  admin_view boolean:=salon.actor(true) is not null;
  since_time timestamptz:=salon.business_day()::timestamp at time zone 'Asia/Colombo';
  term text:='%'||trim(search)||'%';
begin
  if who is null then raise insufficient_privilege; end if;
  if kind='bills' then
    return coalesce((select jsonb_agg(salon.receipt(i.id) || case when c.id is null then '{}'::jsonb
        else jsonb_build_object('customer',c.name) end order by i.posted_at desc)
      from salon.invoices i left join salon.customers c on c.id=i.customer_id where (admin_view or (cashier_id=who and posted_at>=since_time))
      and (number::text like term or ('#FS-'||number::text) ilike term or c.name ilike term or cashier ilike term or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;
reset role;
commit;
