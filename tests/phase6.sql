-- Isolate the example day from prior fixture activity. Simulate the next
-- business day by dating earlier balances back, only in the disposable cluster.
update salon.drawer_sessions set business_date=business_date-10,
  closed_at=coalesce(closed_at,now()-interval '10 days'),accepted_cents=coalesce(accepted_cents,500000);
update salon.money_moves set posted_at=posted_at-interval '10 days';
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$
declare
  admin text:=current_setting('request.jwt.claims');
  staff text:='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
  key uuid:=gen_random_uuid();
  drawer uuid;
  d jsonb;
  line jsonb;
  bill jsonb;
  sale jsonb;
  expense jsonb;
  slip jsonb;
  dep uuid;
  confirmation jsonb;
  closing jsonb;
  overview jsonb;
  first_count uuid;
begin
  -- Prior fixtures net +1,600 in bank. Start this day at 20,000.
  perform public.set_bank_opening(key,'{"amount_cents":1840000}');
  perform public.set_bank_opening(key,'{"amount_cents":1840000}');
  begin perform public.set_bank_opening(gen_random_uuid(),'{"amount_cents":0}');assert false;
    exception when raise_exception then assert sqlerrm like 'Bank opening%';end;
  assert public.cash_overview('')#>>'{bank,opening}'='2000000';
  perform public.checkout_action(gen_random_uuid(),'set_limit','{"limit_cents":3000000}');
  perform set_config('request.jwt.claims',staff,true);
  begin perform public.cash_overview(''); assert false; exception when insufficient_privilege then null;end;
  begin perform public.dispatch_deposit(gen_random_uuid(),'{}'); assert false; exception when insufficient_privilege then null;end;
  begin perform public.confirm_deposit(gen_random_uuid(),'{}'); assert false; exception when insufficient_privilege then null;end;
  begin perform public.set_bank_opening(gen_random_uuid(),'{}'); assert false; exception when insufficient_privilege then null;end;
  begin perform public.close_drawer(gen_random_uuid(),'{}'); assert false; exception when insufficient_privilege then null;end;
  begin perform from salon.bank_matches;assert false;exception when insufficient_privilege then null;end;
  drawer:=public.open_drawer(gen_random_uuid(),'{"opening_cents":500000,"note":"New day"}');
  d:=public.drawer_status()->'session';
  assert not d ? 'bank';
  line:=jsonb_build_object('item_id',public.catalog_snapshot()#>'{items,1,id}','provider',public.my_access()->'id',
    'quantity',1,'unit_cents',2400000,'list_cents',180000,'reason','Sample day');
  bill:=jsonb_build_object('session_id',drawer,'version',gen_random_uuid(),'lines',jsonb_build_array(line));
  perform public.issue_invoice(gen_random_uuid(),jsonb_build_object('bill',bill,'tendered_cents',2400000));
  begin perform public.count_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'revision',d->'revision','action','start'));assert false;
    exception when raise_exception then assert sqlerrm like 'Drawer changed%';end;
  bill:=bill||jsonb_build_object('version',gen_random_uuid(),'lines',jsonb_build_array(line||'{"unit_cents":800000}'));
  sale:=public.issue_invoice(gen_random_uuid(),jsonb_build_object('bill',bill,
    'transfer','{"time":"14:00","amount_cents":800000,"reference":"Cust-8000"}'::jsonb));
  perform set_config('request.jwt.claims',admin,true);
  perform public.verify_transfer(gen_random_uuid(),jsonb_build_object('invoice_id',sale->'id','transfer_id',sale#>'{transfer,id}',
    'action','verify','bank_entry','BANK-8000','amount_cents',800000));
  overview:=public.cash_overview('');
  assert overview#>>'{bank,balance}'='2800000' and overview#>>'{session,expected_cents}'='2900000';
  expense:=jsonb_build_object('category_id',public.checkout_settings()#>'{categories,0,id}',
    'paid_on',overview->'today','source','drawer','session_id',drawer,'amount_cents',250000);
  perform public.record_expense(gen_random_uuid(),expense);
  perform public.record_expense(gen_random_uuid(),(expense-'session_id')||'{"source":"bank","amount_cents":100000}');
  overview:=public.cash_overview('');
  assert overview#>>'{bank,balance}'='2700000' and overview#>>'{session,expected_cents}'='2650000';

  slip:=jsonb_build_object('session_id',drawer,'slip','DEP-01','amount_cents',2000000);
  key:=gen_random_uuid();
  begin perform public.dispatch_deposit(key,slip||'{"amount_cents":2650001}');assert false;
    exception when raise_exception then assert sqlerrm like 'Check the slip%';end;
  dep:=public.dispatch_deposit(key,slip);
  assert public.dispatch_deposit(key,slip)=dep;
  begin perform public.dispatch_deposit(key,slip||'{"amount_cents":100}');assert false;exception when invalid_parameter_value then null;end;
  begin perform public.dispatch_deposit(gen_random_uuid(),slip||'{"slip":"dep- 01","amount_cents":100}');assert false;
    exception when raise_exception then assert sqlerrm like 'Deposit slip%';end;
  overview:=public.cash_overview('');
  assert overview#>>'{session,expected_cents}'='650000' and overview->>'in_transit_cents'='2000000'
    and overview#>>'{bank,balance}'='2700000';
  confirmation:=jsonb_build_object('deposit_id',dep,'bank_entry','DEP-CREDIT','amount_cents',2000000);
  key:=gen_random_uuid();
  begin perform public.confirm_deposit(key,confirmation||'{"amount_cents":100}');assert false;
    exception when raise_exception then assert sqlerrm like 'Match the full%';end;
  begin perform public.confirm_deposit(key,confirmation||'{"bank_entry":"bank- 8000"}');assert false;
    exception when raise_exception then assert sqlerrm like 'This bank entry%';end;
  assert public.confirm_deposit(key,confirmation)=dep;
  assert public.confirm_deposit(key,confirmation)=dep;
  begin perform public.confirm_deposit(gen_random_uuid(),confirmation);assert false;
    exception when raise_exception then assert sqlerrm like 'Deposit no longer%';end;
  overview:=public.cash_overview('');
  assert overview#>>'{bank,balance}'='4700000' and overview->>'in_transit_cents'='0'
    and overview#>>'{session,expected_cents}'='650000' and overview#>>'{session,moves,payments}'='2400000'
    and overview#>>'{bank,payments}'='800000' and overview#>>'{bank,deposits}'='2000000';

  perform set_config('request.jwt.claims',staff,true);
  d:=overview->'session';
  perform public.count_drawer(gen_random_uuid(),jsonb_build_object('action','start','session_id',drawer,'revision',d->'revision'));
  begin perform public.record_expense(gen_random_uuid(),expense);assert false;
    exception when raise_exception then assert sqlerrm like 'Cash count%';end;
  d:=public.drawer_status()->'session';
  key:=gen_random_uuid();
  closing:=jsonb_build_object('action','submit','session_id',drawer,'revision',d->'revision','counted_cents',630000);
  first_count:=public.count_drawer(key,closing);
  assert first_count=public.count_drawer(key,closing);
  begin perform public.count_drawer(gen_random_uuid(),closing);assert false;
    exception when raise_exception then assert sqlerrm like 'Drawer changed%';end;
  d:=public.drawer_status()->'session';
  begin perform public.count_drawer(gen_random_uuid(),jsonb_build_object('action','resume','session_id',drawer,'revision',d->'revision'));assert false;
    exception when insufficient_privilege then null;end;
  perform set_config('request.jwt.claims',admin,true);
  begin perform public.dispatch_deposit(gen_random_uuid(),slip);assert false;
    exception when raise_exception then assert sqlerrm like 'Cash count%';end;
  begin perform public.close_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'count_id',first_count,'approve_variance',true));assert false;
    exception when raise_exception then assert sqlerrm like 'Recount%';end;
  perform set_config('request.jwt.claims',staff,true);
  closing:=closing||jsonb_build_object('revision',d->'revision');
  begin perform public.count_drawer(gen_random_uuid(),closing);assert false;
    exception when raise_exception then assert sqlerrm like 'Explain%';end;
  perform public.count_drawer(gen_random_uuid(),closing||'{"explanation":"Short after second count"}');
  perform set_config('request.jwt.claims',admin,true);
  closing:=jsonb_build_object('session_id',drawer,'count_id',public.drawer_status()#>'{session,count,id}');
  begin perform public.close_drawer(gen_random_uuid(),closing||jsonb_build_object('count_id',first_count));assert false;
    exception when raise_exception then assert sqlerrm like 'Count changed%';end;
  begin perform public.close_drawer(gen_random_uuid(),closing);assert false;
    exception when raise_exception then assert sqlerrm like 'Recount%';end;
  key:=gen_random_uuid();
  closing:=closing||'{"approve_variance":true}';
  assert public.close_drawer(key,closing)=drawer;
  assert public.close_drawer(key,closing)=drawer;
  assert public.drawer_status()->>'previous_close_cents'='630000' and public.drawer_status()->>'closed_today'='true';
  assert public.cash_overview('')#>>'{session,accepted_cents}'='630000';
  begin perform public.record_expense(gen_random_uuid(),expense);assert false;
    exception when raise_exception then assert sqlerrm like 'Open today%';end;
  begin perform public.open_drawer(gen_random_uuid(),'{"opening_cents":630000}');assert false;
    exception when unique_violation then null;end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from salon.money_moves where deposit_id is not null)=4;
  assert (select sum(amount_cents) from salon.money_moves where deposit_id is not null)=0;
  assert (select count(*) from salon.money_moves where variance_id is not null and amount_cents=-20000)=1;
