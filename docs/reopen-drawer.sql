-- Flash Salon | Reopen a drawer closed by mistake on the current Colombo day.
-- Use the project's Supabase SQL Editor with administrative access.
-- 1. Run this entire script with the two quotes below empty. This previews only.
-- 2. Verify the date, close time and cash against Admin > Cash & bank.
-- 3. Paste the returned reopen_code between the quotes and run the whole script.
-- 4. Check for "Drawer open". Clear the code in the editor and refresh both apps.
-- A code is specific to one closure. A new count is required to close again.

do $reopen$
declare
  reopen_code constant text := '';
  d salon.drawer_sessions%rowtype;
  c salon.drawer_counts%rowtype;
begin
  if reopen_code = '' then return; end if;

  -- Use the same lock order as the app's close operation.
  perform 1 from salon.accounts where code = 'drawer' for no key update nowait;
  select * into d from salon.drawer_sessions
    where account = 'drawer' and business_date = salon.business_day()
    for update nowait;
  if not found or d.closed_at is null or d.closed_by is null
    or d.business_date <> (clock_timestamp() at time zone 'Asia/Colombo')::date
    or reopen_code <> d.id::text || '/' || d.revision::text
    or exists (select from salon.drawer_sessions where closed_at is null
                or business_date > d.business_date or closed_at > d.closed_at) then
    raise exception 'This closure is no longer current. Refresh Cash & bank.';
  end if;

  select * into c from salon.drawer_counts
    where session_id = d.id and cycle = d.count_cycle
    order by attempt desc limit 1 for update nowait;
  if not found or c.counted_cents is distinct from d.accepted_cents
    or c.expected_cents <> c.counted_cents
    or salon.expected_cash(d.id) is distinct from c.expected_cents
    or exists (select from salon.money_moves
               where session_id = d.id and variance_id is not null) then
    raise exception 'Check the count and any cash adjustments. No changes made.';
  end if;

  update salon.drawer_sessions
     set closed_at = null, closed_by = null, accepted_cents = null,
         count_cycle = null, revision = revision + 1
   where id = d.id and revision = d.revision and closed_at = d.closed_at;
  if not found then raise exception 'Drawer changed. No changes made.'; end if;

  -- Verify the same conditions that checkout uses. Failure rolls back the update.
  perform salon.lock_drawer(d.id);
  if salon.expected_cash(d.id) is distinct from d.accepted_cents then
    raise exception 'Cash changed. Reopening cancelled.';
  end if;
  raise log 'Flash Salon drawer % reopened by database role % (prior close %, revision %)',
    d.id, current_user, d.closed_at, d.revision;
end
$reopen$;

select d.business_date, d.closed_at at time zone 'Asia/Colombo' as closed_colombo,
       d.accepted_cents / 100.0 as closing_lkr,
       salon.expected_cash(d.id) / 100.0 as expected_lkr,
       case when d.closed_at is not null then 'Day closed'
            when d.count_cycle is not null then 'Counting'
            else 'Drawer open' end as status,
       case when d.closed_at is not null and d.accepted_cents = salon.expected_cash(d.id)
                 and not exists (select from salon.money_moves m
                                 where m.session_id = d.id and m.variance_id is not null)
            then d.id::text || '/' || d.revision::text end as reopen_code
from salon.drawer_sessions d
where d.account = 'drawer' and d.business_date = salon.business_day();
