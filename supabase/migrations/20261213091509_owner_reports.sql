begin;
set local role flash_access;

create index credit_posting on salon.credits(posted_at);
create index movement_posting on salon.money_moves(posted_at);
create index payment_posting on salon.payments(posted_at);

-- One snapshot for both the dashboard and its drill-downs. Range predicates
-- use absolute instants, including the first Colombo midnight only.
create function salon.owner_report(day text, monthly boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  zone_name constant text := 'Asia/Colombo';
  first_day date;
  last_day date;
  trend_day date;
  lower_bound timestamptz;
  upper_bound timestamptz;
begin
  perform salon.require_admin();
  if day is null or day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or monthly is null then
    raise invalid_parameter_value;
  end if;
  first_day := day::date;
  if monthly then
    first_day := date_trunc('month',first_day::timestamp)::date;
    last_day := least((first_day + interval '1 month')::date-1,salon.business_day());
  else
    last_day := first_day;
  end if;
  if first_day > salon.business_day() then raise invalid_parameter_value; end if;
  trend_day := case when monthly then first_day else first_day-6 end;
  lower_bound := first_day::timestamp at time zone zone_name;
  upper_bound := (last_day+1)::timestamp at time zone zone_name;

  return jsonb_build_object(
    'start',first_day,'end',last_day,'as_of',now(),
    'trend', (select jsonb_agg(jsonb_build_object('day',trend_day+n,'net',coalesce(t.net,0)) order by n)
      from generate_series(0,last_day-trend_day) n
      left join (
        select (posted_at at time zone zone_name)::date as business_date,sum(amount) net
        from (
          select posted_at,total_cents amount from salon.invoices
            where posted_at>=trend_day::timestamp at time zone zone_name and posted_at<upper_bound
          union all
          select posted_at,-amount_cents from salon.credits
            where posted_at>=trend_day::timestamp at time zone zone_name and posted_at<upper_bound
        ) events group by 1
      ) t on t.business_date=trend_day+n),
    -- Include earlier bills still outstanding. A later verification or
    -- replacement must not change the reference or status at this cutoff.
    'bills',coalesce((select jsonb_agg(b order by b.number desc) from (
      select i.id,i.number,i.cashier,coalesce(c.name,'Walk-in') customer,
        (i.posted_at at time zone zone_name)::date issued,i.total_cents amount,
        case when p.id is not null then case when p.transfer_id is null then 'Cash' else 'Verified' end
             when t.decided_at<upper_bound and t.decision='rejected' then 'Rejected'
             when t.reference is not null then 'Pending' else 'Unpaid' end status,
        t.reference
      from salon.invoices i left join salon.customers c on c.id=i.customer_id
      left join salon.payments p on p.invoice_id=i.id and p.posted_at<upper_bound
      left join lateral (
        select reference,decided_at,decision from salon.transfers
        where invoice_id=i.id and created_at<upper_bound order by attempt desc limit 1
      ) t on true
      where i.posted_at<upper_bound and (i.posted_at>=lower_bound or p.id is null)
    ) b),'[]'),
    'lines',coalesce((select jsonb_agg(x order by x.posted desc,x.number desc,x.position) from (
      select i.id,i.number,i.cashier,l.position,l.name,it.category,l.provider,l.provider_name,
        l.unit_cents price,l.list_cents list,l.reason,v.quantity,v.credit,
        (v.posted_at at time zone zone_name)::date posted
      from (
        select l.id,l.quantity,i.posted_at,false credit
        from salon.invoices i join salon.invoice_lines l on l.invoice_id=i.id
        where i.posted_at>=lower_bound and i.posted_at<upper_bound
        union all
        select cl.line_id,-cl.quantity,c.posted_at,true
        from salon.credits c join salon.credit_lines cl on cl.credit_id=c.id
        where c.posted_at>=lower_bound and c.posted_at<upper_bound
      ) v join salon.invoice_lines l on l.id=v.id join salon.invoices i on i.id=l.invoice_id
      join salon.catalog_items it on it.id=l.item_id
    ) x),'[]'),
    -- Receipts belong to the payment date. Payouts may be posted long
    -- after the credit. Keep each movement separate from the line items.
    'moves',coalesce((select jsonb_agg(x order by x.posted desc,x.id) from (
      select m.id,(coalesce(p.posted_at,m.posted_at) at time zone zone_name)::date posted,
        m.amount_cents amount,m.account,e.name actor,i.id bill,i.number,i.cashier,
        coalesce(t.bank_entry,case when d.confirmed_at<upper_bound then d.bank_entry end) statement,
        coalesce(t.reference,d.slip) reference,ex.id expense,ec.name category,
        staff.name recorded_by,ex.evidence is not null attached,
        case when m.payment_id is not null then 'Payment' when m.credit_id is not null then 'Refund'
          when m.expense_id is not null then 'Expense' when m.reverses is not null then 'Reversal'
          when m.variance_id is not null then 'Variance' else 'Deposit' end kind
      from salon.money_moves m join salon.employees e on e.id=m.actor
      left join salon.payments p on p.id=m.payment_id
      left join salon.transfers t on t.id=p.transfer_id
      left join salon.credits cr on cr.id=m.credit_id
      left join salon.invoices i on i.id=coalesce(p.invoice_id,cr.invoice_id)
      left join salon.money_moves original on original.id=m.reverses
      left join salon.expenses ex on ex.id=coalesce(m.expense_id,original.expense_id)
      left join salon.employees staff on staff.id=ex.actor
      left join salon.expense_categories ec on ec.id=ex.category_id
      left join salon.deposits d on d.id=m.deposit_id
      where m.account<>'transit' and (
        (m.payment_id is null and m.posted_at>=lower_bound and m.posted_at<upper_bound)
        or (p.posted_at>=lower_bound and p.posted_at<upper_bound))
    ) x),'[]'),
    'prior_spend',(select coalesce(-sum(amount_cents),0) from salon.money_moves
      where monthly and (expense_id is not null or reverses is not null)
      and posted_at>=(first_day-interval '1 month') at time zone zone_name and posted_at<lower_bound),
    'drawers',coalesce((select jsonb_agg(salon.drawer_summary(id) order by business_date)
      from salon.drawer_sessions where business_date between first_day and last_day),'[]'),
    'bank_opening',(select amount_cents from salon.bank_opening)+
      (select coalesce(sum(amount_cents),0) from salon.money_moves where account='bank' and posted_at<lower_bound),
    'transit',coalesce((select jsonb_agg(x order by x.sent) from (
      select slip,amount_cents amount,(dispatched_at at time zone zone_name)::date sent
      from salon.deposits where dispatched_at<upper_bound and (confirmed_at is null or confirmed_at>=upper_bound)
    ) x),'[]'),
    'visits',coalesce((select jsonb_agg(x order by x.starts_at) from (
      select a.id,a.starts_at,a.status,c.name customer,
        jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'service',it.name) order by s.during) team
      from salon.appointments a join salon.customers c on a.customer_id=c.id
      join salon.appointment_slots s on s.appointment_id=a.id
      join salon.employees e on e.id=s.employee_id join salon.catalog_items it on it.id=s.item_id
      where a.starts_at>=lower_bound and a.starts_at<upper_bound
      group by a.id,c.name
    ) x),'[]'),
    'products',coalesce((select jsonb_agg(x order by x.code) from (
      select it.code,it.name,it.low_stock,
        coalesce(sum(m.units) filter(where m.posted_at<lower_bound or m.kind='opening'),0) opening,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='receipt'),0) received,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.credit_id is not null),0) returned,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='adjustment' and m.credit_id is null),0) adjusted,
        coalesce(-sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='sale'),0) sold,
        sum(m.units) closing
      from salon.catalog_items it join salon.stock_moves m on m.item_id=it.id
      where it.kind='product' and m.posted_at<upper_bound group by it.id
    ) x),'[]')
  );
end $$;
reset role;

create function public.owner_report(day text,monthly boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.owner_report($1,$2)
$$;
revoke all on function public.owner_report(text,boolean),salon.owner_report(text,boolean) from public,anon;
grant execute on function public.owner_report(text,boolean),salon.owner_report(text,boolean) to authenticated;
commit;
