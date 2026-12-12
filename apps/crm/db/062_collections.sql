-- Servicing starts with an issued contract on an active, closed Drive Max sale.
-- Closing receipts remain in Business Office. Classifications refer to their
-- immutable source IDs. Servicing entries never change closing funds or a quote.
create table public.dmcrm_collection_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null, sale_id uuid not null,
  kind text not null check (kind in ('payment','extra','payoff','reversal')),
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  effective_on date not null,
  method text not null check (method in ('Cash','Check','ACH','Wire','Other','External debit','Card')),
  reference text not null check (length(btrim(reference)) between 1 and 250),
  note text not null default '' check (length(note)<=1000),
  created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
  source text not null check (source in ('manual','stripe')),
  reverses_id uuid,
  unique(org_id,sale_id,id),
  foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id),
  foreign key(org_id,sale_id,reverses_id) references public.dmcrm_collection_entries(org_id,sale_id,id),
  check ((kind='reversal')=(reverses_id is not null)),
  check ((source='stripe')=(method='Card'))
);
create unique index dmcrm_collection_reference on public.dmcrm_collection_entries(org_id,sale_id,method,lower(btrim(reference)));
create unique index dmcrm_collection_external_debit_reference on public.dmcrm_collection_entries(org_id,lower(btrim(reference)))
  where method='External debit' and kind<>'reversal';
create unique index dmcrm_collection_stripe_reference on public.dmcrm_collection_entries(org_id,reference) where source='stripe';
create index dmcrm_collection_entry_order on public.dmcrm_collection_entries(org_id,sale_id,created_at,id);
create trigger dmcrm_collection_immutable before update or delete on public.dmcrm_collection_entries for each row execute function public.dmcrm_business_immutable();
create table public.dmcrm_collection_receipt_classes (
  org_id uuid not null, sale_id uuid not null, receipt_id uuid not null,
  classification text not null check(classification in ('payment','down','other')),
  note text not null default '',updated_by uuid not null,updated_at timestamptz not null default now(),
  primary key(org_id,sale_id,receipt_id), foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id)
);
create table public.dmcrm_collection_holds (
  org_id uuid not null, sale_id uuid not null, note text not null, updated_by uuid not null,
  updated_at timestamptz not null default now(), primary key(org_id,sale_id),
  foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id)
);
create table public.dmcrm_collection_commands (
  org_id uuid not null,sale_id uuid not null,id uuid not null,actor uuid not null,
  payload jsonb not null,created_at timestamptz not null default now(), primary key(org_id,id),
  foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id)
);
alter table public.dmcrm_collection_entries enable row level security;
alter table public.dmcrm_collection_receipt_classes enable row level security;
alter table public.dmcrm_collection_holds enable row level security;
alter table public.dmcrm_collection_commands enable row level security;
revoke all on public.dmcrm_collection_entries,public.dmcrm_collection_receipt_classes,public.dmcrm_collection_holds,public.dmcrm_collection_commands from public,anon,authenticated,service_role;
grant select on public.dmcrm_collection_commands to service_role;

