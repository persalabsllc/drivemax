-- Every pre-existing authorization keeps exactly the due-date authority signed.
alter table public.dmcrm_collection_cards add column authorization_version text not null default 'scheduled_v1'
 check(authorization_version in ('scheduled_v1','easy_pay_v2'));
alter table public.dmcrm_collection_card_attempts add column attempt_on date, add column retry_after timestamptz,
 add column stop_authority boolean not null default false, add column ledger_key text check(ledger_key ~ '^[0-9a-f]{64}$');
update public.dmcrm_collection_card_attempts set attempt_on=due_on;
alter table public.dmcrm_collection_card_attempts
 alter column attempt_on set default ((now() at time zone 'America/New_York')::date),
 alter column attempt_on set not null, add check(attempt_on>=due_on),
 drop constraint dmcrm_collection_card_attempts_org_id_sale_id_due_on_key,
 add unique(org_id,sale_id,attempt_on);
create index dmcrm_collection_installment_attempts on public.dmcrm_collection_card_attempts(org_id,sale_id,due_on,attempt_on);

-- This is called only for a newly filed, expressly verified signed EP-2.
-- The original RPC continues to create scheduled_v1 authorizations.
create function public.dmcrm_create_easy_pay_consent(p_org uuid,p_sale uuid,p_actor uuid,p_file uuid,p_last4 text,p_cap bigint,p_processor text,p_live boolean,p_revision text) returns uuid
language plpgsql security definer set search_path='' as $$
declare ident uuid;
begin
 ident:=public.dmcrm_create_collection_consent(p_org,p_sale,p_actor,p_file,p_last4,p_cap,p_processor,p_live,p_revision);
 if not exists(select 1 from public.dmcrm_collection_cards c join public.dmcrm_retail_installments r on r.org_id=c.org_id and r.file_id=c.contract_id
   where c.id=ident and public.dmcrm_easy_pay_ordinary_contract(r.snapshot) is true) then
   raise exception 'Review this contract’s payment schedule and APR. Easy Pay enrollment is unavailable.' using errcode='22023';
 end if;
 update public.dmcrm_collection_cards set authorization_version='easy_pay_v2' where id=ident;
 return ident;
end $$;

create function public.dmcrm_reserve_easy_pay(p_org uuid,p_sale uuid,p_actor uuid,p_card uuid,p_due date,p_attempt_day date,p_amount bigint,p_revision text,p_ledger_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare ident uuid; c public.dmcrm_collection_cards%rowtype; prior public.dmcrm_collection_card_attempts%rowtype; snapshot jsonb; count_attempts int;
begin
 perform public.dmcrm_lock_collection(p_org,p_sale,p_revision);
 select * into strict c from public.dmcrm_collection_cards where org_id=p_org and sale_id=p_sale and id=p_card and status='active' for update;
 select ri.snapshot into strict snapshot from public.dmcrm_retail_installments ri join public.dmcrm_sales s
   on ri.org_id=s.org_id and ri.opportunity_id=s.opportunity_id and ri.quote_id::text=s.snapshot#>>'{quote,id}'
   where s.id=p_sale and s.org_id=p_org and ri.file_id=c.contract_id;
 if p_attempt_day is distinct from (now() at time zone 'America/New_York')::date or p_amount>c.cap_cents or p_due>p_attempt_day or p_ledger_key is null or p_ledger_key !~ '^[0-9a-f]{64}$' then raise exception 'No current installment authority'; end if;
 if exists(select 1 from public.dmcrm_collection_card_attempts a where a.org_id=p_org and a.sale_id=p_sale and
   (a.status in ('reserved','submitted','processing') or (a.review_reason is not null and a.reviewed_at is null))) then raise exception 'An earlier payment requires reconciliation'; end if;
 if exists(select 1 from public.dmcrm_collection_card_attempts a where a.card_id=p_card
   and a.stop_authority) then raise exception 'A processor instruction prevents further attempts'; end if;
 if p_attempt_day>p_due then
   if c.authorization_version<>'easy_pay_v2' or p_attempt_day-p_due>=30 or public.dmcrm_easy_pay_ordinary_contract(snapshot) is not true then raise exception 'Outside the signed Easy Pay authority'; end if;
   if not exists(select 1 from generate_series(0,(snapshot->>'regularCount')::integer) n
      where ((snapshot->>'firstDueDate')::date + make_interval(months=>n))::date=p_due)
      or exists(select 1 from generate_series(1,(snapshot->>'regularCount')::integer) n
      where ((snapshot->>'firstDueDate')::date + make_interval(months=>n))::date between p_due+1 and p_attempt_day)
      then raise exception 'The installment retry window has ended'; end if;
   select count(*) into count_attempts from public.dmcrm_collection_card_attempts a where a.org_id=p_org and a.sale_id=p_sale and a.due_on=p_due;
   select * into prior from public.dmcrm_collection_card_attempts a where a.org_id=p_org and a.sale_id=p_sale and a.due_on=p_due order by a.attempt_on desc limit 1;
   if count_attempts not between 1 and 8 or prior.retry_after is null or prior.retry_after>now()
      or not exists(select 1 from public.dmcrm_collection_card_attempts a where a.org_id=p_org and a.sale_id=p_sale and a.due_on=p_due and a.attempt_on=p_due)
      or exists(select 1 from public.dmcrm_collection_card_attempts a where a.org_id=p_org and a.sale_id=p_sale and a.due_on=p_due
        and (a.card_id<>p_card or a.status<>'declined' or a.amount_cents<>p_amount or a.retry_after is null or a.ledger_key is distinct from p_ledger_key))
      then raise exception 'This decline cannot be retried'; end if;
 end if;
 insert into public.dmcrm_collection_card_attempts(org_id,sale_id,card_id,due_on,attempt_on,amount_cents,created_by,ledger_key)
 values(p_org,p_sale,p_card,p_due,p_attempt_day,p_amount,p_actor,p_ledger_key) returning id into ident;
 return ident;
end $$;
-- Older deployments can still initiate exactly one scheduled debit for an
-- existing legacy mandate. They cannot bypass a stop or initiate an EP-2.
create or replace function public.dmcrm_reserve_collection_debit(p_org uuid,p_sale uuid,p_actor uuid,p_card uuid,p_due date,p_amount bigint,p_revision text) returns uuid
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.dmcrm_collection_cards where org_id=p_org and sale_id=p_sale and id=p_card and authorization_version='scheduled_v1')
 then raise exception 'Use the current signed authorization'; end if;
 return public.dmcrm_reserve_easy_pay(p_org,p_sale,p_actor,p_card,p_due,p_due,p_amount,p_revision,repeat('0',64));
