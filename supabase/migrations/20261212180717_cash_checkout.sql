begin;
-- Only this helper needs access to the managed storage schema.
create function salon.valid_evidence(path text) returns boolean
language sql stable security definer set search_path='' as $$
  select split_part(path,'/',1)=auth.uid()::text and exists(
    select from storage.objects where bucket_id='receipts' and name=path)
$$;
revoke all on function salon.valid_evidence(text) from public,anon,authenticated;
grant execute on function salon.valid_evidence(text) to flash_access;

set local role flash_access;
create table salon.checkout_policy (
  singleton boolean primary key default true check(singleton),
  limit_cents salon.lkr_cents not null default 0 check(limit_cents>=0)
);
insert into salon.checkout_policy default values;

create table salon.price_requests (
  id uuid primary key,
  actor uuid not null references salon.employees,
  bill jsonb not null,
  preview jsonb not null,
  posted_at timestamptz not null default now(),
  approved_by uuid references salon.employees,
  cancelled boolean not null default false
);
create index price_requests_actor on salon.price_requests(actor);
create index price_requests_approver on salon.price_requests(approved_by);

create table salon.invoices (
  id uuid primary key,
  number bigint generated always as identity unique,
  posted_at timestamptz not null default now(),
  cashier_id uuid not null references salon.employees,
  cashier text not null,
  approval_id uuid unique references salon.price_requests,
  total_cents salon.lkr_cents not null check(total_cents>0)
);
create index invoice_history on salon.invoices(posted_at desc);
create index cashier_history on salon.invoices(cashier_id,posted_at desc);
create table salon.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references salon.invoices,
  position int not null,
  item_id uuid not null references salon.catalog_items,
  name text not null,
  quantity int not null check(quantity>0),
  list_cents salon.lkr_cents not null check(list_cents>=0),
  unit_cents salon.lkr_cents not null check(unit_cents>=0),
  reason text check(length(trim(reason)) between 1 and 300),
  provider uuid references salon.employees,
  provider_name text,
  unique(invoice_id,position),
  check(list_cents=unit_cents or reason is not null)
);
create index line_item on salon.invoice_lines(item_id);
create index line_provider on salon.invoice_lines(provider);
alter table salon.stock_moves
  add column line_id uuid unique references salon.invoice_lines,
  drop constraint stock_moves_kind_check,
  drop constraint stock_moves_check,
  add check (case when kind='sale' then line_id is not null and units<0
    else line_id is null and ((kind='opening' and units>=0) or (kind='receipt' and units>0)
      or (kind='adjustment' and units<>0 and reason is not null)) end);

create table salon.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid unique not null references salon.invoices,
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  tendered_cents salon.lkr_cents not null check(tendered_cents>=amount_cents),
  posted_at timestamptz not null default now()
);
create table salon.expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 70),
  active boolean not null default true
);
create unique index category_name on salon.expense_categories(lower(name));
insert into salon.expense_categories(name) values ('Supplies'),('Utilities'),('Other');
create table salon.expenses (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references salon.employees,
  category_id uuid not null references salon.expense_categories,
  paid_on date not null,
  source text not null references salon.accounts check(source in ('drawer','bank')),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  note text check(length(note)<=300),
  evidence text,
  posted_at timestamptz not null default now(),
  reviewed_by uuid references salon.employees,
  reversal_reason text check(length(trim(reversal_reason)) between 1 and 300)
);
create index expense_actor on salon.expenses(actor,posted_at desc);
create index expense_history on salon.expenses(posted_at desc);
create index expense_category on salon.expenses(category_id);
create index expense_source on salon.expenses(source);
create index expense_reviewer on salon.expenses(reviewed_by);
create table salon.money_moves (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references salon.employees,
  account text not null references salon.accounts,
  session_id uuid references salon.drawer_sessions,
  posted_at timestamptz not null default now(),
  amount_cents salon.lkr_cents not null,
  payment_id uuid unique references salon.payments,
  expense_id uuid unique references salon.expenses,
  reverses uuid unique references salon.money_moves,
  check((account='drawer')=(session_id is not null)),
  check(num_nonnulls(payment_id,expense_id,reverses)=1),
  check(case when expense_id is not null then amount_cents<0 else amount_cents>0 end)
);
create index money_session on salon.money_moves(session_id);
create index money_actor on salon.money_moves(actor);
create index money_account on salon.money_moves(account,posted_at desc);

