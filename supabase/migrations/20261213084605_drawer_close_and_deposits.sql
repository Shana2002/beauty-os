begin;
set local role flash_access;

-- A cycle lasts from start of counting until close or an explicit return to trading.
alter table salon.drawer_sessions
  add column revision bigint not null default 0,
  add column count_cycle uuid,
  add column closed_by uuid references salon.employees;
create index drawer_closed_by on salon.drawer_sessions(closed_by);
create table salon.drawer_counts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references salon.drawer_sessions,
  cycle uuid not null,
  attempt integer not null check(attempt>0),
  actor uuid not null references salon.employees,
  submitted_at timestamptz not null default clock_timestamp(),
  expected_cents salon.lkr_cents not null,
  counted_cents salon.lkr_cents not null check(counted_cents>=0),
  explanation text check(length(explanation) between 1 and 300 and explanation ~ '[^[:space:]]'),
  unique(session_id,cycle,attempt)
);
create index count_actor on salon.drawer_counts(actor);
create table salon.deposits (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references salon.drawer_sessions,
  slip text not null check(length(slip) between 1 and 100 and slip ~ '[^[:space:]]'),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  dispatched_by uuid not null references salon.employees,
  dispatched_at timestamptz not null default now(),
  bank_entry text check(length(bank_entry) between 1 and 100 and bank_entry ~ '[^[:space:]]'),
  confirmed_by uuid references salon.employees,
  confirmed_at timestamptz,
  check(num_nonnulls(bank_entry,confirmed_by,confirmed_at) in (0,3))
);
create unique index deposit_slip on salon.deposits(upper(regexp_replace(slip,'[[:space:]]','','g')));
create index deposit_session on salon.deposits(session_id);
create index deposit_sender on salon.deposits(dispatched_by);
create index deposit_receiver on salon.deposits(confirmed_by);
create index pending_deposits on salon.deposits(dispatched_at) where confirmed_at is null;

-- The opening balance predates the first ledger movement. It is never a collection.
create table salon.bank_opening (
  singleton boolean primary key default true check(singleton),
  amount_cents salon.lkr_cents not null check(amount_cents>=0),
  actor uuid not null references salon.employees,
  recorded_at timestamptz not null default now()
);
create index bank_opening_actor on salon.bank_opening(actor);

-- One statement credit cannot settle both a customer transfer and a cash deposit,
-- even when the two confirmations run concurrently.
create table salon.bank_matches (
  entry text primary key,
  transfer_id uuid unique references salon.transfers,
  deposit_id uuid unique references salon.deposits,
  check(num_nonnulls(transfer_id,deposit_id)=1)
);
create function salon.match_statement() returns trigger language plpgsql set search_path='' as $$
begin
  insert into salon.bank_matches(entry,transfer_id,deposit_id)
    values(upper(regexp_replace(new.bank_entry,'[[:space:]]','','g')),
      case when tg_table_name='transfers' then new.id end,
      case when tg_table_name='deposits' then new.id end);
  return new;
exception when unique_violation then raise exception 'This bank entry has already been matched.';
end $$;
create trigger transfer_match after update of bank_entry on salon.transfers
  for each row when (new.bank_entry is not null) execute function salon.match_statement();
create trigger deposit_match after update of bank_entry on salon.deposits
  for each row when (new.bank_entry is not null) execute function salon.match_statement();
insert into salon.bank_matches(entry,transfer_id)
  select upper(regexp_replace(bank_entry,'[[:space:]]','','g')),id from salon.transfers where bank_entry is not null;

alter table salon.bank_matches enable row level security;
alter table salon.bank_opening enable row level security;
alter table salon.deposits enable row level security;
alter table salon.drawer_counts enable row level security;
revoke all on salon.bank_matches,salon.bank_opening,salon.deposits,salon.drawer_counts from public,anon,authenticated;

alter table salon.money_moves
  add column deposit_id uuid references salon.deposits,
  add column variance_id uuid unique references salon.drawer_counts,
  drop constraint money_moves_check1,
  drop constraint money_moves_check2,
  add constraint one_origin check(num_nonnulls(payment_id,expense_id,reverses,credit_id,deposit_id,variance_id)=1),
  add constraint movement_direction check(case
    when deposit_id is not null then (account='drawer' and amount_cents<0)
      or (account='bank' and amount_cents>0) or (account='transit' and amount_cents<>0)
    when variance_id is not null then account='drawer' and amount_cents<>0
    when expense_id is not null or credit_id is not null then amount_cents<0 else amount_cents>0 end);
create unique index deposit_legs on salon.money_moves(deposit_id,account,(amount_cents>0)) where deposit_id is not null;

