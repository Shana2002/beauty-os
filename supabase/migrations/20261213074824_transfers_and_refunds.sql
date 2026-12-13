begin;
set local role flash_access;

-- Keep reports separate from actual collections. A rejected report remains in history.
create table salon.transfers (
  id uuid primary key default gen_random_uuid(),
  attempt bigint generated always as identity,
  invoice_id uuid not null references salon.invoices,
  actor uuid not null references salon.employees,
  reference text not null check(length(reference) between 1 and 100 and reference ~ '[^[:space:]]'),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  reported_at timestamptz not null check(isfinite(reported_at)),
  created_at timestamptz not null default now(),
  decision text check(decision in ('verified','rejected')),
  decided_by uuid references salon.employees,
  decided_at timestamptz,
  bank_entry text check(length(bank_entry) between 1 and 100 and bank_entry ~ '[^[:space:]]'),
  rejection text check(length(rejection) between 1 and 300 and rejection ~ '[^[:space:]]'),
  check(num_nonnulls(decision,decided_by,decided_at) in (0,3)),
  check((decision is not distinct from 'verified')=(bank_entry is not null)),
  check((decision is not distinct from 'rejected')=(rejection is not null))
);
create unique index one_live_transfer on salon.transfers(invoice_id) where decision is distinct from 'rejected';
create unique index unique_statement_credit on salon.transfers(upper(regexp_replace(bank_entry,'[[:space:]]','','g')))
  where bank_entry is not null;
create index transfer_history on salon.transfers(invoice_id,attempt desc);
create index transfer_actor on salon.transfers(actor);
create index transfer_review on salon.transfers(decided_by);
alter table salon.payments
  add column transfer_id uuid unique references salon.transfers,
  alter column tendered_cents drop not null,
  add check ((transfer_id is null)=(tendered_cents is not null));

create table salon.credits (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references salon.invoices,
  actor uuid not null references salon.employees,
  posted_at timestamptz not null default now(),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  reason text not null check(length(reason) between 1 and 300 and reason ~ '[^[:space:]]')
);
create index credit_invoice on salon.credits(invoice_id);
create index credit_actor on salon.credits(actor);
create table salon.credit_lines (
  credit_id uuid not null references salon.credits,
  line_id uuid not null references salon.invoice_lines,
  quantity int not null check(quantity>0),
  returned int not null check(returned between 0 and quantity),
  primary key(credit_id,line_id)
);
create index credited_line on salon.credit_lines(line_id);
alter table salon.stock_moves add column credit_id uuid references salon.credits;
create index stock_credit on salon.stock_moves(credit_id) where credit_id is not null;
alter table salon.money_moves
  add column credit_id uuid unique references salon.credits,
  drop constraint money_moves_check1,
  drop constraint money_moves_check2,
  add check(num_nonnulls(payment_id,expense_id,reverses,credit_id)=1),
  add check(case when expense_id is not null or credit_id is not null then amount_cents<0 else amount_cents>0 end);
alter table salon.transfers enable row level security;
alter table salon.credits enable row level security;
alter table salon.credit_lines enable row level security;
revoke all on salon.transfers,salon.credits,salon.credit_lines from public,anon,authenticated;

create or replace function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'transfers_enabled',true,
    'limit_cents',(select limit_cents from salon.checkout_policy),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

create or replace function salon.receipt(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'number',i.number,'posted_at',i.posted_at,'cashier',i.cashier,
    'total_cents',i.total_cents,'tendered_cents',p.tendered_cents,'change_cents',p.tendered_cents-i.total_cents,
    'paid_at',p.posted_at,'outstanding_cents',case when p.id is null then i.total_cents else 0 end,
    'status',case when p.id is not null then 'paid' when t.decision='rejected' then 'rejected' else 'pending' end,
    'method',case when p.id is not null and p.transfer_id is null then 'cash' else 'bank' end,
    'transfer',case when t.id is not null then jsonb_build_object(
      'id',t.id,'reference',t.reference,'amount_cents',t.amount_cents,'reported_at',t.reported_at,
      'rejection',t.rejection,'decided_at',t.decided_at,'reviewer',reviewer.name,
      'bank_entry',case when salon.actor(true) is not null then t.bank_entry end) end,
    'credits',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'amount_cents',c.amount_cents,'reason',c.reason,'posted_at',c.posted_at,
      'source',m.account,'paid_at',m.posted_at,
      'lines',(select jsonb_agg(jsonb_build_object('line_id',cl.line_id,'quantity',cl.quantity,'returned',cl.returned))
        from salon.credit_lines cl where cl.credit_id=c.id)) order by c.posted_at,c.id)
      from salon.credits c left join salon.money_moves m on m.credit_id=c.id where c.invoice_id=i.id),'[]'),
    'lines',(select jsonb_agg(to_jsonb(l) order by position) from salon.invoice_lines l where invoice_id=i.id))
  from salon.invoices i left join salon.payments p on p.invoice_id=i.id
  left join lateral (select * from salon.transfers where invoice_id=i.id order by attempt desc limit 1) t on true
  left join salon.employees reviewer on reviewer.id=t.decided_by
  where i.id=target