alter table salon.checkout_policy enable row level security;
alter table salon.price_requests enable row level security;
alter table salon.invoices enable row level security;
alter table salon.invoice_lines enable row level security;
alter table salon.payments enable row level security;
alter table salon.expense_categories enable row level security;
alter table salon.expenses enable row level security;
alter table salon.money_moves enable row level security;
revoke all on all tables in schema salon from public, anon, authenticated;

create function salon.business_day() returns date language sql stable set search_path='' as $$
  select (now() at time zone 'Asia/Colombo')::date
$$;
create function salon.lock_drawer(target uuid) returns void language plpgsql set search_path='' as $$
begin
  perform from salon.drawer_sessions where id=target and closed_at is null
    and business_date=salon.business_day() for update;
  if not found then raise exception 'Open today’s drawer and refresh before posting.'; end if;
end $$;
create or replace function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),'previous_close_cents',
    (select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'session',(select jsonb_build_object('id',d.id,'business_date',d.business_date,
      'opened_by',e.name,'opened_at',d.opened_at,'opening_cents',d.opening_cents,
      'expected_cents',d.opening_cents+coalesce((select sum(amount_cents) from salon.money_moves where session_id=d.id),0))
      from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by where d.closed_at is null));
end $$;
create function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'limit_cents',(select limit_cents from salon.checkout_policy),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

-- Resolve names, performers and prices on the server for both approval and issue.
-- Take the drawer lock first and inventory locks in ID order, then read balances.
create function salon.quote(bill jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  l jsonb;
  item salon.catalog_items%rowtype;
  provider_id uuid;
  performer text;
  units_in int;
  price bigint;
  reason_in text;
  total salon.lkr_cents := 0;
  adjustment numeric := 0;
  result jsonb := '[]';
  products uuid[] := '{}';
begin
  if (bill->>'version')::uuid is null or jsonb_typeof(bill->'lines') is distinct from 'array'
    or jsonb_array_length(bill->'lines') not between 1 and 200 then raise invalid_parameter_value; end if;
  perform salon.lock_drawer((bill->>'session_id')::uuid);
  perform from salon.catalog_items where id in (
    select (x->>'item_id')::uuid from jsonb_array_elements(bill->'lines') x
  ) order by id for update;
  for l in select value from jsonb_array_elements(bill->'lines') loop
    select * into item from salon.catalog_items where id=(l->>'item_id')::uuid and active;
    if not found or item.price_cents is distinct from (l->>'list_cents')::bigint then
      raise exception 'Catalog changed. Refresh and check this bill.';
    end if;
    units_in := (l->>'quantity')::int;
    price := (l->>'unit_cents')::bigint;
    reason_in := nullif(btrim(l->>'reason',E' \t\n\r'),'');
    if units_in is null or units_in<=0 or price is null or price not between 0 and 99999999999
      or (item.price_cents<>price and reason_in is null) or length(reason_in)>300 then
      raise exception 'Check quantity, unit price and adjustment reason.';
    end if;
    performer := null;
    provider_id := (l->>'provider')::uuid;
    if item.kind='service' then
      select name into performer from salon.employees where id=provider_id and active for share;
      if not found or units_in<>1 then raise exception 'Choose a provider for each service.'; end if;
    else
      if provider_id is not null or item.id=any(products) then raise invalid_parameter_value; end if;
      products := array_append(products,item.id);
      if coalesce((select sum(units) from salon.stock_moves where item_id=item.id),0)<units_in then
        raise exception 'Insufficient stock. Check availability before retrying.';
      end if;
    end if;
    total := total+price*units_in;
    adjustment := adjustment+abs(price-item.price_cents)::numeric*units_in;
    result := result || jsonb_build_object('item_id',item.id,'name',item.name,'quantity',units_in,
      'list_cents',item.price_cents,'unit_cents',price,'reason',reason_in,
      'provider',provider_id,'provider_name',performer);
  end loop;
  if total<=0 then raise exception 'Cash total must be positive.'; end if;
  return jsonb_build_object('lines',result,'total_cents',total,'adjustment',adjustment);
end $$;

create function salon.request_price(request_key uuid,bill jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'price.requested',bill);
  target uuid := (bill->>'version')::uuid;
  preview jsonb;
begin
  if prior is not null then return prior; end if;
  preview := salon.quote(bill);
  if exists(select from salon.invoices where id=target) then raise invalid_parameter_value; end if;
  insert into salon.price_requests(id,actor,bill,preview) values(target,who,bill,preview);
  return salon.finish_write(who,request_key,'price.requested',bill,target);
end $$;

create function salon.price_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=salon.actor(false);
begin
  if who is null then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(r.preview || jsonb_build_object('id',r.id,'posted_at',r.posted_at,
      'cashier',e.name,'approved',r.approved_by is not null) order by r.posted_at)
    from salon.price_requests r join salon.employees e on e.id=r.actor
    where (r.actor=who or salon.actor(true) is not null) and not r.cancelled
    and r.posted_at >= (salon.business_day()::timestamp at time zone 'Asia/Colombo')
    and not exists(select from salon.invoices i where i.id=r.id)),'[]');
