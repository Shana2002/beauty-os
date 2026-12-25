-- Identical synthetic user and session IDs make this a strict issuer check.
insert into salon.installation(shop_id,environment,project_ref) values('shop_neshe','staging',repeat('b',20));
set role authenticated;
set request.jwt.claims='{"iss":"https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1","sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
do $$ begin
 assert public.my_access() is null;
 assert not exists(select from storage.objects);
 assert not exists(select from public.calendar_revision);
 begin perform public.owner_summary(); assert false; exception when insufficient_privilege then null; end;
 begin perform public.list_employees(); assert false; exception when insufficient_privilege then null; end;
 begin perform public.invite_target(gen_random_uuid()); assert false; exception when insufficient_privilege then null; end;
 begin insert into storage.objects values('receipts',auth.uid()::text||'/cross'); assert false; exception when insufficient_privilege then null; end;
 begin perform public.catalog_snapshot(); assert false; exception when insufficient_privilege then null; end;
 begin perform * from salon.installation; assert false; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claims',replace(auth.jwt()::text,repeat('a',20),repeat('b',20)),true);
 assert public.my_access()->>'role'='admin';
 assert public.owner_summary() is not null;
 assert exists(select from storage.objects);
end $$;
reset role;