end $$;

create or replace function public.dmcrm_submit_collection_debit(p_org uuid,p_attempt uuid,p_intent text,p_revision text) returns boolean
language plpgsql security definer set search_path='' as $$
declare a public.dmcrm_collection_card_attempts%rowtype;
begin
 select * into strict a from public.dmcrm_collection_card_attempts where org_id=p_org and id=p_attempt;
 perform public.dmcrm_lock_collection(p_org,a.sale_id,p_revision);
 perform 1 from public.dmcrm_collection_cards where org_id=p_org and id=a.card_id and status='active'
  and (a.attempt_on=a.due_on or authorization_version='easy_pay_v2') for update;
 if not found or a.attempt_on<>(now() at time zone 'America/New_York')::date then return false; end if;
 if exists(select 1 from public.dmcrm_collection_card_attempts x where x.card_id=a.card_id and x.stop_authority)
   or (a.attempt_on>a.due_on and exists(select 1 from public.dmcrm_collection_card_attempts x where x.org_id=p_org and x.sale_id=a.sale_id and x.due_on=a.due_on and x.id<>a.id
     and (x.status<>'declined' or x.retry_after is null or x.retry_after>now())))
 then return false; end if;
 update public.dmcrm_collection_card_attempts set status='submitted',intent_id=p_intent where org_id=p_org and id=p_attempt and status='reserved' and (intent_id is null or intent_id=p_intent);
 return found;
end $$;

-- Save normalized waiting period with the terminal outcome atomically. A replay
-- cannot repeatedly extend the window or turn an unknown decline into authority.
create function public.dmcrm_finish_easy_pay(p_org uuid,p_attempt uuid,p_intent text,p_status text,p_effective date,p_wait_hours integer,p_stop boolean) returns void
language plpgsql security definer set search_path='' as $$
declare a public.dmcrm_collection_card_attempts%rowtype;
begin
 perform 1 from public.dmcrm_collection_cards c join public.dmcrm_collection_card_attempts x on x.card_id=c.id
 where c.org_id=p_org and x.id=p_attempt for update of c;
 select * into strict a from public.dmcrm_collection_card_attempts where org_id=p_org and id=p_attempt for update;
 perform public.dmcrm_finish_collection_debit(p_org,p_attempt,p_intent,p_status,p_effective);
 if p_status in ('declined','action') and p_stop and a.status<>'paid' then
   update public.dmcrm_collection_card_attempts set stop_authority=true,retry_after=null where id=a.id;
 elsif a.status not in ('declined','paid','canceled','action') and p_status='declined' and p_wait_hours in (24,48,72,96,144,192,240)
 then update public.dmcrm_collection_card_attempts set retry_after=now()+make_interval(hours=>p_wait_hours) where id=a.id; end if;
end $$;
revoke all on function public.dmcrm_create_easy_pay_consent(uuid,uuid,uuid,uuid,text,bigint,text,boolean,text),
 public.dmcrm_reserve_easy_pay(uuid,uuid,uuid,uuid,date,date,bigint,text,text),public.dmcrm_finish_easy_pay(uuid,uuid,text,text,date,integer,boolean) from public,anon,authenticated;
grant execute on function public.dmcrm_create_easy_pay_consent(uuid,uuid,uuid,uuid,text,bigint,text,boolean,text),
 public.dmcrm_reserve_easy_pay(uuid,uuid,uuid,uuid,date,date,bigint,text,text),public.dmcrm_finish_easy_pay(uuid,uuid,text,text,date,integer,boolean) to service_role;