end $$;

create function salon.receipt(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'number',i.number,'posted_at',i.posted_at,'cashier',i.cashier,
    'total_cents',i.total_cents,'tendered_cents',p.tendered_cents,'change_cents',p.tendered_cents-i.total_cents,
    'lines',(select jsonb_agg(to_jsonb(l) order by position) from salon.invoice_lines l where invoice_id=i.id))
  from salon.invoices i join salon.payments p on p.invoice_id=i.id where i.id=target
$$;
create function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb := payload->'bill';
  target uuid := (bill->>'version')::uuid;
  drawer uuid := (bill->>'session_id')::uuid;
  tender bigint := (payload->>'tendered_cents')::bigint;
  preview jsonb;
  total bigint;
  approval salon.price_requests%rowtype;
  payment uuid;
  threshold bigint;
begin
  if prior is not null then return salon.receipt(prior); end if;
  preview:=salon.quote(bill);
  total:=(preview->>'total_cents')::bigint;
  if tender is null or tender<total then raise exception 'Cash is short of the total.'; end if;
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
  insert into salon.payments(invoice_id,amount_cents,tendered_cents) values(target,total,tender) returning id into payment;
  insert into salon.money_moves(actor,account,session_id,amount_cents,payment_id)
    values(who,'drawer',drawer,total,payment);
  perform salon.finish_write(who,request_key,'issue_invoice',payload,target);
  return salon.receipt(target);
end $$;