create function public.dmcrm_collection_source(p_org uuid,p_sale uuid) returns jsonb
language sql stable security definer set search_path='' as $$
with s as (
  select s.*, s.snapshot->'quote' as quote from public.dmcrm_sales s
  where s.org_id=p_org and s.id=p_sale and s.status in ('sold','unwound')
    and s.snapshot#>>'{quote,values,mode}'='finance' and s.snapshot#>>'{quote,values,financingSource}'='drive-max'
), receipts as (
  select e.*,coalesce(e.card_payment_id,mm.payment_id) as card_id, ret.deposit_id as returned_deposit
  from public.dmcrm_money_entries e left join public.dmcrm_manual_card_matches mm on mm.org_id=e.org_id and mm.receipt_id=e.id
  left join public.dmcrm_store_returns ret on ret.org_id=e.org_id and ret.id=e.store_return_id
  where e.org_id=p_org and e.sale_id=p_sale and e.kind='customer'
), cards as (
  select p.*,r.id as receipt_id,
    (r.id is null and exists(select 1 from public.dmcrm_sales former where former.org_id=p_org and former.opportunity_id=s.opportunity_id and former.id<>s.id)) as ambiguous
  from s join public.dmcrm_card_payments p on p.org_id=s.org_id
    and (p.opportunity_id=s.opportunity_id or exists(select 1 from receipts rr where rr.card_id=p.id))
  left join receipts r on r.card_id=p.id
  where p.status='paid' and p.livemode is true and p.paid_at is not null
    and (s.status='sold' or r.id is not null or (p.paid_at>=s.created_at and p.paid_at<s.unwound_at))
    and not exists(select 1 from public.dmcrm_money_entries other
      left join public.dmcrm_manual_card_matches mm on mm.org_id=other.org_id and mm.receipt_id=other.id
      where other.org_id=p.org_id and other.sale_id<>p_sale and (other.card_payment_id=p.id or mm.payment_id=p.id))
)
select jsonb_build_object(
  'id',s.id,'opportunityId',s.opportunity_id,'customerId',s.customer_id,'date',s.sold_on,
  'status',s.status,'unwoundOn',(s.unwound_at at time zone 'America/New_York')::date,
  'buyerName',s.snapshot#>>'{customer,name}',
  'vehicleName',s.quote->>'vehicle','contractId',ri.file_id,'contractQuoteId',ri.quote_id,
  'contract',case when ri.file_id is not null then jsonb_build_object(
    'purchaseDate',ri.snapshot->'purchaseDate','firstDueDate',ri.snapshot->'firstDueDate','finalDueDate',ri.snapshot->'finalDueDate',
    'amountFinanced',ri.snapshot->'amountFinanced','contractRate',ri.snapshot->'contractRate','financeCharge',ri.snapshot->'financeCharge',
    'regularCount',ri.snapshot->'regularCount','regularPayment',ri.snapshot->'regularPayment','finalPayment',ri.snapshot->'finalPayment',
    'totalPayments',ri.snapshot->'totalPayments','cashDown',ri.snapshot->'cashDown','dealNumber',ri.snapshot->'dealNumber',
    'buyer',jsonb_build_object('name',ri.snapshot#>'{buyer,name}'),'coBuyer',jsonb_build_object('name',ri.snapshot#>'{coBuyer,name}'),
    'vehicle',jsonb_build_object('description',ri.snapshot#>'{vehicle,description}','stockNumber',ri.snapshot#>'{vehicle,stockNumber}','vin',ri.snapshot#>'{vehicle,vin}')) end,
  'cost',coalesce(s.accounting->>'vehicle_cost',s.quote#>>'{vehicle_details,cost}',s.snapshot#>>'{opportunity,vehicle_details,cost}'),
  'recon',coalesce(s.accounting->>'recon',s.quote#>>'{vehicle_details,recon}',s.snapshot#>>'{opportunity,vehicle_details,recon}'),
  'hold',(select nullif(note,'') from public.dmcrm_collection_holds h where h.org_id=p_org and h.sale_id=p_sale),
  'entries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'amount',e.amount_cents/100.0,'date',e.effective_on,
    'method',e.method,'reference',e.reference,'note',e.note,'source',e.source,'reversesId',e.reverses_id,'created',e.created_at) order by e.created_at,e.id)
    from public.dmcrm_collection_entries e where e.org_id=p_org and e.sale_id=p_sale),'[]'),
  'receipts',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'date',r.received_on,'created',r.created_at,'method',r.method,'amount',r.amount,
    'reference',r.reference,'card',r.card_id,'deposit',r.store_deposit_id,'returnedDeposit',r.returned_deposit,
    'reversed',r.reversal_of,'adjusted',r.card_adjustment_of,'adjustment',r.card_adjustment_type) order by r.created_at,r.id) from receipts r),'[]'),
  'cards',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'receipt',p.receipt_id,'date',(p.paid_at at time zone 'America/New_York')::date,'created',p.paid_at,
    'amount',p.amount_cents/100.0,'purpose',p.purpose,'intent',p.stripe_intent_id,'ambiguous',p.ambiguous) order by p.paid_at,p.id) from cards p),'[]'),
  'classes',coalesce((select jsonb_object_agg(c.receipt_id,c.classification) from public.dmcrm_collection_receipt_classes c where c.org_id=p_org and c.sale_id=p_sale),'{}')
) from s left join public.dmcrm_retail_installments ri on ri.org_id=s.org_id and ri.opportunity_id=s.opportunity_id
  and ri.customer_id=s.customer_id and ri.quote_id::text=s.quote->>'id'
  and (s.status='sold' or ri.created_at<=s.unwound_at)
