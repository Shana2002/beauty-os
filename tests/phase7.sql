-- Synthetic January ledger in the disposable cluster only.
begin;
update salon.drawer_sessions set closed_at=now(),accepted_cents=salon.expected_cash(id)
where closed_at is null;
set timezone='UTC';
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$
declare
  who uuid:=salon.require_admin();
  provider uuid:=(select id from salon.employees where id<>who limit 1);
  item uuid:=(select id from salon.catalog_items where kind='service' limit 1);
  drawer uuid:=gen_random_uuid();
  stamp timestamptz:='2024-01-31 18:29:59+00';
  sale uuid;
  pay uuid;
  transfer uuid;
  cost uuid;
  movement uuid;
  credit uuid;
  amount int;
  r jsonb;
begin
  insert into salon.drawer_sessions(id,business_date,opened_at,opened_by,opening_cents)
    values(drawer,'2024-01-31',stamp,who,500000);
  foreach amount in array array[250000,100000,5000] loop
    insert into salon.expenses(actor,category_id,paid_on,source,amount_cents,posted_at)
      select who,id,'2024-01-31',case when amount=250000 then 'drawer' else 'bank' end,amount,stamp
      from salon.expense_categories limit 1 returning id into cost;
    insert into salon.money_moves(actor,account,session_id,posted_at,amount_cents,expense_id)
      select who,source,case when source='drawer' then drawer end,stamp,-amount,cost
      from salon.expenses where id=cost returning id into movement;
    if amount=5000 then
      insert into salon.money_moves(actor,account,posted_at,amount_cents,reverses)
        values(who,'bank',stamp,amount,movement);
    end if;
  end loop;
  foreach amount in array array[2400000,800000,390000] loop
    sale:=gen_random_uuid();
    insert into salon.invoices(id,posted_at,cashier_id,cashier,total_cents)
      values(sale,stamp,who,'Owner',amount);
    insert into salon.invoice_lines(invoice_id,position,item_id,name,quantity,list_cents,unit_cents,provider,provider_name)
      values(sale,1,item,'Cut',1,amount,amount,provider,'Stylist');
    if amount<>2400000 then
      insert into salon.transfers(invoice_id,actor,reference,amount_cents,reported_at,created_at)
        values(sale,who,'REF-'||amount,amount,stamp,stamp) returning id into transfer;
      if amount=390000 then stamp:=stamp+interval '1 second'; end if;
      update salon.transfers set decision='verified',decided_at=stamp,decided_by=who,bank_entry='JAN-'||amount
        where id=transfer;
    end if;
    insert into salon.payments(invoice_id,amount_cents,tendered_cents,transfer_id,posted_at)
      values(sale,amount,case when transfer is null then amount end,transfer,stamp) returning id into pay;
    insert into salon.money_moves(actor,account,session_id,posted_at,amount_cents,payment_id)
      values(who,case when transfer is null then 'drawer' else 'bank' end,
        case when transfer is null then drawer end,stamp,amount,pay);
    if amount<>2400000 then
      r:=public.owner_report('2024-01-31',false);
      assert (select sum((v->>'amount')::int) from jsonb_array_elements(r->'bills') v)
        =case when amount=800000 then 3200000 else 3590000 end;
      assert (select coalesce(sum((v->>'amount')::int),0) from jsonb_array_elements(r->'bills') v
        where v->>'status'='Pending')=case when amount=800000 then 0 else 390000 end;
      assert (select sum((v->>'amount')::int) from jsonb_array_elements(r->'moves') v where v->>'kind'='Payment')=3200000;
      assert (select sum((v->>'amount')::int) from jsonb_array_elements(r->'moves') v)=2850000;
      assert r#>>'{drawers,0,expected_cents}'='2650000';
    end if;
  end loop;
  -- A later service credit and its payout fall on different days.
  insert into salon.credits(invoice_id,actor,amount_cents,reason,posted_at)
    values(sale,who,390000,'Correction','2024-02-02 10:00+05:30') returning id into credit;
  insert into salon.credit_lines(credit_id,line_id,quantity,returned)
    select credit,id,1,0 from salon.invoice_lines where invoice_id=sale;
  insert into salon.money_moves(actor,account,posted_at,amount_cents,credit_id)
    values(who,'bank','2024-02-03 10:00+05:30',-390000,credit);
end $$;

set role anon;
do $$ begin
  begin perform public.owner_report('2024-01-31',true); assert false; exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
do $$
declare
  admin text:=current_setting('request.jwt.claims');
  jan jsonb:=public.owner_report('2024-01-01',true);
  feb jsonb:=public.owner_report('2024-02-29',true);
begin
  assert jan#>>'{bills,0,status}'='Pending' and jan#>>'{bills,0,reference}'='REF-390000';
  assert jan#>>'{trend,30,net}'='3590000';
  assert jan->'moves'=public.owner_report('2024-01-31',false)->'moves';
  assert feb->'bills'='[]' and feb->>'prior_spend'='350000';
  assert feb#>>'{moves,1,posted}'='2024-02-01' and feb#>>'{moves,1,amount}'='390000';
  assert feb#>>'{trend,1,net}'='-390000' and feb#>>'{lines,0,quantity}'='-1';
  assert feb#>>'{moves,0,posted}'='2024-02-03' and feb#>>'{moves,0,amount}'='-390000';
  assert feb->'moves'=(
    select jsonb_agg(m order by m->>'posted' desc)
    from generate_series(0,28) n
    cross join lateral jsonb_array_elements(public.owner_report(('2024-02-01'::date+n)::text,false)->'moves') m
  );
  assert (select sum((d->>'net')::int) from jsonb_array_elements(feb->'trend') d)=
    (select sum((l->>'quantity')::int*(l->>'price')::int) from jsonb_array_elements(feb->'lines') l);
  assert jsonb_array_length(feb->'trend')=29;
  assert exists(select from storage.objects where bucket_id='receipts');
  perform set_config('request.jwt.claims',replace(admin,'aal2','aal1'),true);
  begin perform public.owner_report('2024-01-31',false); assert false; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}',true);
  begin perform public.owner_report('2024-01-31',true); assert false; exception when insufficient_privilege then null; end;
end $$;
reset role;
commit;
-- Simulate a lost administrator device with a previously valid MFA token.
begin;
delete from auth.sessions where id='20000000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$ begin
  assert not exists(select from storage.objects);
  begin perform public.owner_report('2024-01-31',true); assert false; exception when insufficient_privilege then null; end;
end $$;
rollback;