create function salon.expense_entry(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select to_jsonb(x)||jsonb_build_object('actor',e.name,'reviewed_by',r.name,'category',c.name)
  from salon.expenses x join salon.expense_categories c on c.id=x.category_id
  join salon.employees e on e.id=x.actor left join salon.employees r on r.id=x.reviewed_by
  where x.id=target
$$;
create function salon.record_expense(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'record_expense',payload);
  account_in text := payload->>'source';
  drawer uuid := (payload->>'session_id')::uuid;
  category uuid := (payload->>'category_id')::uuid;
  evidence_in text := payload->>'evidence';
  paid date := (payload->>'paid_on')::date;
  amount bigint := (payload->>'amount_cents')::bigint;
  target uuid;
begin
  if prior is not null then return salon.expense_entry(prior); end if;
  if account_in='drawer' then perform salon.lock_drawer(drawer);
  elsif account_in is distinct from 'bank' or drawer is not null then raise invalid_parameter_value; end if;
  perform from salon.expense_categories where id=category and active for share;
  if not found or amount is null or amount<=0 or paid is null or not isfinite(paid) or paid>salon.business_day() then
    raise exception 'Check the expense date, amount and category.';
  end if;
  if evidence_in is not null and salon.valid_evidence(evidence_in) is not true then raise insufficient_privilege; end if;
  insert into salon.expenses(actor,category_id,paid_on,source,amount_cents,note,evidence)
    values(who,category,paid,account_in,amount,nullif(trim(payload->>'note'),''),evidence_in) returning id into target;
  insert into salon.money_moves(actor,account,session_id,amount_cents,expense_id)
    values(who,account_in,drawer,-amount,target);
  perform salon.finish_write(who,request_key,'record_expense',payload,target);
  return salon.expense_entry(target);
end $$;

-- Serialize with the original transaction, including when a response was lost in flight.
create function salon.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior uuid := salon.begin_write(salon.actor(false),request_key,operation,payload);
begin
  if prior is null then return null; end if;
  case operation
    when 'issue_invoice' then return salon.receipt(prior);
    when 'record_expense' then return salon.expense_entry(prior);
    else raise invalid_parameter_value;
  end case;
end $$;

create function salon.transaction_history(kind text,search text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  admin_view boolean:=salon.actor(true) is not null;
  since_time timestamptz:=salon.business_day()::timestamp at time zone 'Asia/Colombo';
  term text:='%'||trim(search)||'%';
begin
  if who is null then raise insufficient_privilege; end if;
  if kind='bills' then
    return coalesce((select jsonb_agg(salon.receipt(id) order by posted_at desc)
      from salon.invoices i where (admin_view or (cashier_id=who and posted_at>=since_time))
      and (number::text like term or cashier ilike term or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;

create function salon.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := case when action='cancel_price' then salon.actor(false) else salon.require_admin() end;
  prior uuid := salon.begin_write(who,request_key,action,payload);
  target uuid := (payload->>'id')::uuid;
  original salon.money_moves%rowtype;
  drawer uuid;
  reason text := nullif(trim(payload->>'reason'),'');
begin
  if prior is not null then return prior; end if;
  case action
    when 'set_limit' then
      update salon.checkout_policy set limit_cents=(payload->>'limit_cents')::bigint;
      target:=request_key;
    when 'approve_price','cancel_price' then
      update salon.price_requests r set cancelled=action='cancel_price',
        approved_by=case when action='approve_price' then who else approved_by end
      where id=target and not cancelled and
        ((action='approve_price' and approved_by is null) or (action='cancel_price' and actor=who))
        and not exists(select from salon.invoices where id=r.id);
      if not found then raise exception 'This request is no longer available.'; end if;
    when 'add_category' then
      insert into salon.expense_categories(name) values(trim(payload->>'name')) returning id into target;
    when 'toggle_category' then
      update salon.expense_categories set active=(payload->>'active')::boolean where id=target;
      if not found then raise invalid_parameter_value; end if;
    when 'review_expense' then
      update salon.expenses set reviewed_by=who where id=target and reviewed_by is null and reversal_reason is null;
      if not found then raise invalid_parameter_value; end if;
    when 'reverse_expense' then
      if reason is null then raise invalid_parameter_value; end if;
      select * into original from salon.money_moves where expense_id=target;
      if not found then raise invalid_parameter_value; end if;
      if original.account='drawer' then
        select id into drawer from salon.drawer_sessions where closed_at is null;
        perform salon.lock_drawer(drawer);
      end if;
      update salon.expenses set reversal_reason=reason where id=target and reversal_reason is null;
      if not found then raise exception 'Expense already reversed.'; end if;
      insert into salon.money_moves(actor,account,session_id,amount_cents,reverses)
        values(who,original.account,drawer,-original.amount_cents,original.id);
    else raise invalid_parameter_value;
  end case;
  return salon.finish_write(who,request_key,action,payload,target);
end $$;
reset role;

create function public.checkout_settings() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.checkout_settings()
$$;
revoke all on function public.checkout_settings(), salon.checkout_settings() from public, anon;
grant execute on function public.checkout_settings(), salon.checkout_settings() to authenticated;

create function public.price_queue() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.price_queue()
$$;
revoke all on function public.price_queue(), salon.price_queue() from public, anon;
grant execute on function public.price_queue(), salon.price_queue() to authenticated;

create function public.request_price(request_key uuid,bill jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.request_price($1,$2)
$$;
revoke all on function public.request_price(uuid,jsonb), salon.request_price(uuid,jsonb) from public, anon;
grant execute on function public.request_price(uuid,jsonb), salon.request_price(uuid,jsonb) to authenticated;

create function public.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.issue_invoice($1,$2)
$$;
revoke all on function public.issue_invoice(uuid,jsonb), salon.issue_invoice(uuid,jsonb) from public, anon;
grant execute on function public.issue_invoice(uuid,jsonb), salon.issue_invoice(uuid,jsonb) to authenticated;

create function public.record_expense(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.record_expense($1,$2)
$$;
revoke all on function public.record_expense(uuid,jsonb), salon.record_expense(uuid,jsonb) from public, anon;
grant execute on function public.record_expense(uuid,jsonb), salon.record_expense(uuid,jsonb) to authenticated;

create function public.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.posting_result($1,$2,$3)
$$;
revoke all on function public.posting_result(uuid,text,jsonb), salon.posting_result(uuid,text,jsonb) from public, anon;
grant execute on function public.posting_result(uuid,text,jsonb), salon.posting_result(uuid,text,jsonb) to authenticated;

create function public.transaction_history(kind text,search text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.transaction_history($1,$2)
$$;
revoke all on function public.transaction_history(text,text), salon.transaction_history(text,text) from public, anon;
grant execute on function public.transaction_history(text,text), salon.transaction_history(text,text) to authenticated;

create function public.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.checkout_action($1,$2,$3)
$$;
revoke all on function public.checkout_action(uuid,text,jsonb), salon.checkout_action(uuid,text,jsonb) from public, anon;
grant execute on function public.checkout_action(uuid,text,jsonb), salon.checkout_action(uuid,text,jsonb) to authenticated;

commit;