$$;

-- Caller holds the invoice lock (or has just inserted the invoice).
create function salon.take_payment(target uuid,who uuid,total bigint,drawer uuid,payload jsonb) returns void
language plpgsql set search_path='' as $$
declare
  report jsonb:=payload->'transfer';
  tender bigint:=(payload->>'tendered_cents')::bigint;
  payment uuid;
begin
  if report is not null then
    if tender is not null or (report->>'amount_cents')::bigint is distinct from total
      or coalesce(report->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(report->>'reference','') !~ '[^[:space:]]' then
      raise exception 'Enter the full transfer amount, reference and Colombo time.';
    end if;
    insert into salon.transfers(invoice_id,actor,reference,amount_cents,reported_at)
      values(target,who,trim(report->>'reference'),total,
        (salon.business_day()+(report->>'time')::time) at time zone 'Asia/Colombo');
  else
    if tender is null or tender<total then raise exception 'Cash is short of the total.'; end if;
    insert into salon.payments(invoice_id,amount_cents,tendered_cents) values(target,total,tender) returning id into payment;
    insert into salon.money_moves(actor,account,session_id,amount_cents,payment_id)
      values(who,'drawer',drawer,total,payment);
  end if;
end $$;

create or replace function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb:=payload->'bill';
  customer uuid:=(bill->>'customer_id')::uuid;
  visit_id uuid:=(bill->>'appointment_id')::uuid;
  v salon.appointments%rowtype;
  target uuid:=(bill->>'version')::uuid;
  preview jsonb;
  total bigint;
  threshold bigint;
  approval salon.price_requests%rowtype;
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
      raise exception 'This visit has already been billed. Check payment status first.';
    end if;
  elsif customer is not null and not exists(select from salon.customers where id=customer) then
    raise exception 'Select an existing customer.';
  end if;
  preview:=salon.quote(bill);
  total:=(preview->>'total_cents')::bigint;
  select limit_cents into threshold from salon.checkout_policy for share;
  select * into approval from salon.price_requests where id=target for update;
  if found and (approval.actor<>who or approval.cancelled or approval.bill<>bill or approval.preview<>preview) then
    raise exception 'Bill changed. Request fresh approval.';
  end if;
  if (preview->>'adjustment')::numeric>threshold and approval.approved_by is null then
    raise exception 'Admin approval required for this version.';
  end if;
  insert into salon.invoices(id,cashier_id,cashier,approval_id,total_cents)
    select target,who,name,case when approval.approved_by is not null then target end,total
    from salon.employees where id=who;
  insert into salon.invoice_lines(invoice_id,position,item_id,name,quantity,list_cents,unit_cents,reason,provider,provider_name)
    select target,n,(l->>'item_id')::uuid,l->>'name',(l->>'quantity')::int,
      (l->>'list_cents')::bigint,(l->>'unit_cents')::bigint,l->>'reason',(l->>'provider')::uuid,l->>'provider_name'
    from jsonb_array_elements(preview->'lines') with ordinality x(l,n);
  insert into salon.stock_moves(item_id,kind,units,actor,line_id)
    select item_id,'sale',-quantity,who,id from salon.invoice_lines where invoice_id=target and provider is null;
  update salon.catalog_items set revision=revision+1 where id in
    (select item_id from salon.invoice_lines where invoice_id=target and provider is null);
  if visit_id is not null then
    select jsonb_agg(jsonb_build_array(item_id,provider) order by position) into services
      from salon.invoice_lines where invoice_id=target and provider is not null;
    if services is distinct from (select jsonb_agg(jsonb_build_array(item_id,employee_id) order by lower(during))
        from salon.appointment_slots where appointment_id=visit_id and active) then
      raise exception 'Keep all booked services and their assigned performers.';
    end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  if customer is not null then
    update salon.invoices set customer_id=customer,appointment_id=visit_id where id=target;
  end if;
  perform salon.take_payment(target,who,total,(bill->>'session_id')::uuid,payload);
  perform salon.finish_write(who,request_key,'issue_invoice',payload,target);
  return salon.receipt(target);
end $$;
drop function salon.post_cash(uuid,jsonb);

create or replace function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,
    'mobile_hint','0'||substr(c.mobile,4,2)||' ••• '||right(c.mobile,4),'total_cents',i.total_cents,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',case when p.id is not null then i.number end,
    'outstanding',case when i.id is not null and p.id is null then
      case when exists(select from salon.transfers t where t.invoice_id=i.id and t.decision is null)
        then 'pending' else 'rejected' end end,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  left join salon.payments p on p.invoice_id=i.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;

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
        exists(select from salon.transfers where invoice_id=i.id and (reference ilike term or bank_entry ilike term and admin_view)) or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;

create or replace function salon.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior uuid := salon.begin_write(salon.actor(false),request_key,operation,payload);
begin
  if prior is null then return null; end if;
  case operation
    when 'issue_invoice','replace_payment' then return salon.receipt(prior);
    when 'record_expense' then return salon.expense_entry(prior);
    else raise invalid_parameter_value;
  end case;
end $$;

create function salon.verify_transfer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(true);
  prior uuid:=salon.begin_write(who,request_key,'verify_transfer',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  report salon.transfers%rowtype;
  sale salon.invoices%rowtype;
  payment uuid;
begin
  if prior is not null then return prior; end if;
  select * into sale from salon.invoices where id=target for update;
  select * into report from salon.transfers where id=(payload->>'transfer_id')::uuid and invoice_id=target and decision is null;
  if not found or exists(select from salon.payments where invoice_id=target) then
    raise exception 'Transfer no longer pending. Refresh this bill.';
  end if;
  if payload->>'action'='verify' then
    if (payload->>'amount_cents')::bigint is distinct from sale.total_cents or report.amount_cents<>sale.total_cents
      or coalesce(payload->>'bank_entry','') !~ '[^[:space:]]' then
      raise exception 'Match the full amount and enter the bank statement transaction ID.';
    end if;
    begin
      update salon.transfers set decision='verified',bank_entry=trim(payload->>'bank_entry'),
        decided_by=who,decided_at=now() where id=report.id;
    exception when unique_violation then
      raise exception 'This bank entry has already been matched.';
    end;
    insert into salon.payments(invoice_id,transfer_id,amount_cents)
      values(target,report.id,sale.total_cents) returning id into payment;
    insert into salon.money_moves(actor,account,amount_cents,payment_id)
      values(who,'bank',sale.total_cents,payment);
  elsif payload->>'action'='reject' and coalesce(payload->>'reason','') ~ '[^[:space:]]' then
    update salon.transfers set decision='rejected',rejection=trim(payload->>'reason'),
      decided_by=who,decided_at=now() where id=report.id;
  else raise exception 'Choose a decision and provide a reason for rejection.'; end if;
  if sale.appointment_id is not null then update public.calendar_revision set revision=revision+1; end if;
  return salon.finish_write(who,request_key,'verify_transfer',payload,report.id);
end $$;

create function salon.replace_payment(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'replace_payment',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  drawer uuid:=(payload->>'session_id')::uuid;
  sale salon.invoices%rowtype;
  report salon.transfers%rowtype;
begin
  if prior is not null then return salon.receipt(prior); end if;
  select * into sale from salon.invoices where id=target for update;
  if not found or (salon.actor(true) is null and (sale.cashier_id<>who
      or (sale.posted_at at time zone 'Asia/Colombo')::date<>salon.business_day())) then
    raise insufficient_privilege;
  end if;
  select * into report from salon.transfers where invoice_id=target order by attempt desc limit 1;
  if not found or report.id is distinct from (payload->>'transfer_id')::uuid
    or report.decision is distinct from 'rejected' or exists(select from salon.payments where invoice_id=target) then
    raise exception 'Only a rejected, unpaid transfer can be replaced. Refresh this bill.';
  end if;
  perform salon.lock_drawer(drawer);
  perform salon.take_payment(target,who,sale.total_cents,drawer,payload);
  if sale.appointment_id is not null then update public.calendar_revision set revision=revision+1; end if;
  perform salon.finish_write(who,request_key,'replace_payment',payload,target);
  return salon.receipt(target);
end $$;

-- Credit selected units at the frozen prices. Payout may be recorded now or later.
create function salon.refund_sale(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(true);
  prior uuid:=salon.begin_write(who,request_key,'refund_sale',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  credit uuid:=(payload->>'credit_id')::uuid;
  source text:=payload->>'source';
  drawer uuid:=(payload->>'session_id')::uuid;
  reason_in text:=trim(payload->>'reason');
  total bigint;
  selected jsonb:=payload->'lines';
begin
  if prior is not null then return prior; end if;
  perform from salon.invoices where id=target for update;
  if not found or not exists(select from salon.payments where invoice_id=target) then
    raise exception 'Select a paid bill to credit.';
  end if;
  if source='drawer' then perform salon.lock_drawer(drawer);
  elsif source is not null and source<>'bank' then raise invalid_parameter_value; end if;
  if credit is null then
    if coalesce(reason_in,'') !~ '[^[:space:]]' or jsonb_typeof(selected) is distinct from 'array'
      or jsonb_array_length(selected) not between 1 and 200 then raise exception 'Select lines and enter a credit reason.'; end if;
    if (payload->>'credit_count')::int is distinct from (select count(*) from salon.credits where invoice_id=target) then
      raise exception 'Credits changed. Refresh this bill.';
    end if;
    select sum(l.unit_cents*x.quantity) into total
      from jsonb_to_recordset(selected) x(line_id uuid,quantity int,returned int)
      join salon.invoice_lines l on l.id=x.line_id and l.invoice_id=target
      where x.quantity>0 and x.returned between 0 and x.quantity and (x.returned=0 or l.provider is null)
        and x.quantity<=l.quantity-coalesce((select sum(quantity) from salon.credit_lines where line_id=l.id),0)
      having count(distinct x.line_id)=jsonb_array_length(selected);
    if total is null or total<=0 or total is distinct from (payload->>'amount_cents')::bigint then
      raise exception 'Check the credit amount, remaining units and sellable returns.';
    end if;
    insert into salon.credits(invoice_id,actor,reason,amount_cents) values(target,who,reason_in,total) returning id into credit;
    insert into salon.credit_lines(credit_id,line_id,quantity,returned)
      select credit,x.* from jsonb_to_recordset(selected) x(line_id uuid,quantity int,returned int);
    -- Use the same item lock order as checkout. Zero returns never change stock.
    perform from salon.catalog_items where id in (
      select l.item_id from salon.credit_lines c join salon.invoice_lines l on l.id=c.line_id
      where c.credit_id=credit and c.returned>0) order by id for update;
    insert into salon.stock_moves(item_id,kind,units,reason,actor,credit_id)
      select l.item_id,'adjustment',c.returned,reason_in,who,credit
      from salon.credit_lines c join salon.invoice_lines l on l.id=c.line_id
      where c.credit_id=credit and c.returned>0;
    update salon.catalog_items set revision=revision+1 where id in
      (select item_id from salon.stock_moves where credit_id=credit);
  else
    select amount_cents into total from salon.credits where id=credit and invoice_id=target;
    if not found or source is null or selected is not null or exists(select from salon.money_moves where credit_id=credit) then
      raise exception 'Select an unpaid credit and a payout method.';
    end if;
  end if;
  if source is not null then
    insert into salon.money_moves(actor,account,session_id,amount_cents,credit_id)
      values(who,source,case when source='drawer' then drawer end,-total,credit);
  end if;
  return salon.finish_write(who,request_key,'refund_sale',payload,credit);
end $$;
reset role;

create function public.verify_transfer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.verify_transfer($1,$2)
$$;
revoke all on function public.verify_transfer(uuid,jsonb), salon.verify_transfer(uuid,jsonb) from public,anon;
grant execute on function public.verify_transfer(uuid,jsonb), salon.verify_transfer(uuid,jsonb) to authenticated;

create function public.replace_payment(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.replace_payment($1,$2)
$$;
revoke all on function public.replace_payment(uuid,jsonb), salon.replace_payment(uuid,jsonb) from public,anon;
grant execute on function public.replace_payment(uuid,jsonb), salon.replace_payment(uuid,jsonb) to authenticated;

create function public.refund_sale(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.refund_sale($1,$2)
$$;
revoke all on function public.refund_sale(uuid,jsonb), salon.refund_sale(uuid,jsonb) from public,anon;
grant execute on function public.refund_sale(uuid,jsonb), salon.refund_sale(uuid,jsonb) to authenticated;
commit;
