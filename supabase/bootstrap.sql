-- Run once in the SQL editor after creating the first confirmed Auth user.
-- Replace the email below. This bootstrap is intentionally outside the Data API.
do $$
declare
  owner_email text := 'replace-with-owner@example.invalid';
  owner_user uuid;
  owner_employee uuid;
begin
  lock table salon.employees in share row exclusive mode;
  if exists(select from salon.staff_accounts where role='admin') then
    raise exception 'An administrator already exists';
  end if;
  select id into strict owner_user from auth.users
    where lower(email)=lower(owner_email) and email_confirmed_at is not null;
  insert into salon.employees(name,job,shift_start,shift_end)
    values ('Studio owner','Owner','10:00','19:00') returning id into owner_employee;
  insert into salon.staff_accounts(employee_id,user_id,email,role)
    values(owner_employee,owner_user,lower(owner_email),'admin');
  insert into salon.audit_events(actor,action,record_id)
    values(owner_employee,'admin.bootstrapped',owner_employee);
end $$;
