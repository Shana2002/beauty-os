-- The access suite promoted this test account. Give it staff access for checkout.
update salon.staff_accounts set role='staff' where user_id='00000000-0000-4000-8000-000000000002';
insert into auth.sessions(id,user_id) values('20000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000002');

set role anon;
do $$ begin
 begin perform public.catalog_snapshot(); raise exception 'anonymous access'; exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$
declare
  batch jsonb := '[{"code":"OIL","kind":"product","name":"FLASH Hair Oil","category":"Hair care","price_cents":180000,"low_stock":3,"active":true,"opening_units":999},
                   {"code":"WASH","kind":"service","name":"Wash & blow-dry","category":"Cuts","price_cents":180000,"duration_min":30}]';
  k uuid := gen_random_uuid();
  product jsonb;
  service jsonb;
  move jsonb;
  posted uuid;
  inactive uuid;
begin
  posted:=public.import_catalog(k,batch);
  assert public.import_catalog(k,batch)=posted;
  product:=public.catalog_snapshot()->'items'->0;
  service:=public.catalog_snapshot()->'items'->1;
  assert product->>'code'='OIL' and product->>'units' is null and product->>'active'='false';
  begin perform public.save_catalog_item(gen_random_uuid(),product||'{"active":true}');raise exception 'missing opening count';exception when invalid_parameter_value then null;end;
  begin perform public.save_catalog_item(gen_random_uuid(),service||'{"duration_min":null}');raise exception 'missing duration';exception when check_violation then null;end;
  perform public.save_catalog_item(gen_random_uuid(),service||'{"active":true}');
  k:=gen_random_uuid();
  product:=product||'{"active":true,"opening_units":12}';
  posted:=public.save_catalog_item(k,product);
  assert public.save_catalog_item(k,product)=posted;
  begin perform public.save_catalog_item(gen_random_uuid(),product);raise exception 'stale';exception when serialization_failure then null;end;
  begin perform public.save_catalog_item(gen_random_uuid(),product||'{"revision":2}');raise exception 'duplicate count';exception when unique_violation then null;end;
  perform public.import_catalog(gen_random_uuid(),batch);
  move:=jsonb_build_object('item_id',posted,'kind','receipt','units',3);
  k:=gen_random_uuid();
  posted:=public.record_stock(k,move);
  assert public.record_stock(k,move)=posted;
  begin perform public.record_stock(k,move||'{"units":4}');raise exception 'key reuse';exception when invalid_parameter_value then null;end;
  move:=move||'{"kind":"adjustment","units":-2}';
  begin perform public.record_stock(gen_random_uuid(),move);raise exception 'no reason';exception when check_violation then null;end;
  perform public.record_stock(gen_random_uuid(),move||'{"reason":"Damaged"}');
  begin perform public.record_stock(gen_random_uuid(),move||'{"reason":"Wrong","units":-14}');raise exception 'negative stock';exception when invalid_parameter_value then null;end;
  assert jsonb_array_length(public.stock_history((product->>'id')::uuid))=3;
  assert public.catalog_snapshot()->'items'->0->>'units'='13';
  inactive:=public.save_catalog_item(gen_random_uuid(),(service-'id')||'{"code":"cut","name":"Cut","active":true}');
  perform public.save_catalog_item(gen_random_uuid(),service||jsonb_build_object('id',inactive,'code','CUT','active',false));
end $$;

reset role;
do $$ begin
 assert (select count(*) from salon.accounts)=3;
 assert (select count(*) from salon.stock_moves)=3;
 assert not exists(select from salon.drawer_sessions);
end $$;
insert into salon.drawer_sessions(opened_by,opening_cents,business_date,closed_at,accepted_cents)
select employee_id,100000,(now() at time zone 'Asia/Colombo')::date-1,now(),500000
from salon.staff_accounts where user_id='00000000-0000-4000-8000-000000000001';
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
do $$
declare
  data jsonb:=public.catalog_snapshot();
  k uuid:=(public.drawer_status()->>'opening_key')::uuid;
  counted jsonb:='{"opening_cents":490000,"note":"Recounted"}';
  posted uuid;
begin
 assert jsonb_array_length(data->'items')=2;
 assert (data->'items'->0->>'price_cents')::int+(data->'items'->1->>'price_cents')::int=360000;
 assert jsonb_array_length(data->'providers')>=2 and data->'providers'->0->>'email' is null;
 begin perform public.import_catalog(k,'[]');raise exception 'staff import';exception when insufficient_privilege then null;end;
 begin perform public.save_catalog_item(k,'{}');raise exception 'staff edit';exception when insufficient_privilege then null;end;
 begin perform public.record_stock(k,'{}');raise exception 'staff stock';exception when insufficient_privilege then null;end;
 begin perform public.stock_history(gen_random_uuid());raise exception 'staff history';exception when insufficient_privilege then null;end;
 begin update salon.catalog_items set price_cents=0;raise exception 'direct price edit';exception when insufficient_privilege then null;end;
 begin insert into salon.stock_moves default values;raise exception 'direct stock edit';exception when insufficient_privilege then null;end;
 begin insert into salon.drawer_sessions default values;raise exception 'direct opening';exception when insufficient_privilege then null;end;
 assert public.drawer_status()->>'previous_close_cents'='500000';
 begin perform public.open_drawer(k,counted-'note');raise exception 'missing discrepancy note';exception when check_violation then null;end;
 posted:=public.open_drawer(k,counted);
 assert public.open_drawer(k,counted)=posted;
 assert public.drawer_status()->'session'->>'opening_cents'='490000';
 begin perform public.open_drawer(k,'{"opening_cents":500000}');raise exception 'input changed';exception when invalid_parameter_value then null;end;
 begin perform public.open_drawer(gen_random_uuid(),counted);raise exception 'second opening';exception when sqlstate '55000' then null;end;
end $$;
reset role;
do $$ begin
 assert (select count(*) from salon.drawer_sessions where closed_at is null)=1;
 assert (select count(*) from salon.audit_events where action='drawer.opened')=1;
end $$;
