\ir ../supabase/bootstrap.sql
do $$ begin
  begin
    insert into auth.users(id,email) values(gen_random_uuid(),'outsider@example.test');
    raise exception 'public signup accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into auth.users(id,email) values(gen_random_uuid(),'replace-with-owner@example.invalid');
    set constraints all immediate;
    raise exception 'public signup claimed a reserved address';
  exception when insufficient_privilege then null;
  end;
end $$;
begin;
insert into auth.users(id,email)
 values ('00000000-0000-4000-8000-000000000001','replace-with-owner@example.invalid');
update auth.users set invited_at=now() where id='00000000-0000-4000-8000-000000000001';
commit;
insert into auth.sessions(id,user_id,not_after) values ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',null);

set role anon;
do $$ begin
  begin perform public.owner_summary(); raise exception 'anonymous function grant'; exception when insufficient_privilege then null; end;
end $$;

set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal1"}';
do $$ begin
 assert public.my_access()->>'role'='mfa';
 begin perform public.list_employees(); raise exception 'MFA bypass'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$
declare
 payload jsonb := '{"name":"Anu","job":"Stylist","email":"anu@example.test","start":"10:00","end":"19:00","role":"staff","active":true}';
 k uuid := gen_random_uuid();
 employee uuid;
begin
 assert public.my_access()->>'role'='admin';
 employee := public.save_employee(k,payload);
 assert public.save_employee(k,payload)=employee;
 assert public.invite_target(employee)='anu@example.test';
 begin perform public.save_employee(k,payload||'{"role":"admin"}'); raise exception 'changed input accepted'; exception when invalid_parameter_value then null; end;
 perform public.save_employee(gen_random_uuid(),payload||'{"name":"No login","role":"none","email":null}');
 assert public.owner_summary()='{"active":3,"accounts":1,"pending":1}'::jsonb;
 begin perform public.save_employee(gen_random_uuid(),payload); raise exception 'duplicate email'; exception when unique_violation then null; end;
 assert jsonb_array_length(public.list_employees())=3;
end $$;

reset role;
insert into auth.users(id,email,invited_at) values ('00000000-0000-4000-8000-000000000002','anu@example.test',now());
insert into auth.sessions(id,user_id,not_after) values ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002',null);
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","aal":"aal1"}';
do $$ begin
 assert public.my_access()->>'name'='Anu';
 begin perform public.owner_summary(); raise exception 'staff read report'; exception when insufficient_privilege then null; end;
 begin perform public.list_employees(); raise exception 'staff read password reset roster'; exception when insufficient_privilege then null; end;
 begin perform public.invite_target(gen_random_uuid()); raise exception 'staff invited'; exception when insufficient_privilege then null; end;
 begin perform public.save_employee(gen_random_uuid(),'{"role":"admin"}'); raise exception 'staff elevated'; exception when insufficient_privilege then null; end;
 begin update salon.staff_accounts set role='admin'; raise exception 'direct write'; exception when insufficient_privilege then null; end;
 insert into storage.objects(bucket_id,name) values ('receipts',auth.uid()::text||'/file');
 begin insert into storage.objects(bucket_id,name) values ('receipts','another/file'); raise exception 'wrong folder'; exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$
declare profile jsonb := public.list_employees()->0;
begin
 assert (select count(*) from storage.objects)=1;
 assert (profile->>'linked')::boolean;
 perform public.save_employee(gen_random_uuid(),profile||'{"active":false}');
 begin perform public.save_employee(gen_random_uuid(),profile); raise exception 'stale edit'; exception when serialization_failure then null; end;
end $$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","aal":"aal1"}';
do $$ begin
 assert public.my_access() is null;
 assert (select count(*) from storage.objects)=0;
end $$;
reset role;
do $$ begin
 assert (select count(*) from auth.sessions)=1;
 assert (select count(*) from salon.audit_events where action='employee.created')=2;
 assert (select count(*) from salon.employees)=3;
 assert (select count(*) from salon.request_keys)=3;
end $$;

-- Reactivation must never revive the old token. Changing roles also ends all sessions.
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$ begin
 perform public.save_employee(gen_random_uuid(),(public.list_employees()->2)||'{"active":true}');
end $$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","aal":"aal1"}';
do $$ begin assert public.my_access() is null; end $$;
reset role;
insert into auth.sessions(id,user_id,not_after) values ('20000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002',null);
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$ begin
 perform public.save_employee(gen_random_uuid(),(public.list_employees()->0)||'{"role":"admin"}');
end $$;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000003","aal":"aal2"}';
do $$ begin assert public.my_access() is null; end $$;
reset role;