end $$;
-- Carry forward once, expire a submitted count, then keep a deposit in transit over a close.
update salon.drawer_sessions set business_date=business_date-3 where business_date=salon.business_day();
set role authenticated;
do $$
declare
  drawer uuid:=public.open_drawer(gen_random_uuid(),'{"opening_cents":630000}');
  d jsonb:=public.drawer_status()->'session';
  c uuid;
begin
  assert d->>'expected_cents'='630000' and d#>>'{moves,payments}'='0';
  perform public.count_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'action','start','revision',d->'revision'));
  c:=public.count_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'action','submit','revision',1,'counted_cents',630000));
  perform public.count_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'action','resume','revision',2));
  perform public.dispatch_deposit(gen_random_uuid(),jsonb_build_object('session_id',drawer,'slip','OVERNIGHT','amount_cents',100000));
  begin perform public.close_drawer(gen_random_uuid(),jsonb_build_object('session_id',drawer,'count_id',c));assert false;
    exception when raise_exception then assert sqlerrm like 'No active count%';end;
end $$;
reset role;
update salon.drawer_sessions set business_date=business_date-1 where closed_at is null;
update salon.deposits set dispatched_at=dispatched_at-interval '1 day' where slip='OVERNIGHT';
set role authenticated;
do $$
declare
  d jsonb:=public.drawer_status()->'session';
  c uuid;
  p jsonb;
begin
  perform public.count_drawer(gen_random_uuid(),jsonb_build_object('action','start','session_id',d->'id','revision',d->'revision'));
  c:=public.count_drawer(gen_random_uuid(),jsonb_build_object('action','submit','session_id',d->'id','revision',5,'counted_cents',530000));
  perform public.close_drawer(gen_random_uuid(),jsonb_build_object('session_id',d->'id','count_id',c));
  perform public.open_drawer(gen_random_uuid(),'{"opening_cents":530000}');
  assert public.cash_overview('')->>'in_transit_cents'='100000';
  p:=public.cash_overview('')#>'{deposits,0}';
  assert p->>'slip'='OVERNIGHT';
  perform public.confirm_deposit(gen_random_uuid(),jsonb_build_object('deposit_id',p->'id','amount_cents',100000,'bank_entry','NEXT'));
  assert public.cash_overview('')->>'in_transit_cents'='0';
  assert public.drawer_status()#>>'{session,expected_cents}'='530000';
end $$;
reset role;
