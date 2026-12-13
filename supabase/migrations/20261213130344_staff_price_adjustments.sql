begin;
set local role flash_access;

-- Installed staff apps still read both fields before showing payment controls.
-- Return the largest safe JS integer for those clients. New invoices have no threshold.
create or replace function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'transfers_enabled',true,
    'limit_cents',9007199254740991,
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

create or replace function salon.price_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=salon.actor(false);
begin
  if who is null then raise insufficient_privilege; end if;
  return '[]'::jsonb;
end $$;

-- Retain historical requests and their links to issued invoices.
-- New checkouts validate current catalog prices and adjustment reasons in salon.quote.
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
  insert into salon.invoices(id,cashier_id,cashier,total_cents)
    select target,who,name,total from salon.employees where id=who;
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

create or replace function salon.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  prior uuid := salon.begin_write(who,request_key,action,payload);
  target uuid := (payload->>'id')::uuid;
  original salon.money_moves%rowtype;
  drawer uuid;
  reason text := nullif(trim(payload->>'reason'),'');
begin
  if prior is not null then return prior; end if;
  case action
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
drop function public.request_price(uuid,jsonb);
drop function salon.request_price(uuid,jsonb);
commit;
