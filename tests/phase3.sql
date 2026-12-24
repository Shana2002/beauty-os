-- Continue the disposable Phase 2 fixture with the first-sale demo balances.
update salon.drawer_sessions set opening_cents=500000,opening_note='Demo count' where closed_at is null;
insert into salon.stock_moves(item_id,kind,units,reason,actor)
select id,'adjustment',-1,'Demo count',(select opened_by from salon.drawer_sessions where closed_at is null)
from salon.catalog_items where code='OIL';

set role anon;
do $$ begin
  begin perform public.checkout_settings(); raise exception 'anonymous'; exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
do $$
declare
  staff text:=current_setting('request.jwt.claims');
  admin text:='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
  catalog jsonb:=public.catalog_snapshot();
  drawer jsonb:=public.drawer_status()->'session'->'id';
  stylist jsonb:=(select p->'id' from jsonb_array_elements(catalog->'providers') p where p->>'name'='No login');
  wash jsonb:=jsonb_build_object('item_id',catalog->'items'->1->'id','provider',stylist,
    'quantity',1,'unit_cents',210000,'list_cents',180000,'reason','Extra styling time');
  oil jsonb:=jsonb_build_object('item_id',catalog->'items'->0->'id','quantity',1,'unit_cents',180000,'list_cents',180000);
  bill jsonb:=jsonb_build_object('version',gen_random_uuid(),'session_id',drawer,'lines',jsonb_build_array(wash,oil));
  payload jsonb:=jsonb_build_object('bill',bill,'tendered_cents',400000);
  k uuid:='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  sale jsonb;
  expense jsonb;
  paid jsonb;
  action_key uuid;
  lines jsonb;
