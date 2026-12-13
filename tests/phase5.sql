-- Continue the disposable fixture with the last bottle and the concurrent booking winner.
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
do $$
declare
  staff text:=current_setting('request.jwt.claims');
  admin text:='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
  day text:=public.checkout_settings()->>'today';
  drawer jsonb:=public.drawer_status()->'session';
  expected bigint:=(drawer->>'expected_cents')::bigint;
  visit jsonb;
  draft uuid;
  service jsonb;
  oil jsonb:=jsonb_build_object('item_id',public.catalog_snapshot()->'items'->0->'id','list_cents',180000,'unit_cents',180000,'quantity',1);
  bill jsonb;
  payload jsonb;
  k uuid:=gen_random_uuid();
  sale jsonb;
  decision jsonb;
  credit jsonb;
  credit_id uuid;
  replacement jsonb;
  paid jsonb;
  v_status text;
begin
  assert public.checkout_settings()->>'transfers_enabled'='true';
  begin perform from salon.transfers;assert false;exception when insufficient_privilege then null;end;
  begin perform public.verify_transfer(k,'{}');assert false;exception when insufficient_privilege then null;end;
  begin perform public.refund_sale(k,'{}');assert false;exception when insufficient_privilege then null;end;
  select value into strict visit from jsonb_array_elements(public.day_schedule(day)->'visits') where value->>'status'='booked';
  foreach v_status in array array['checked_in','in_service','completed','create_bill'] loop
    draft:=public.visit_action(gen_random_uuid(),visit||jsonb_build_object('action',v_status));
    select value into strict visit from jsonb_array_elements(public.day_schedule(day)->'visits') where value->'id'=visit->'id';
  end loop;
  service:=jsonb_build_object('item_id',visit#>'{lines,0,item_id}','provider',public.my_access()->'id',
    'quantity',1,'unit_cents',210000,'list_cents',180000,'reason','Extra time');
  bill:=jsonb_build_object('version',gen_random_uuid(),'session_id',drawer->'id','lines',jsonb_build_array(service,oil),
    'appointment_id',visit->'id','customer_id',visit->'customer_id','bill_id',draft);
  payload:=jsonb_build_object('bill',bill,'transfer','{"reference":"FT 580241","time":"10:45","amount_cents":390000}'::jsonb);
  begin perform public.issue_invoice(k,jsonb_set(payload,'{transfer,amount_cents}','1'));assert false;
    exception when raise_exception then assert sqlerrm like 'Enter the full%';end;
  sale:=public.issue_invoice(k,payload);
  assert sale=public.issue_invoice(k,payload) and sale=public.posting_result(k,'issue_invoice',payload);
  assert sale#>>'{lines,0,reason}'='Extra time' and sale#>>'{lines,0,unit_cents}'='210000';
  assert sale->>'status'='pending' and sale->>'outstanding_cents'='390000' and sale->>'paid_at' is null;
  assert public.catalog_snapshot()->'items'->0->>'units'='0';
  assert public.drawer_status()->'session'->'expected_cents'=drawer->'expected_cents';
  assert exists(select from jsonb_array_elements(public.day_schedule(day)->'visits') where value->'id'=visit->'id'
    and value->>'outstanding'='pending' and value->>'receipt' is null);
  begin perform public.issue_invoice(gen_random_uuid(),payload);assert false;
    exception when raise_exception then assert sqlerrm like 'This visit has already%';end;
  decision:=jsonb_build_object('action','verify','transfer_id',sale#>'{transfer,id}','invoice_id',sale->'id',
    'amount_cents',390000,'bank_entry','TX 100');
  begin perform public.replace_payment(gen_random_uuid(),decision);assert false;
    exception when raise_exception then assert sqlerrm like 'Only a rejected%';end;
  perform set_config('request.jwt.claims',admin,true);
  begin perform public.verify_transfer(gen_random_uuid(),decision||'{"amount_cents":12}');assert false;
    exception when raise_exception then assert sqlerrm like 'Match the full%';end;
  k:=gen_random_uuid();
  assert public.verify_transfer(k,decision)=public.verify_transfer(k,decision);
  begin perform public.verify_transfer(gen_random_uuid(),decision);assert false;
    exception when raise_exception then assert sqlerrm like 'Transfer no longer%';end;
  paid:=public.transaction_history('bills','FT 580241')->0;
  assert paid->>'status'='paid' and paid->>'method'='bank' and paid->>'outstanding_cents'='0';
  assert paid#>>'{transfer,reviewer}'='Studio owner' and paid#>>'{transfer,bank_entry}'='TX 100';
  assert exists(select from jsonb_array_elements(public.day_schedule(day)->'visits') where value->'id'=visit->'id'
    and value->'receipt'=sale->'number');
  assert public.catalog_snapshot()->'items'->0->>'units'='0';
  credit:=jsonb_build_object('invoice_id',sale->'id','reason','Returned oil','credit_count',0,'amount_cents',180000,
    'lines',jsonb_build_array(jsonb_build_object('line_id',sale#>'{lines,1,id}','quantity',1,'returned',1)));
  credit_id:=public.refund_sale(gen_random_uuid(),credit);
  assert public.catalog_snapshot()->'items'->0->>'units'='1';
  assert public.transaction_history('bills','FT 580241')#>>'{0,credits,0,source}' is null;
  begin perform public.refund_sale(gen_random_uuid(),credit||'{"credit_count":1}');assert false;
    exception when raise_exception then assert sqlerrm like 'Check the credit%';end;
  credit:=jsonb_build_object('invoice_id',sale->'id','credit_id',credit_id,'source','bank');
  perform public.refund_sale(gen_random_uuid(),credit);
  begin perform public.refund_sale(gen_random_uuid(),credit);assert false;
    exception when raise_exception then assert sqlerrm like 'Select an unpaid%';end;

  -- Page 84 has two service lines worth LKR 1,400 and 600.
  perform set_config('request.jwt.claims',staff,true);
  bill:=jsonb_build_object('version',gen_random_uuid(),'session_id',drawer->'id',
    'lines',jsonb_build_array(service||'{"unit_cents":140000}',service||'{"unit_cents":60000}'));
  payload:=jsonb_build_object('bill',bill,'transfer','{"reference":"FT 222","time":"11:45","amount_cents":200000}'::jsonb);
  sale:=public.issue_invoice(gen_random_uuid(),payload);
  assert public.drawer_status()->'session'->'expected_cents'=drawer->'expected_cents';
  decision:=decision||jsonb_build_object('transfer_id',sale#>'{transfer,id}','invoice_id',sale->'id',
    'amount_cents',200000,'bank_entry','tx100');
  perform set_config('request.jwt.claims',admin,true);
  begin perform public.verify_transfer(gen_random_uuid(),decision);assert false;
    exception when raise_exception then assert sqlerrm like 'This bank entry%';end;
  perform public.verify_transfer(gen_random_uuid(),decision||'{"action":"reject","reason":"No credit"}');
  perform set_config('request.jwt.claims',staff,true);
  replacement:=jsonb_build_object('transfer_id',sale#>'{transfer,id}','invoice_id',sale->'id',
    'session_id',drawer->'id','tendered_cents',210000);
  k:=gen_random_uuid();
  paid:=public.replace_payment(k,replacement);
  assert paid->'number'=sale->'number' and paid->>'change_cents'='10000' and paid->>'method'='cash';
  assert paid=public.posting_result(k,'replace_payment',replacement);
  assert (public.drawer_status()->'session'->>'expected_cents')::bigint=expected+200000;
  begin perform public.replace_payment(gen_random_uuid(),replacement);assert false;
    exception when raise_exception then assert sqlerrm like 'Only a rejected%';end;

  perform set_config('request.jwt.claims',admin,true);
  credit:=jsonb_build_object('invoice_id',sale->'id','reason','Duplicate bill','credit_count',0,'amount_cents',200000,
    'source','drawer','session_id',drawer->'id',
    'lines',jsonb_build_array(jsonb_build_object('line_id',sale#>'{lines,0,id}','quantity',1,'returned',0),
      jsonb_build_object('line_id',sale#>'{lines,1,id}','quantity',1,'returned',0)));
  begin perform public.refund_sale(gen_random_uuid(),jsonb_set(credit,'{lines,0,returned}','1'));assert false;
    exception when raise_exception then assert sqlerrm like 'Check the credit%';end;
  k:=gen_random_uuid();
  assert public.refund_sale(k,credit)=public.refund_sale(k,credit);
  assert public.drawer_status()->'session'->'expected_cents'=drawer->'expected_cents';
  assert public.catalog_snapshot()->'items'->0->>'units'='1';
  -- Leave one report pending for two simultaneous reviewers.
  perform public.issue_invoice(gen_random_uuid(),jsonb_set(jsonb_set(payload,'{bill,version}',to_jsonb(gen_random_uuid())),
    '{transfer,reference}','"RACE"'));
end $$;
reset role;

do $$ begin
  assert (select count(*) from salon.transfers)=3;
  assert (select count(*) from salon.payments p join salon.transfers t on t.invoice_id=p.invoice_id
    where t.reference='RACE')=0;
  assert (select count(*) from salon.money_moves where account='bank' and payment_id is not null and amount_cents=390000)=1;
  assert (select count(*) from salon.credits)=2;
  assert (select count(*) from salon.credit_lines)=3;
  assert (select count(*) from salon.money_moves where credit_id is not null and account='drawer' and amount_cents=-200000)=1;
  assert (select count(*) from salon.money_moves where credit_id is not null and account='bank' and amount_cents=-180000)=1;
end $$;
