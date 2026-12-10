-- Bind card receipts to a selected deal. Legacy/unassigned payments remain available
-- for explicit matching; no business amounts or historical receipts are backfilled.
alter table public.dmcrm_card_payments add column opportunity_id uuid,
  add foreign key(org_id,opportunity_id) references public.dmcrm_opportunities(org_id,id);
alter table public.dmcrm_money_entries add column card_payment_id uuid unique references public.dmcrm_card_payments(id),
  add column card_adjustment_of uuid references public.dmcrm_money_entries(id),
  add column card_adjustment_type text check(card_adjustment_type in ('refund','dispute','dispute_release'));
create unique index dmcrm_card_adjustment_reference on public.dmcrm_money_entries(org_id,card_adjustment_type,reference) where card_adjustment_of is not null;
create index dmcrm_card_deal on public.dmcrm_card_payments(org_id,opportunity_id) where opportunity_id is not null;

alter function public.dmcrm_reserve_card_payment(uuid,uuid,jsonb) rename to dmcrm_reserve_card_payment_unlinked;
revoke all on function public.dmcrm_reserve_card_payment_unlinked(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_reserve_card_payment(p_org uuid,p_actor uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  oid uuid := (p_data->>'opportunity_id')::uuid;
  payment_id uuid := (p_data->>'id')::uuid;
  existing boolean;
  r dmcrm_card_payments%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(payment_id::text,4701));
  select exists(select 1 from dmcrm_card_payments where id=payment_id) into existing;
  perform dmcrm_reserve_card_payment_unlinked(p_org,p_actor,p_data);
  select * into strict r from dmcrm_card_payments where id=payment_id and org_id=p_org for update;
  if existing and r.opportunity_id is distinct from oid then raise exception 'payment_retry_conflict'; end if;
  if oid is not null and not existing then
    if not exists(select 1 from dmcrm_opportunities o join dmcrm_staff st on st.org_id=o.org_id and st.user_id=p_actor and st.active
      where o.id=oid and o.org_id=p_org and (st.role<>'sales' or o.assigned_to=st.id)
      and (r.inventory_id is null or o.inventory_id is null or o.inventory_id=r.inventory_id)) then raise exception 'payment_deal_mismatch'; end if;
    update dmcrm_card_payments set opportunity_id=oid where id=payment_id returning * into r;
  end if;
  return to_jsonb(r);
end $$;
revoke all on function public.dmcrm_reserve_card_payment(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_reserve_card_payment(uuid,uuid,jsonb) to service_role;

create table public.dmcrm_manual_card_matches (
  payment_id uuid primary key references public.dmcrm_card_payments(id),receipt_id uuid not null unique references public.dmcrm_money_entries(id),
  org_id uuid not null references public.dmcrm_orgs(id)
);

-- Applied receipts reference a verified live payment. Replayed payment and plan
-- notifications cannot post it twice. Unmatched/manual receipts require review.
create function public.dmcrm_post_linked_card(p_id uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare p dmcrm_card_payments%rowtype; s dmcrm_sales%rowtype; plan dmcrm_money_plans%rowtype; actor uuid;
begin
  select * into p from dmcrm_card_payments where id=p_id;
  if p.status is distinct from 'paid' or p.livemode is distinct from true or p.opportunity_id is null then return; end if;
  select * into s from dmcrm_sales where org_id=p.org_id and opportunity_id=p.opportunity_id and status='sold';
  if s.id is null then return; end if;
  select * into plan from dmcrm_money_plans where org_id=p.org_id and id=s.id for update;
  if exists(select 1 from dmcrm_manual_card_matches where payment_id=p_id) or exists(select 1 from dmcrm_money_entries where card_payment_id=p_id) then return; end if;
  if not p_force and exists(select 1 from dmcrm_money_entries e where e.sale_id=s.id and e.kind='customer'
    and e.method='Card' and e.card_payment_id is null and e.reversal_of is null
    and not exists(select 1 from dmcrm_money_entries x where x.reversal_of=e.id)) then return; end if;
  select user_id into actor from dmcrm_staff where id=p.employee_id and org_id=p.org_id;
  insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by,card_payment_id)
    values(gen_random_uuid(),p.org_id,s.id,'customer',p.amount_cents/100.0,(p.paid_at at time zone 'America/New_York')::date,'Card',
      p.id::text,'Verified card payment',coalesce(actor,plan.updated_by),p.id) on conflict(card_payment_id) do nothing;
  if found then update dmcrm_money_plans set revision=revision+1,updated_at=now() where id=plan.id; end if;
end $$;
revoke all on function public.dmcrm_post_linked_card(uuid,boolean) from public,anon,authenticated,service_role;
create function public.dmcrm_card_receipt_trigger() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.replacement_id is not null and old.replacement_id is null and new.opportunity_id is not null then
    update dmcrm_card_payments set opportunity_id=new.opportunity_id where id=new.replacement_id;
  end if;
  if new.status='paid' and new.livemode then perform dmcrm_post_linked_card(new.id); end if;
  return new;
end $$;
create trigger dmcrm_card_receipt after update of status,opportunity_id,replacement_id on public.dmcrm_card_payments for each row execute function public.dmcrm_card_receipt_trigger();
create function public.dmcrm_plan_card_receipts() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare p uuid;
begin
  for p in select c.id from dmcrm_card_payments c join dmcrm_sales s on s.org_id=c.org_id and s.opportunity_id=c.opportunity_id
    where s.id=new.id and c.livemode and c.status='paid' order by c.id loop perform dmcrm_post_linked_card(p); end loop;
  return new;
end $$;
create trigger dmcrm_plan_card_receipts after insert on public.dmcrm_money_plans for each row execute function public.dmcrm_plan_card_receipts();

-- Explicit cash closing and check clearing are separate from printing a check.
create table public.dmcrm_cash_closes (
  id uuid primary key, org_id uuid not null, account_id uuid not null, as_of date not null,
  bank_cents bigint not null, committed_cents bigint not null check(committed_cents>=0), reserve_cents bigint not null check(reserve_cents>=0),
  note text not null, created_by uuid not null, created_at timestamptz not null default now(),
  foreign key(org_id,account_id) references public.dmcrm_check_accounts(org_id,id)
);
create index dmcrm_cash_closes_latest on public.dmcrm_cash_closes(org_id,account_id,as_of desc,created_at desc);
alter table public.dmcrm_checks add column cleared_on date, add column bank_reference text,
  add column linked_stock uuid, add column obligation text,
  add foreign key (org_id,linked_stock) references public.dmcrm_inventory(org_id,id),
  add check(cleared_on is null or (status='printed' and cleared_on>=check_date and length(btrim(bank_reference))>0));
create table public.dmcrm_office_events (
  id uuid primary key, org_id uuid not null references public.dmcrm_orgs(id), actor uuid not null, payload jsonb not null,
  created_at timestamptz not null default now()
);
create table public.dmcrm_payroll_entries (
  id uuid primary key, org_id uuid not null, staff_id uuid not null, paid_on date not null, kind text not null,
  amount_cents bigint not null, commission_id uuid, check_id uuid references public.dmcrm_checks(id),
  reference text not null, note text not null default '', created_at timestamptz not null default now(),
  foreign key(org_id,staff_id) references public.dmcrm_staff(org_id,id),
  reversal_of uuid unique references public.dmcrm_payroll_entries(id),
  check(kind in('commission','opening','draw','bonus','draw_recovery','correction')),
  check(kind in('correction','draw_recovery') or amount_cents>=0),
  check(kind<>'draw_recovery' or amount_cents<0)
);
create index dmcrm_payroll_period on public.dmcrm_payroll_entries(org_id,paid_on,staff_id);
-- Preserve known prior totals as opening balances, separately from dated payments.
insert into public.dmcrm_payroll_entries(id,org_id,staff_id,paid_on,kind,amount_cents,commission_id,reference,note)
  select gen_random_uuid(),org_id,staff_id,paid_on,'opening',round(paid_amount*100)::bigint,id,'Legacy balance','Cumulative paid balance before dated payroll records.'
  from public.dmcrm_commissions where paid_amount>0 and paid_on is not null;
alter table public.dmcrm_cash_closes enable row level security;
alter table public.dmcrm_office_events enable row level security;
alter table public.dmcrm_payroll_entries enable row level security;
revoke all on public.dmcrm_cash_closes,public.dmcrm_office_events,public.dmcrm_payroll_entries from public,anon,authenticated,service_role;
grant select on public.dmcrm_cash_closes,public.dmcrm_office_events,public.dmcrm_payroll_entries to service_role;

create table public.dmcrm_funding_settlements (
  id uuid primary key, org_id uuid not null, sale_id uuid not null, as_of date not null,
  principal_cents bigint not null check(principal_cents>=0),reserve_cents bigint not null check(reserve_cents>=0),
  fees_cents bigint not null check(fees_cents>=0),received_cents bigint not null,
  reference text not null,note text not null,created_at timestamptz not null default now(), created_by uuid not null,
  foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id), unique(org_id,sale_id,reference)
);
alter table public.dmcrm_funding_settlements enable row level security;
revoke all on public.dmcrm_funding_settlements from public,anon,authenticated,service_role;
grant select on public.dmcrm_funding_settlements to service_role;
create table public.dmcrm_bank_deposits (
  id uuid primary key, org_id uuid not null, account_id uuid not null, deposited_on date not null,
  statement_cents bigint not null, fees_cents bigint not null check(fees_cents>=0), gross_cents bigint not null, reversed_on date,
  reference text not null, note text not null, created_by uuid not null, created_at timestamptz not null default now(),
  unique(org_id,account_id,reference), foreign key(org_id,account_id) references public.dmcrm_check_accounts(org_id,id)
);
create table public.dmcrm_bank_deposit_items (
  receipt_id uuid not null references public.dmcrm_money_entries(id), deposit_id uuid not null references public.dmcrm_bank_deposits(id),
  released_on date, org_id uuid not null references public.dmcrm_orgs(id),primary key(deposit_id,receipt_id)
);
create unique index dmcrm_current_bank_match on public.dmcrm_bank_deposit_items(receipt_id) where released_on is null;
alter table public.dmcrm_bank_deposits enable row level security;
alter table public.dmcrm_bank_deposit_items enable row level security;
revoke all on public.dmcrm_bank_deposits,public.dmcrm_bank_deposit_items from public,anon,authenticated,service_role;
grant select on public.dmcrm_bank_deposits,public.dmcrm_bank_deposit_items to service_role;
create function public.dmcrm_office_command(p_org uuid,p_actor uuid,p_data jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  staff dmcrm_staff%rowtype; sale dmcrm_sales%rowtype; card dmcrm_card_payments%rowtype; ch dmcrm_checks%rowtype;
  c dmcrm_commissions%rowtype; receipt dmcrm_money_entries%rowtype; previous dmcrm_office_events%rowtype; earning dmcrm_payroll_entries%rowtype;
  act text:=p_data->>'action'; req uuid:=(p_data->>'id')::uuid; dat date:=(p_data->>'date')::date;
  amt bigint:=(p_data->>'amount_cents')::bigint; kind text:=p_data->>'kind'; ref text:=trim(coalesce(p_data->>'reference',''));
  note text:=trim(coalesce(p_data->>'note','')); saleid uuid:=(p_data->>'sale_id')::uuid;
  today date:=(now() at time zone 'America/New_York')::date;
begin
  select s.* into staff from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.role=s.role
    where s.org_id=p_org and s.user_id=p_actor and s.active and m.active;
  if staff.role is null or staff.role not in('owner','manager') or (act in('cash_close','check_match','payroll','bank_deposit','undo_office_entry') and staff.role<>'owner') then raise exception 'office access denied' using errcode='42501'; end if;
  if req is null or dat>today or length(ref)>250 or length(note)>500 then raise exception 'Invalid office entry'; end if;
  perform pg_advisory_xact_lock(hashtextextended(req::text,5201));
  select * into previous from dmcrm_office_events where id=req;
  if found then
    if previous.org_id=p_org and previous.actor=p_actor and previous.payload=p_data then return; end if;
    raise exception 'Office request already used with different details';
  end if;
  if act='match_card' then
    select * into card from dmcrm_card_payments where id=(p_data->>'payment_id')::uuid and org_id=p_org and status='paid' and livemode for update;
    select * into sale from dmcrm_sales where id=saleid and org_id=p_org and status='sold' for update;
    if card.id is null or sale.id is null or (card.opportunity_id is not null and card.opportunity_id<>sale.opportunity_id)
      or exists(select 1 from dmcrm_money_entries where card_payment_id=card.id) then raise exception 'Payment or sale unavailable for matching'; end if;
    if not exists(select 1 from dmcrm_money_plans where id=sale.id and org_id=p_org) then raise exception 'Review expected funds on the sale first'; end if;
    if length(note)<3 then raise exception 'Enter a matching reason'; end if;
    -- A manually recorded receipt represents the same money. Attach the evidence in
    -- a separate mapping instead of editing the immutable original or crediting twice.
    if p_data->>'existing_receipt_id' is not null then
      select * into receipt from dmcrm_money_entries e where e.id=(p_data->>'existing_receipt_id')::uuid
        and e.sale_id=sale.id and e.org_id=p_org and e.kind='customer' and e.method='Card' and e.reversal_of is null
        and e.card_payment_id is null and e.amount*100=card.amount_cents
        and not exists(select 1 from dmcrm_money_entries x where x.reversal_of=e.id) for update;
      if receipt.id is null then raise exception 'Select a matching active card receipt'; end if;
      insert into dmcrm_manual_card_matches(payment_id,receipt_id,org_id) values(card.id,receipt.id,p_org);
    elsif exists(select 1 from dmcrm_manual_card_matches where payment_id=card.id) then raise exception 'Payment already matched'; end if;
    update dmcrm_card_payments set opportunity_id=sale.opportunity_id where id=card.id;
    if receipt.id is null then perform dmcrm_post_linked_card(card.id,true); end if;
  elsif act='funding_settlement' then
    select * into sale from dmcrm_sales where org_id=p_org and id=saleid and status='sold' for update;
    if sale.id is null or sale.revision is distinct from (p_data->>'revision')::int or dat is null or dat<sale.sold_on or length(ref)<3 or
      (jsonb_typeof(sale.snapshot->'quote'->'values') is distinct from 'object' or coalesce(sale.snapshot->'quote'->'values'->>'mode','finance')='cash') then raise exception 'Refresh and choose a financed sold deal with the correct settlement date'; end if;
    if not exists(select 1 from dmcrm_money_plans where org_id=p_org and id=saleid for update) then raise exception 'Review expected funds for the sale first'; end if;
    select coalesce(sum((case when reversal_of is null then 1 else -1 end)*amount*100),0)::bigint into amt
      from dmcrm_money_entries e where e.sale_id=saleid and e.org_id=p_org and e.kind='lender' and e.received_on<=dat;
    if amt<=0 then raise exception 'Record the actual lender receipt first'; end if;
    if amt<>(p_data->>'principal_cents')::bigint+(p_data->>'reserve_cents')::bigint-(p_data->>'fees_cents')::bigint and length(note)<3 then raise exception 'Explain the funding variance'; end if;
    insert into dmcrm_funding_settlements(id,org_id,sale_id,as_of,principal_cents,reserve_cents,fees_cents,received_cents,reference,note,created_by)
      values(req,p_org,saleid,dat,(p_data->>'principal_cents')::bigint,(p_data->>'reserve_cents')::bigint,(p_data->>'fees_cents')::bigint,amt,ref,note,p_actor);
    perform dmcrm_command(p_org,p_actor,jsonb_build_object('type','save_accounting','sale_id',sale.id,'revision',sale.revision,
      'accounting',sale.accounting||jsonb_build_object('finance_reserve_source','confirmed','finance_reserve',(p_data->>'reserve_cents')::numeric/100,'lender_fees',(p_data->>'fees_cents')::numeric/100),
      'commissions',coalesce((select jsonb_agg(to_jsonb(entry)) from dmcrm_commissions entry where entry.sale_id=sale.id and entry.org_id=p_org),'[]'::jsonb)));
    update dmcrm_money_plans set expected_lender=((p_data->>'principal_cents')::bigint+(p_data->>'reserve_cents')::bigint-(p_data->>'fees_cents')::bigint)/100.0,
      revision=revision+1,updated_at=now(),updated_by=p_actor where org_id=p_org and id=saleid;
    if amt=(p_data->>'principal_cents')::bigint+(p_data->>'reserve_cents')::bigint-(p_data->>'fees_cents')::bigint then
      insert into dmcrm_deal_progress(id,org_id,stage,funding,funded_on) values(sale.opportunity_id,p_org,'delivery','funded',dat::text)
        on conflict(id) do update set funding='funded',funded_on=excluded.funded_on,revision=dmcrm_deal_progress.revision+1,updated_at=now();
    end if;
  elsif act='card_adjustment' then
    select * into receipt from dmcrm_money_entries e where e.id=(p_data->>'receipt_id')::uuid and e.org_id=p_org and
      (e.card_payment_id is not null or exists(select 1 from dmcrm_manual_card_matches mm where mm.receipt_id=e.id)) for update;
    if receipt.id is null or dat is null or dat<receipt.received_on or amt is null or amt<=0 or length(ref)<3 or length(note)<3 or
      kind is null or kind not in('refund','dispute','dispute_release') then raise exception 'Review payment adjustment details'; end if;
    if exists(select 1 from dmcrm_money_entries where reversal_of=receipt.id) then raise exception 'Receipt is already reversed'; end if;
    if kind='dispute_release' then
      if amt>(select coalesce(sum(case card_adjustment_type when 'dispute' then amount when 'dispute_release' then -amount else 0 end)*100,0)
        from dmcrm_money_entries where card_adjustment_of=receipt.id) then raise exception 'Release exceeds disputed funds'; end if;
    elsif amt>receipt.amount*100+(select coalesce(sum(case when card_adjustment_type='dispute_release' then amount else -amount end)*100,0)
      from dmcrm_money_entries where card_adjustment_of=receipt.id) then raise exception 'Adjustment exceeds remaining payment'; end if;
    insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by,card_adjustment_of,card_adjustment_type)
      values(req,p_org,receipt.sale_id,'customer',amt/100.0,dat,'Card',ref,note,p_actor,receipt.id,kind);
    update dmcrm_money_plans set revision=revision+1,updated_at=now(),updated_by=p_actor where id=receipt.sale_id;
  elsif act='undo_office_entry' then
    if dat is null or length(note)<3 then raise exception 'Enter a date and reason for this correction'; end if;
    if kind='payroll' then
      select * into earning from dmcrm_payroll_entries where id=(p_data->>'original_id')::uuid and org_id=p_org for update;
      if earning.id is null or dat<earning.paid_on or earning.kind in('opening','correction') or exists(select 1 from dmcrm_payroll_entries where reversal_of=earning.id) then raise exception 'Select an unreversed dated payroll entry'; end if;
      if earning.commission_id is not null then
        perform set_config('dmcrm.posting_payroll',earning.commission_id::text,true);
        update dmcrm_commissions set paid_amount=paid_amount-earning.amount_cents/100.0 where id=earning.commission_id and org_id=p_org
          and paid_amount>=earning.amount_cents/100.0 returning * into c;
        if c.id is null then raise exception 'Review the original commission payment'; end if;
        update dmcrm_sales set revision=revision+1 where id=c.sale_id;
      end if;
      insert into dmcrm_payroll_entries(id,org_id,staff_id,paid_on,kind,amount_cents,commission_id,check_id,reference,note,reversal_of)
        values(req,p_org,earning.staff_id,dat,'correction',-earning.amount_cents,earning.commission_id,earning.check_id,earning.reference,note,earning.id);
    elsif kind='bank_deposit' then
      update dmcrm_bank_deposits set reversed_on=dat where org_id=p_org and id=(p_data->>'original_id')::uuid and reversed_on is null and deposited_on<=dat;
      if not found then raise exception 'Select an active bank deposit'; end if;
      update dmcrm_bank_deposit_items set released_on=dat where deposit_id=(p_data->>'original_id')::uuid and org_id=p_org;
    else raise exception 'Select a payroll or bank entry'; end if;
  elsif act='bank_deposit' then
    if dat is null or length(ref)<1 or not exists(select 1 from dmcrm_check_accounts where id=(p_data->>'account_id')::uuid and org_id=p_org) or
      jsonb_typeof(p_data->'receipts') is distinct from 'array' or jsonb_array_length(p_data->'receipts') not between 1 and 100 then raise exception 'Select a bank account and its receipt lines'; end if;
    perform 1 from dmcrm_money_entries e where e.org_id=p_org and e.id in(select value::uuid from jsonb_array_elements_text(p_data->'receipts')) order by e.id for update;
    if (select count(*) from dmcrm_money_entries e where e.org_id=p_org and e.received_on<=dat and e.id in(select value::uuid from jsonb_array_elements_text(p_data->'receipts')))
      <>jsonb_array_length(p_data->'receipts') then raise exception 'Check receipt dates and selection'; end if;
    select round(sum(e.amount*100*(case when e.reversal_of is not null or e.card_adjustment_type in('refund','dispute') or e.store_return_id is not null then -1 else 1 end)))::bigint into amt
      from dmcrm_money_entries e where e.org_id=p_org and e.id in(select value::uuid from jsonb_array_elements_text(p_data->'receipts'));
    if amt-(p_data->>'fees_cents')::bigint<>(p_data->>'statement_cents')::bigint and length(note)<3 then raise exception 'Explain the bank deposit variance'; end if;
    insert into dmcrm_bank_deposits(id,org_id,account_id,deposited_on,statement_cents,fees_cents,gross_cents,reference,note,created_by)
      values(req,p_org,(p_data->>'account_id')::uuid,dat,(p_data->>'statement_cents')::bigint,(p_data->>'fees_cents')::bigint,amt,ref,note,p_actor);
    insert into dmcrm_bank_deposit_items(receipt_id,deposit_id,org_id) select value::uuid,req,p_org from jsonb_array_elements_text(p_data->'receipts');
  elsif act='cash_close' then
    if dat is null or not exists(select 1 from dmcrm_check_accounts where id=(p_data->>'account_id')::uuid and org_id=p_org)
      or length(ref)<1 then raise exception 'Select an account, date and statement reference'; end if;
    insert into dmcrm_cash_closes(id,org_id,account_id,as_of,bank_cents,committed_cents,reserve_cents,note,created_by)
      values(req,p_org,(p_data->>'account_id')::uuid,dat,(p_data->>'bank_cents')::bigint,(p_data->>'committed_cents')::bigint,(p_data->>'reserve_cents')::bigint,ref,p_actor);
  elsif act='check_match' then
    select * into ch from dmcrm_checks where id=(p_data->>'check_id')::uuid and org_id=p_org for update;
    if ch.id is null or ch.status='voided' or ch.revision<>(p_data->>'revision')::int then raise exception 'Refresh and select the current check'; end if;
    if dat is not null and (ch.status<>'printed' or dat<ch.check_date or length(ref)<1) then raise exception 'Confirm printed check, date and statement reference'; end if;
    if ch.cleared_on is not null and dat is null and length(note)<3 then raise exception 'Enter the reason for reversing check clearance'; end if;
    update dmcrm_checks set cleared_on=dat,bank_reference=ref,linked_stock=(p_data->>'inventory_id')::uuid,obligation=note,revision=revision+1 where id=ch.id;
  elsif act='payroll' then
    if dat is null or amt is null or amt<=0 or length(ref)<1 then raise exception 'Enter payment date, amount and reference'; end if;
    if not exists(select 1 from dmcrm_staff where id=(p_data->>'staff_id')::uuid and org_id=p_org) then raise exception 'Unknown employee'; end if;
    if p_data->>'check_id' is not null then
      select * into ch from dmcrm_checks where id=(p_data->>'check_id')::uuid and org_id=p_org and status<>'voided' for update;
      if ch.id is null then raise exception 'Select an active company check'; end if;
      if kind<>'draw_recovery' and (select coalesce(sum(amount_cents),0) from dmcrm_payroll_entries where check_id=ch.id)+amt>ch.amount_cents then raise exception 'Payroll allocation exceeds check amount'; end if;
    end if;
    if kind='commission' then
      select * into c from dmcrm_commissions where id=(p_data->>'commission_id')::uuid and org_id=p_org and staff_id=(p_data->>'staff_id')::uuid for update;
      if c.id is null or c.pending or c.amount*100-c.paid_amount*100<amt or not exists(select 1 from dmcrm_sales where id=c.sale_id and status='sold') then raise exception 'Commission amount is unavailable'; end if;
      perform set_config('dmcrm.posting_payroll',c.id::text,true);
      update dmcrm_commissions set paid_amount=paid_amount+amt/100.0,paid_on=greatest(paid_on,dat) where id=c.id;
      update dmcrm_sales set revision=revision+1 where id=c.sale_id;
    elsif kind is null or kind not in('bonus','draw','draw_recovery') then raise exception 'Select a payroll category'; end if;
    insert into dmcrm_payroll_entries(id,org_id,staff_id,paid_on,kind,amount_cents,commission_id,check_id,reference,note)
      values(req,p_org,(p_data->>'staff_id')::uuid,dat,kind,case when kind='draw_recovery' then -amt else amt end,c.id,ch.id,ref,note);
  else raise exception 'Unknown office action'; end if;
  insert into dmcrm_office_events(id,org_id,actor,payload) values(req,p_org,p_actor,p_data);
end $$;

alter table public.dmcrm_manual_card_matches enable row level security;
revoke all on public.dmcrm_manual_card_matches from public,anon,authenticated,service_role;
grant select on public.dmcrm_manual_card_matches to service_role;
revoke all on function public.dmcrm_office_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_office_command(uuid,uuid,jsonb) to service_role;

create function public.dmcrm_guard_card_reversal() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.reversal_of is not null and exists(select 1 from dmcrm_money_entries e where e.id=new.reversal_of and
    (e.card_payment_id is not null or e.card_adjustment_of is not null or e.store_deposit_id is not null or e.store_return_id is not null or exists(select 1 from dmcrm_manual_card_matches m where m.receipt_id=e.id)))
    then raise exception 'Use the original deposit to record a return or card adjustment'; end if;
  return new;
end $$;
create trigger dmcrm_guard_card_reversal before insert on public.dmcrm_money_entries for each row execute function public.dmcrm_guard_card_reversal();
-- The existing recap can update cumulative commission payments. Preserve its
-- behaviour and record the signed delta so payroll-period history remains usable.
create function public.dmcrm_legacy_payroll_delta() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare delta bigint; prior numeric:=0;
begin
  if tg_op='UPDATE' then prior:=old.paid_amount; end if;
  delta:=round(100*(new.paid_amount-prior))::bigint;
  if delta<>0 and current_setting('dmcrm.posting_payroll',true) is distinct from new.id::text then
    insert into dmcrm_payroll_entries(id,org_id,staff_id,paid_on,kind,amount_cents,commission_id,reference)
      values(gen_random_uuid(),new.org_id,new.staff_id,coalesce(new.paid_on,(now() at time zone 'America/New_York')::date),
      case when delta>0 then 'commission' else 'correction' end,delta,new.id,'Deal recap adjustment');
  end if;
  return new;
end $$;
create trigger dmcrm_legacy_payroll_delta after insert or update of paid_amount on public.dmcrm_commissions for each row execute function public.dmcrm_legacy_payroll_delta();

-- Keep tender intake and sale creation serialized per opportunity. A verified
-- receipt can exist before management confirms the expected balances.
create function public.dmcrm_lock_deposit_deal() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.opportunity_id is not null then perform pg_advisory_xact_lock(hashtextextended(new.opportunity_id::text,5202)); end if;
  return new;
end $$;
create trigger dmcrm_lock_card_deal before update of status,opportunity_id on public.dmcrm_card_payments for each row execute function public.dmcrm_lock_deposit_deal();
create trigger dmcrm_lock_sale_deal before insert on public.dmcrm_sales for each row execute function public.dmcrm_lock_deposit_deal();
create table public.dmcrm_store_deposits (
  id uuid primary key, org_id uuid not null, opportunity_id uuid not null, staff_id uuid not null,
  received_on date not null, method text not null check(method in ('Cash','Check')),
  amount_cents bigint not null check(amount_cents between 1 and 100000000),reference text not null,
  created_by uuid not null,created_at timestamptz not null default now(),
  foreign key(org_id,opportunity_id) references public.dmcrm_opportunities(org_id,id),
  foreign key(org_id,staff_id) references public.dmcrm_staff(org_id,id)
);
create unique index dmcrm_store_deposit_reference on public.dmcrm_store_deposits(org_id,opportunity_id,method,lower(reference));
create index dmcrm_store_deposits_opportunity on public.dmcrm_store_deposits(org_id,opportunity_id);
alter table public.dmcrm_store_deposits enable row level security;
revoke all on public.dmcrm_store_deposits from public,anon,authenticated,service_role;
grant select on public.dmcrm_store_deposits to service_role;
alter table public.dmcrm_money_entries add column store_deposit_id uuid unique references public.dmcrm_store_deposits(id);
create table public.dmcrm_store_returns (
  id uuid primary key, org_id uuid not null, deposit_id uuid not null references public.dmcrm_store_deposits(id), returned_on date not null,
  amount_cents bigint not null check(amount_cents between 1 and 100000000), reference text not null, note text not null,
  created_by uuid not null,created_at timestamptz not null default now(),unique(deposit_id,reference)
);
alter table public.dmcrm_store_returns enable row level security;
revoke all on public.dmcrm_store_returns from public,anon,authenticated,service_role;
grant select on public.dmcrm_store_returns to service_role;
alter table public.dmcrm_money_entries add column store_return_id uuid unique references public.dmcrm_store_returns(id);
create function public.dmcrm_post_store_deposit(p_id uuid) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare deposit dmcrm_store_deposits%rowtype; sale dmcrm_sales%rowtype;
begin
  select * into strict deposit from dmcrm_store_deposits where id=p_id;
  select * into sale from dmcrm_sales where org_id=deposit.org_id and opportunity_id=deposit.opportunity_id and status='sold';
  if sale.id is null then return; end if;
  insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by,store_deposit_id)
    values(gen_random_uuid(),deposit.org_id,sale.id,'customer',deposit.amount_cents/100.0,deposit.received_on,deposit.method,deposit.reference,'Deposit collected on this deal',deposit.created_by,p_id)
    on conflict(store_deposit_id) do nothing;
  if found then update dmcrm_money_plans set revision=revision+1,updated_at=now() where id=sale.id; end if;
  -- A former sale retains its audit history. An unwind leaves its cash on account.
  if not exists(select 1 from dmcrm_money_entries where sale_id=sale.id and store_deposit_id=p_id) then return; end if;
  insert into dmcrm_money_entries(id,org_id,sale_id,kind,amount,received_on,method,reference,notes,created_by,store_return_id)
    select gen_random_uuid(),deposit.org_id,sale.id,'customer',r.amount_cents/100.0,r.returned_on,deposit.method,r.reference,r.note,r.created_by,r.id
    from dmcrm_store_returns r where r.org_id=deposit.org_id and r.deposit_id=p_id on conflict(store_return_id) do nothing;
  if found then update dmcrm_money_plans set revision=revision+1,updated_at=now() where id=sale.id; end if;