begin
  begin update salon.invoice_lines set unit_cents=0; assert false; exception when insufficient_privilege then null; end;
  begin insert into salon.money_moves default values; assert false; exception when insufficient_privilege then null; end;
  -- Older Android builds still look up these values before displaying the payment form.
  assert (public.checkout_settings()->>'limit_cents')::bigint=9007199254740991;
  assert public.price_queue()='[]';
  begin perform public.issue_invoice(k,payload#-'{bill,lines,0,provider}'); assert false; exception when raise_exception then assert sqlerrm like 'Choose a provider%'; end;
  begin perform public.issue_invoice(k,payload#-'{bill,lines,0,reason}'); assert false; exception when raise_exception then assert sqlerrm like 'Check quantity%'; end;
  begin perform public.issue_invoice(k,jsonb_set(payload,'{bill,lines,1,list_cents}','1')); assert false; exception when raise_exception then assert sqlerrm like 'Catalog%'; end;
  begin perform public.issue_invoice(k,jsonb_set(payload,'{bill,session_id}',to_jsonb(gen_random_uuid()))); assert false; exception when raise_exception then assert sqlerrm like 'Open%'; end;
  begin perform public.issue_invoice(k,payload||'{"tendered_cents":380000}'); assert false; exception when raise_exception then assert sqlerrm like 'Cash is short%'; end;
  begin
    perform public.issue_invoice(k,jsonb_set(payload,'{bill,lines}',jsonb_build_array(oil,oil)));
    assert false;
  exception when invalid_parameter_value then null; end;
  assert public.posting_result(k,'issue_invoice',payload) is null;
  sale:=public.issue_invoice(k,payload);
  assert public.posting_result(k,'issue_invoice',payload)=sale;
  assert public.issue_invoice(k,payload)=sale;
  begin perform public.issue_invoice(k,payload||'{"tendered_cents":500000}'); assert false; exception when invalid_parameter_value then null; end;
  assert sale->>'total_cents'='390000' and sale#>>'{lines,0,reason}'='Extra styling time';
  assert sale->>'change_cents'='10000' and sale->>'cashier'='Anu';
  assert sale#>>'{lines,0,provider_name}'='No login' and sale#>>'{lines,1,provider_name}' is null;
  assert sale->'lines'->0->>'list_cents'='180000' and sale->'lines'->0->>'unit_cents'='210000';
  assert public.catalog_snapshot()->'items'->0->>'units'='11';
  assert public.catalog_snapshot()->'items'->1->>'price_cents'='180000';
  assert public.drawer_status()->'session'->>'expected_cents'='890000';
  assert public.price_queue()='[]';
  assert public.transaction_history('bills','')=jsonb_build_array(sale);
  expense:=jsonb_build_object('category_id',public.checkout_settings()->'categories'->0->'id',
    'amount_cents',250000,'source','drawer','session_id',drawer,'paid_on',public.checkout_settings()->'today','note','Towels');
  k:=gen_random_uuid();
  begin perform public.record_expense(k,expense||'{"evidence":"another/file"}'); assert false; exception when insufficient_privilege then null; end;
  expense:=expense||jsonb_build_object('evidence',auth.uid()::text||'/file');
  paid:=public.record_expense(k,expense);
  assert public.record_expense(k,expense)=paid and public.posting_result(k,'record_expense',expense)=paid;
  assert public.drawer_status()->'session'->>'expected_cents'='640000';
  begin perform public.checkout_action(gen_random_uuid(),'review_expense',paid); assert false; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',admin,true);
  assert public.transaction_history('bills',sale->>'number')->0=sale;
  perform public.checkout_action(gen_random_uuid(),'review_expense',paid);
  assert public.drawer_status()->'session'->>'expected_cents'='640000';
  assert public.transaction_history('expenses','')->0->>'reviewed_by' is not null;
  action_key:=gen_random_uuid();
  perform public.checkout_action(action_key,'reverse_expense',paid||'{"reason":"Wrong source"}');
  perform public.checkout_action(action_key,'reverse_expense',paid||'{"reason":"Wrong source"}');
  assert public.drawer_status()->'session'->>'expected_cents'='890000';
  perform public.record_expense(gen_random_uuid(),(expense-'session_id'-'evidence')||'{"source":"bank"}');
  assert public.drawer_status()->'session'->>'expected_cents'='890000';
  begin perform public.checkout_action(gen_random_uuid(),'set_limit','{"limit_cents":30000}'); assert false;
    exception when invalid_parameter_value then null; end;
  begin perform public.checkout_action(gen_random_uuid(),'approve_price',sale); assert false;
    exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claims',staff,true);
  assert jsonb_array_length(public.transaction_history('expenses',''))=1;
  foreach lines in array array[jsonb_build_array(wash),jsonb_build_array(wash||'{"unit_cents":150000}',wash||'{"unit_cents":59999}'),
    jsonb_build_array(wash||'{"unit_cents":180000}'),jsonb_build_array(oil),
    jsonb_build_array(wash||'{"unit_cents":180000}',oil)] loop
    bill:=bill||jsonb_build_object('version',gen_random_uuid(),'lines',lines);
    sale:=public.issue_invoice(gen_random_uuid(),jsonb_build_object('bill',bill,'tendered_cents',400000));
    assert (sale->>'total_cents')::int=(select sum((l->>'unit_cents')::int) from jsonb_array_elements(lines) l);
  end loop;
end $$;
reset role;
do $$ begin
  assert not exists(select from salon.price_requests);
  assert not exists(select from salon.invoices where approval_id is not null);
  assert to_regprocedure('public.request_price(uuid,jsonb)') is null;
  assert (select count(*) from salon.payments)=6;
  assert not exists(select from pg_tables where schemaname='salon' and not rowsecurity);
  assert not exists(select from pg_proc where pronamespace='public'::regnamespace and prosecdef);
  assert not exists(select from pg_proc where pronamespace='public'::regnamespace
    and has_function_privilege('anon',oid,'execute'));
  assert (select count(*) from salon.money_moves where payment_id is not null)=6;
  assert (select count(*) from salon.money_moves where reverses is not null)=1;
  assert (select sum(amount_cents) from salon.money_moves where account='bank')=-250000;
end $$;
insert into salon.stock_moves(item_id,kind,units,reason,actor)
select id,'adjustment',-8,'Leave one bottle',(select opened_by from salon.drawer_sessions where closed_at is null)
from salon.catalog_items where code='OIL';