-- Existing checkout, refund, reversal and expense writers all take this row lock.
create or replace function salon.lock_drawer(target uuid) returns void language plpgsql set search_path='' as $$
declare d salon.drawer_sessions%rowtype;
begin
  select * into d from salon.drawer_sessions where id=target for update;
  if not found or d.closed_at is not null or d.business_date<>salon.business_day() then
    raise exception 'Open today’s drawer and refresh before posting.';
  end if;
  if d.count_cycle is not null then raise exception 'Cash count in progress. Posting is paused.'; end if;
end $$;

-- Also enforce the lock at the ledger and advance the version even for offsetting moves.
create function salon.guard_cash_move() returns trigger language plpgsql set search_path='' as $$
begin
  update salon.drawer_sessions set revision=revision+1 where id=new.session_id and closed_at is null
    and ((count_cycle is null and new.variance_id is null) or
      exists(select from salon.drawer_counts c where c.id=new.variance_id and c.session_id=new.session_id
        and c.cycle=count_cycle and new.amount_cents=c.counted_cents-c.expected_cents));
  if not found then raise exception 'Cash drawer locked or closed.'; end if;
  return new;
end $$;
create trigger guard_cash_move before insert on salon.money_moves
  for each row when (new.account='drawer') execute function salon.guard_cash_move();

create function salon.expected_cash(target uuid) returns bigint language sql stable set search_path='' as $$
  select d.opening_cents+coalesce((select sum(amount_cents) from salon.money_moves
    where session_id=d.id and variance_id is null),0)
  from salon.drawer_sessions d where d.id=target
$$;

create function salon.count_drawer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  action text:=payload->>'action';
  prior uuid:=salon.begin_write(who,request_key,'count_drawer',payload);
  d salon.drawer_sessions%rowtype;
  latest salon.drawer_counts%rowtype;
  expected bigint;
  counted bigint:=(payload->>'counted_cents')::bigint;
  note text:=nullif(trim(payload->>'explanation'),'');
  target uuid;
begin
  if prior is not null then return prior; end if;
  select * into d from salon.drawer_sessions where id=(payload->>'session_id')::uuid for update;
  if not found or d.closed_at is not null or d.revision is distinct from (payload->>'revision')::bigint then
    raise exception 'Drawer changed. Refresh and start from the latest balance.';
  end if;
  target:=d.id;
  select * into latest from salon.drawer_counts where session_id=d.id and cycle=d.count_cycle order by attempt desc limit 1;
  if action='start' and d.count_cycle is null then
    update salon.drawer_sessions set revision=revision+1,count_cycle=gen_random_uuid() where id=d.id;
  elsif action='resume' and d.count_cycle is not null then
    if latest.id is not null then perform salon.require_admin(); end if;
    update salon.drawer_sessions set revision=revision+1,count_cycle=null where id=d.id;
  elsif action='submit' and d.count_cycle is not null then
    expected:=salon.expected_cash(d.id);
    if counted is null or counted<0 then raise exception 'Enter the cash counted.'; end if;
    if latest.id is not null and counted<>expected and coalesce(note,'') !~ '[^[:space:]]' then
      raise exception 'Explain the difference after recounting.';
    end if;
    insert into salon.drawer_counts(session_id,cycle,attempt,actor,expected_cents,counted_cents,explanation)
      values(d.id,d.count_cycle,coalesce(latest.attempt,0)+1,who,expected,counted,note) returning id into target;
    update salon.drawer_sessions set revision=revision+1 where id=d.id;
  else raise exception 'Refresh the drawer before counting.'; end if;
  return salon.finish_write(who,request_key,'count_drawer',payload,target);
end $$;

create function salon.close_drawer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'close_drawer',payload);
  d salon.drawer_sessions%rowtype;
  c salon.drawer_counts%rowtype;
  difference bigint;
begin
  if prior is not null then return prior; end if;
  -- Serialize with opening without blocking foreign-key checks on sales already in flight.
  perform from salon.accounts where code='drawer' for no key update;
  select * into d from salon.drawer_sessions where id=(payload->>'session_id')::uuid for update;
  if not found or d.closed_at is not null or d.count_cycle is null then raise exception 'No active count to close.'; end if;
  select * into c from salon.drawer_counts where session_id=d.id and cycle=d.count_cycle order by attempt desc limit 1;
  if not found or c.id is distinct from (payload->>'count_id')::uuid or c.expected_cents<>salon.expected_cash(d.id) then
    raise exception 'Count changed. Refresh before closing.';
  end if;
  difference:=c.counted_cents-c.expected_cents;
  if difference<>0 then
    if c.attempt<2 or c.explanation is null or payload->'approve_variance' is distinct from 'true'::jsonb then
      raise exception 'Recount, explain and approve the variance before closing.';
    end if;
    insert into salon.money_moves(account,session_id,amount_cents,actor,variance_id)
      values('drawer',d.id,difference,who,c.id);
  end if;
  update salon.drawer_sessions set closed_by=who,closed_at=clock_timestamp(),accepted_cents=c.counted_cents,
    revision=revision+1 where id=d.id;
  return salon.finish_write(who,request_key,'close_drawer',payload,d.id);