$$;
revoke all on function public.dmcrm_collection_source(uuid,uuid) from public,anon,authenticated,service_role;

create function public.dmcrm_collection_feed(p_org uuid,p_sale uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
with sources as materialized (
  select s.id,public.dmcrm_collection_source(p_org,s.id) as raw from public.dmcrm_sales s
    where s.org_id=p_org and (p_sale is null or s.id=p_sale)
      and (s.status='sold' or (p_sale is null and s.status='unwound' and exists(
        select 1 from public.dmcrm_retail_installments r where r.org_id=s.org_id and r.opportunity_id=s.opportunity_id
        and r.customer_id=s.customer_id and r.quote_id::text=s.snapshot#>>'{quote,id}' and r.created_at<=s.unwound_at)))
      and s.snapshot#>>'{quote,values,mode}'='finance' and s.snapshot#>>'{quote,values,financingSource}'='drive-max'
)
select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('revision',md5(raw::text),'source',raw) order by id)
  from sources),'[]'),
  'unmatched',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'buyerName',p.payer_name,'vehicleName',p.vehicle_name,
      'reason','A live financing payment has no sale match. Match the receipt in Business Office before collecting.'))
    from public.dmcrm_card_payments p where p_sale is null and p.org_id=p_org and not exists(
      select 1 from public.dmcrm_sales matched where matched.org_id=p.org_id and matched.opportunity_id=p.opportunity_id
        and matched.snapshot#>>'{quote,values,mode}'='finance' and matched.snapshot#>>'{quote,values,financingSource}'='drive-max')
      and lower(trim(p.purpose))='financing payment' and p.status='paid' and p.livemode is true
      and not exists(select 1 from public.dmcrm_money_entries e where e.org_id=p.org_id and e.card_payment_id=p.id)
      and not exists(select 1 from public.dmcrm_manual_card_matches m where m.org_id=p.org_id and m.payment_id=p.id)),'[]'))
$$;
revoke all on function public.dmcrm_collection_feed(uuid,uuid) from public,anon,authenticated;
grant execute on function public.dmcrm_collection_feed(uuid,uuid) to service_role;

create function public.dmcrm_lock_collection(p_org uuid,p_sale uuid,p_revision text) returns void
language plpgsql security definer set search_path='' as $$
declare raw jsonb;
begin
  perform 1 from public.dmcrm_sales where org_id=p_org and id=p_sale and status='sold' for update;
  if not found then raise exception 'Only an active sold contract can be updated.' using errcode='22023'; end if;
  raw:=public.dmcrm_collection_source(p_org,p_sale);
  if raw->>'contractId' is null or raw#>>'{contract,purchaseDate}' is distinct from raw->>'date' then
    raise exception 'An issued contract matching the active sale is required.' using errcode='22023';
  end if;
  if md5(raw::text) is distinct from p_revision then raise exception 'Account changed. Refresh and review the figures.' using errcode='40001'; end if;
end $$;
revoke all on function public.dmcrm_lock_collection(uuid,uuid,text) from public,anon,authenticated,service_role;

create function public.dmcrm_collection_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid:=(p_command->>'accountId')::uuid; rid uuid:=(p_command->>'requestId')::uuid;
  act text:=p_command->>'action'; dat date:=(p_command->>'date')::date; cash numeric:=(p_command->>'amount')::numeric;
  note text:=btrim(coalesce(p_command->>'note','')); ref text:=btrim(p_command->>'reference');
  prior public.dmcrm_collection_commands%rowtype; original public.dmcrm_collection_entries%rowtype; raw jsonb; src jsonb;