end $$;
revoke all on function public.dmcrm_post_store_deposit(uuid) from public,anon,authenticated,service_role;
create function public.dmcrm_sale_deposits() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare p uuid;
begin
  if new.status<>'sold' then return new; end if;
  for p in select id from dmcrm_store_deposits where org_id=new.org_id and opportunity_id=new.opportunity_id order by id loop
    perform dmcrm_post_store_deposit(p); end loop;
  for p in select id from dmcrm_card_payments where org_id=new.org_id and opportunity_id=new.opportunity_id and status='paid' and livemode order by id loop
    perform dmcrm_post_linked_card(p); end loop;
  return new;
end $$;
create trigger dmcrm_sale_deposits after insert on public.dmcrm_sales for each row execute function public.dmcrm_sale_deposits();
create function public.dmcrm_collect_store_deposit(p_org uuid,p_actor uuid,p_data jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare st dmcrm_staff%rowtype; o dmcrm_opportunities%rowtype; deposit dmcrm_store_deposits%rowtype;
  oid uuid:=(p_data->>'opportunity_id')::uuid; rid uuid:=(p_data->>'id')::uuid;
  dat date:=(p_data->>'date')::date; ref text:=btrim(coalesce(p_data->>'reference','')); amt bigint:=(p_data->>'amount_cents')::bigint;
begin
  select s.* into st from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.role=s.role
    where s.org_id=p_org and s.user_id=p_actor and s.active and m.active;
  select * into o from dmcrm_opportunities where org_id=p_org and id=oid;
  if st.id is null or o.id is null or st.role not in('owner','manager','finance','sales') or (st.role='sales' and o.assigned_to is distinct from st.id)
    then raise exception 'Deal deposit access denied' using errcode='42501'; end if;
  if dat is null or dat>(now() at time zone 'America/New_York')::date or length(ref) not between 1 and 250 then raise exception 'Review receipt date and reference'; end if;
  perform pg_advisory_xact_lock(hashtextextended(oid::text,5202));
  insert into dmcrm_store_deposits(id,org_id,opportunity_id,staff_id,received_on,method,amount_cents,reference,created_by)
    values(rid,p_org,oid,st.id,dat,p_data->>'method',amt,ref,p_actor) on conflict(id) do nothing;
  select * into strict deposit from dmcrm_store_deposits where id=rid;
  if (deposit.org_id,deposit.opportunity_id,deposit.staff_id,deposit.received_on,deposit.method,deposit.amount_cents,deposit.reference)
    is distinct from (p_org,oid,st.id,dat,p_data->>'method',amt,ref) then raise exception 'Receipt request already used with different details'; end if;
  perform dmcrm_post_store_deposit(rid);
  return rid;
end $$;
revoke all on function public.dmcrm_collect_store_deposit(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_collect_store_deposit(uuid,uuid,jsonb) to service_role;
create function public.dmcrm_return_store_deposit(p_org uuid,p_actor uuid,p_data jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare d dmcrm_store_deposits%rowtype; old_return dmcrm_store_returns%rowtype; rid uuid:=(p_data->>'id')::uuid;
  amt bigint:=(p_data->>'amount_cents')::bigint; dat date:=(p_data->>'date')::date; ref text:=trim(p_data->>'reference'); reason text:=trim(p_data->>'note');
begin
  if not exists(select 1 from dmcrm_staff s join dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.role=s.role
    where s.org_id=p_org and s.user_id=p_actor and s.active and m.active and s.role in('owner','manager'))
    then raise exception 'Manager access required' using errcode='42501'; end if;
  select * into d from dmcrm_store_deposits where org_id=p_org and opportunity_id=(p_data->>'opportunity_id')::uuid and id=(p_data->>'deposit_id')::uuid;
  if d.id is null or dat is null or dat<d.received_on or dat>(now() at time zone 'America/New_York')::date or ref is null or length(ref) not between 1 and 250 or reason is null or length(reason) not between 3 and 500 then raise exception 'Review return details'; end if;
  perform pg_advisory_xact_lock(hashtextextended(d.opportunity_id::text,5202));
  select * into old_return from dmcrm_store_returns where id=rid;
  if found then
    if (old_return.org_id,old_return.deposit_id,old_return.created_by,old_return.amount_cents,old_return.returned_on,old_return.reference,old_return.note)
      is distinct from (p_org,d.id,p_actor,amt,dat,ref,reason) then raise exception 'Receipt request already used with different details'; end if;
    return rid;
  end if;
  if amt is null or amt<=0 or amt>d.amount_cents-(select coalesce(sum(amount_cents),0) from dmcrm_store_returns where deposit_id=d.id) then raise exception 'Return exceeds money held'; end if;
  insert into dmcrm_store_returns(id,org_id,deposit_id,returned_on,amount_cents,reference,note,created_by) values(rid,p_org,d.id,dat,amt,ref,reason,p_actor);
  perform dmcrm_post_store_deposit(d.id);
  return rid;
end $$;
revoke all on function public.dmcrm_return_store_deposit(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_return_store_deposit(uuid,uuid,jsonb) to service_role;
create function public.dmcrm_deal_deposit_history(p_org uuid,p_actor uuid,p_opportunity uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not exists(select 1 from dmcrm_opportunities o join dmcrm_staff st on st.org_id=o.org_id and st.user_id=p_actor and st.active
    join dmcrm_members m on m.org_id=st.org_id and m.user_id=st.user_id and m.active and m.role=st.role where o.org_id=p_org and o.id=p_opportunity
    and (st.role in('owner','manager','finance') or st.role='sales' and st.id=o.assigned_to)) then raise exception 'Deal deposit access denied' using errcode='42501'; end if;
  with tenders as (
    select id,'Card'::text method,(paid_at at time zone 'America/New_York')::date received_on,amount_cents,id::text reference
      from dmcrm_card_payments where org_id=p_org and opportunity_id=p_opportunity and status='paid' and livemode
    union all select id,method,received_on,amount_cents,reference from dmcrm_store_deposits where org_id=p_org and opportunity_id=p_opportunity
  ), projected as (
    select t.*,receipt.id receipt_id,case when sale.status='sold' then 'Applied' when sale.status='unwound' then 'Held after unwind' else 'On account' end as status,
      t.amount_cents-coalesce((select sum(sr.amount_cents) from dmcrm_store_returns sr where sr.deposit_id=t.id),0)+coalesce((select sum((case when a.card_adjustment_type='dispute_release' then 1 else -1 end)*100*a.amount)
        from dmcrm_money_entries a where a.card_adjustment_of=receipt.id or a.reversal_of=receipt.id),0) as net_cents
    from tenders t left join dmcrm_manual_card_matches m on m.payment_id=t.id and m.org_id=p_org
      left join dmcrm_money_entries receipt on receipt.org_id=p_org and (receipt.card_payment_id=t.id or receipt.store_deposit_id=t.id or receipt.id=m.receipt_id)
      left join dmcrm_sales sale on sale.id=receipt.sale_id and sale.org_id=p_org)
  , all_receipts as (
    select * from projected
    union all
    select e.id,e.method,e.received_on,round(e.amount*100)::bigint,e.reference,e.id,'Applied'::text,
      (case when exists(select 1 from dmcrm_money_entries x where x.reversal_of=e.id) then 0 else round(e.amount*100) end)
      from dmcrm_money_entries e join dmcrm_sales sale on sale.id=e.sale_id and sale.org_id=e.org_id
      where sale.org_id=p_org and sale.opportunity_id=p_opportunity and sale.status='sold' and e.kind='customer' and
        e.reversal_of is null and e.card_adjustment_of is null and e.store_return_id is null and not exists(select 1 from projected p where p.receipt_id=e.id))
  select coalesce(jsonb_agg(to_jsonb(p) order by p.received_on desc,p.id),'[]'::jsonb) into result from all_receipts p;
  return result;
end $$;
revoke all on function public.dmcrm_deal_deposit_history(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.dmcrm_deal_deposit_history(uuid,uuid,uuid) to service_role;