end $$;

create function salon.dispatch_deposit(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'dispatch_deposit',payload);
  drawer uuid:=(payload->>'session_id')::uuid;
  amount bigint:=(payload->>'amount_cents')::bigint;
  reference text:=trim(payload->>'slip');
  target uuid;
begin
  if prior is not null then return prior; end if;
  perform salon.lock_drawer(drawer);
  if amount is null or amount<=0 or amount>salon.expected_cash(drawer) or coalesce(reference,'') !~ '[^[:space:]]' then
    raise exception 'Check the slip and available drawer cash.';
  end if;
  begin
    insert into salon.deposits(session_id,amount_cents,slip,dispatched_by)
      values(drawer,amount,reference,who) returning id into target;
  exception when unique_violation then raise exception 'Deposit slip already recorded.'; end;
  insert into salon.money_moves(account,session_id,amount_cents,actor,deposit_id) values
    ('drawer',drawer,-amount,who,target),('transit',null,amount,who,target);
  return salon.finish_write(who,request_key,'dispatch_deposit',payload,target);
end $$;

create function salon.confirm_deposit(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'confirm_deposit',payload);
  d salon.deposits%rowtype;
  entry text:=trim(payload->>'bank_entry');
begin
  if prior is not null then return prior; end if;
  select * into d from salon.deposits where id=(payload->>'deposit_id')::uuid for update;
  if not found or d.confirmed_at is not null then raise exception 'Deposit no longer in transit.'; end if;
  if coalesce(entry,'') !~ '[^[:space:]]' or d.amount_cents is distinct from (payload->>'amount_cents')::bigint then
    raise exception 'Match the full deposit amount and bank transaction ID.';
  end if;
  update salon.deposits set confirmed_by=who,confirmed_at=now(),bank_entry=entry where id=d.id;
  insert into salon.money_moves(account,amount_cents,actor,deposit_id) values
    ('transit',-d.amount_cents,who,d.id),('bank',d.amount_cents,who,d.id);
  return salon.finish_write(who,request_key,'confirm_deposit',payload,d.id);
end $$;

create function salon.set_bank_opening(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'set_bank_opening',payload);
begin
  if prior is not null then return prior; end if;
  insert into salon.bank_opening(actor,amount_cents) values(who,(payload->>'amount_cents')::bigint)
    on conflict do nothing;
  if not found then raise exception 'Bank opening already recorded. Refresh the bank balance.'; end if;
  return salon.finish_write(who,request_key,'set_bank_opening',payload,request_key);
end $$;

-- Staff only see the shared till. Never expose the bank ledger or slip references here.
create function salon.drawer_summary(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'business_date',d.business_date,'opened_by',e.name,
    'opened_at',d.opened_at,'opening_cents',d.opening_cents,'revision',d.revision,
    'counting',d.count_cycle is not null and d.closed_at is null,
    'closed_at',d.closed_at,'accepted_cents',d.accepted_cents,'closed_by',a.name,
    'expected_cents',salon.expected_cash(d.id),
    'count',(select jsonb_build_object('id',c.id,'actor',u.name,'attempt',c.attempt,
       'counted_cents',c.counted_cents,'explanation',c.explanation,'submitted_at',c.submitted_at)
       from salon.drawer_counts c join salon.employees u on u.id=c.actor
       where c.session_id=d.id and c.cycle=d.count_cycle order by c.attempt desc limit 1),
    'moves',(select jsonb_build_object(
       'payments',coalesce(sum(amount_cents) filter(where payment_id is not null),0),
       'expenses',coalesce(sum(amount_cents) filter(where expense_id is not null),0),
       'reversals',coalesce(sum(amount_cents) filter(where reverses is not null),0),
       'refunds',coalesce(sum(amount_cents) filter(where credit_id is not null),0),
       'deposits',coalesce(sum(amount_cents) filter(where deposit_id is not null),0))
       from salon.money_moves where session_id=d.id))
  from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by
  left join salon.employees a on a.id=d.closed_by where d.id=target
$$;
create or replace function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),
    'previous_close_cents',(select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'closed_today',exists(select from salon.drawer_sessions where business_date=salon.business_day() and closed_at is not null),
    'session',(select salon.drawer_summary(id) from salon.drawer_sessions where closed_at is null));