begin
  perform 1 from public.dmcrm_members m join public.dmcrm_staff st on st.org_id=m.org_id and st.user_id=m.user_id
    and st.active and st.role=m.role where m.org_id=p_org and m.user_id=p_actor and m.active and m.role in ('owner','manager') for share of m,st;
  if not found then raise exception 'Collections management access required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(rid::text,6201));
  select * into prior from public.dmcrm_collection_commands where org_id=p_org and id=rid;
  if found then
    if prior.payload=p_command and prior.actor=p_actor then return rid; end if;
    raise exception 'Use a new request for changed details.' using errcode='40001';
  end if;
  perform public.dmcrm_lock_collection(p_org,sid,p_command->>'revision');
  raw:=public.dmcrm_collection_source(p_org,sid);
  if length(note)>1000 then raise exception 'Shorten the note.' using errcode='22023'; end if;
  if act in ('record','reverse') and (dat is null or dat<(raw->>'date')::date or dat>(now() at time zone 'America/New_York')::date)
  then raise exception 'Use a date from purchase through today.' using errcode='22023'; end if;
  if act='record' then
    if p_command->>'kind' not in ('payment','payoff','extra') or p_command->>'method' not in ('Cash','Check','ACH','Wire','Other','External debit')
      or cash is null or cash<=0 or cash>1000000 or cash<>round(cash,2) then raise exception 'Review payment details.' using errcode='22023'; end if;
    if p_command->>'method'='External debit' and (
      exists(select 1 from public.dmcrm_card_payments p where p.org_id=p_org and (lower(p.stripe_intent_id)=lower(ref) or p.id::text=lower(ref)))
      or exists(select 1 from public.dmcrm_collection_entries e where e.org_id=p_org and e.source='stripe' and lower(btrim(e.reference))=lower(ref))
    ) then raise exception 'That reference belongs to an existing Stripe payment. Reconcile its original receipt.' using errcode='22023'; end if;
    if exists(select 1 from public.dmcrm_money_entries e where e.org_id=p_org and e.sale_id=sid and e.kind='customer'
      and (e.method=p_command->>'method' or (e.method='Card' and p_command->>'method'='External debit'))
      and lower(btrim(e.reference))=lower(ref))
      then raise exception 'This reference exists in Business Office. Classify its receipt.' using errcode='22023'; end if;
    insert into public.dmcrm_collection_entries(id,org_id,sale_id,kind,amount_cents,effective_on,method,reference,note,created_by,source)
    values(rid,p_org,sid,p_command->>'kind',cash*100,dat,p_command->>'method',ref,note,p_actor,'manual');
  elsif act='reverse' then
    select * into original from public.dmcrm_collection_entries where org_id=p_org and sale_id=sid and id=(p_command->>'entryId')::uuid and source='manual' and kind<>'reversal';
    if original.id is null or dat<original.effective_on or length(note)<3 or exists(select 1 from public.dmcrm_collection_entries where org_id=p_org and sale_id=sid and reverses_id=original.id)
    then raise exception 'Select an unreversed manual payment and enter the correction date and reason.' using errcode='22023'; end if;
    insert into public.dmcrm_collection_entries(id,org_id,sale_id,kind,amount_cents,effective_on,method,reference,note,created_by,source,reverses_id)
      values(rid,p_org,sid,'reversal',original.amount_cents,dat,original.method,rid::text,note,p_actor,'manual',original.id);
  elsif act='classify' then
    select r into src from jsonb_array_elements(raw->'receipts') r where r->>'id'=p_command->>'receiptId' and r->>'reversed' is null
      and r->>'adjusted' is null and r->>'returnedDeposit' is null and r->>'deposit' is null;
    if src is null then
      select c into src from jsonb_array_elements(raw->'cards') c where c->>'id'=p_command->>'receiptId' and c->>'receipt' is null and (c->>'ambiguous')::boolean=false;
    end if;
    if src is null or (p_command->>'classification'='payment' and (src->>'date')::date<(raw->>'date')::date)
      then raise exception 'Review the original receipt and date.' using errcode='22023'; end if;
    insert into public.dmcrm_collection_receipt_classes(org_id,sale_id,receipt_id,classification,note,updated_by)
      values(p_org,sid,(src->>'id')::uuid,p_command->>'classification',note,p_actor)
      on conflict(org_id,sale_id,receipt_id) do update set classification=excluded.classification,note=excluded.note,updated_by=excluded.updated_by,updated_at=now();
  elsif act='hold' then
    insert into public.dmcrm_collection_holds(org_id,sale_id,note,updated_by) values(p_org,sid,note,p_actor)
      on conflict(org_id,sale_id) do update set note=excluded.note,updated_by=excluded.updated_by,updated_at=now();
  else raise exception 'Unknown collection action.' using errcode='22023'; end if;
  insert into public.dmcrm_collection_commands(org_id,sale_id,id,actor,payload) values(p_org,sid,rid,p_actor,p_command);
  return rid;
end $$;
revoke all on function public.dmcrm_collection_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_collection_command(uuid,uuid,jsonb) to service_role;