end $$;

-- Bank movements use their own posting day. Open deposits stay actionable across closes.
create function salon.cash_overview(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  chosen date;
  start_time timestamptz;
  end_time timestamptz;
  baseline bigint;
begin
  perform salon.require_admin();
  chosen:=coalesce(nullif(day,'')::date,(select business_date from salon.drawer_sessions where closed_at is null),salon.business_day());
  if not isfinite(chosen) or chosen>salon.business_day() then raise invalid_parameter_value; end if;
  start_time:=chosen::timestamp at time zone 'Asia/Colombo';
  end_time:=(chosen+1)::timestamp at time zone 'Asia/Colombo';
  select amount_cents into baseline from salon.bank_opening;
  return jsonb_build_object('day',chosen,'today',salon.business_day(),
    'session',(select salon.drawer_summary(id) from salon.drawer_sessions where business_date=chosen),
    'previous_close_cents',(select accepted_cents from salon.drawer_sessions where business_date<chosen and closed_at is not null
       order by business_date desc limit 1),
    'bank',(select jsonb_build_object(
      'opening',baseline+coalesce(sum(amount_cents) filter(where posted_at<start_time),0),
      'balance',baseline+coalesce(sum(amount_cents),0),
      'payments',coalesce(sum(amount_cents) filter(where posted_at>=start_time and payment_id is not null),0),
      'expenses',coalesce(sum(amount_cents) filter(where posted_at>=start_time and expense_id is not null),0),
      'reversals',coalesce(sum(amount_cents) filter(where posted_at>=start_time and reverses is not null),0),
      'refunds',coalesce(sum(amount_cents) filter(where posted_at>=start_time and credit_id is not null),0),
      'deposits',coalesce(sum(amount_cents) filter(where posted_at>=start_time and deposit_id is not null),0))
      from salon.money_moves where account='bank' and posted_at<end_time),
    'in_transit_cents',(select coalesce(sum(amount_cents),0) from salon.money_moves where account='transit'),
    'deposits',coalesce((select jsonb_agg(jsonb_build_object(
       'id',p.id,'slip',p.slip,'amount_cents',p.amount_cents,'dispatched_at',p.dispatched_at,'sender',s.name,
       'confirmed_at',p.confirmed_at,'reviewer',r.name,'bank_entry',p.bank_entry)
       order by p.confirmed_at nulls first,p.dispatched_at desc)
       from salon.deposits p join salon.employees s on s.id=p.dispatched_by left join salon.employees r on r.id=p.confirmed_by
       where p.confirmed_at is null or p.dispatched_at>=start_time and p.dispatched_at<end_time
          or p.confirmed_at>=start_time and p.confirmed_at<end_time),'[]'));
end $$;
reset role;

create function public.count_drawer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.count_drawer($1,$2)
$$;
revoke all on function public.count_drawer(uuid,jsonb), salon.count_drawer(uuid,jsonb) from public,anon;
grant execute on function public.count_drawer(uuid,jsonb), salon.count_drawer(uuid,jsonb) to authenticated;

create function public.close_drawer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.close_drawer($1,$2)
$$;
revoke all on function public.close_drawer(uuid,jsonb), salon.close_drawer(uuid,jsonb) from public,anon;
grant execute on function public.close_drawer(uuid,jsonb), salon.close_drawer(uuid,jsonb) to authenticated;

create function public.dispatch_deposit(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.dispatch_deposit($1,$2)
$$;
revoke all on function public.dispatch_deposit(uuid,jsonb), salon.dispatch_deposit(uuid,jsonb) from public,anon;
grant execute on function public.dispatch_deposit(uuid,jsonb), salon.dispatch_deposit(uuid,jsonb) to authenticated;

create function public.confirm_deposit(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.confirm_deposit($1,$2)
$$;
revoke all on function public.confirm_deposit(uuid,jsonb), salon.confirm_deposit(uuid,jsonb) from public,anon;
grant execute on function public.confirm_deposit(uuid,jsonb), salon.confirm_deposit(uuid,jsonb) to authenticated;

create function public.set_bank_opening(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.set_bank_opening($1,$2)
$$;
revoke all on function public.set_bank_opening(uuid,jsonb), salon.set_bank_opening(uuid,jsonb) from public,anon;
grant execute on function public.set_bank_opening(uuid,jsonb), salon.set_bank_opening(uuid,jsonb) to authenticated;

create function public.cash_overview(day text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.cash_overview($1)
$$;
revoke all on function public.cash_overview(text), salon.cash_overview(text) from public,anon;
grant execute on function public.cash_overview(text), salon.cash_overview(text) to authenticated;
commit;
