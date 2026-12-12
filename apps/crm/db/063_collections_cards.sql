-- Off-session repayment authority is separate from point-of-sale card receipts.
create table public.dmcrm_collection_cards (
 id uuid primary key default gen_random_uuid(), org_id uuid not null, sale_id uuid not null,
 file_id uuid not null, contract_id uuid not null references public.dmcrm_retail_installments(file_id), processor_account text not null, livemode boolean not null,
 holder text not null, signed_last4 text not null check(signed_last4 ~ '^[0-9]{4}$'),
 cap_cents bigint not null check(cap_cents>0), created_by uuid not null, created_at timestamptz not null default now(),
 status text not null default 'setup' check(status in ('setup','active','ineligible','revoked')),
 session_id text unique, customer_ref text, method_ref text, brand text, detached_at timestamptz, revoked_by uuid, ended_at timestamptz,
 foreign key(org_id,sale_id) references public.dmcrm_sales(org_id,id),
 foreign key(org_id,file_id) references public.dmcrm_deal_files(org_id,id),
 unique(org_id,file_id), unique(org_id,sale_id,id)
);
create unique index dmcrm_one_collection_card on public.dmcrm_collection_cards(org_id,sale_id) where status in ('setup','active');
create table public.dmcrm_collection_card_attempts (
 id uuid primary key default gen_random_uuid(), org_id uuid not null, sale_id uuid not null,
 card_id uuid not null, due_on date not null, amount_cents bigint not null check(amount_cents between 50 and 99999999),
 created_by uuid not null, created_at timestamptz not null default now(), intent_id text unique,
 status text not null default 'reserved' check(status in ('reserved','submitted','processing','paid','declined','action','canceled')),
 entry_id uuid references public.dmcrm_collection_entries(id), review_reason text, review_token uuid, reviewed_at timestamptz, reviewed_by uuid,
 foreign key(org_id,sale_id,card_id) references public.dmcrm_collection_cards(org_id,sale_id,id),
 unique(org_id,sale_id,due_on)
);
alter table public.dmcrm_collection_cards enable row level security;
alter table public.dmcrm_collection_card_attempts enable row level security;
revoke all on public.dmcrm_collection_cards,public.dmcrm_collection_card_attempts from public,anon,authenticated,service_role;
grant select on public.dmcrm_collection_cards,public.dmcrm_collection_card_attempts to service_role;
grant update(session_id,customer_ref,method_ref,brand,status,ended_at,revoked_by,detached_at) on public.dmcrm_collection_cards to service_role;
grant update(intent_id,review_reason,review_token,reviewed_at,reviewed_by) on public.dmcrm_collection_card_attempts to service_role;

create function public.dmcrm_create_collection_consent(p_org uuid,p_sale uuid,p_actor uuid,p_file uuid,p_last4 text,p_cap bigint,p_processor text,p_live boolean,p_revision text) returns uuid
language plpgsql security definer set search_path='' as $$
declare ident uuid; holder_name text; contract_ident uuid;
begin
 perform public.dmcrm_lock_collection(p_org,p_sale,p_revision);
 select ri.snapshot#>>'{buyer,name}',ri.file_id into strict holder_name,contract_ident from public.dmcrm_sales s join public.dmcrm_retail_installments ri on ri.org_id=s.org_id and ri.opportunity_id=s.opportunity_id and ri.quote_id=(s.snapshot#>>'{quote,id}')::uuid join public.dmcrm_deal_files f
 on f.org_id=s.org_id and f.opportunity_id=s.opportunity_id and f.customer_id=s.customer_id
 where s.id=p_sale and s.org_id=p_org and f.id=p_file and f.kind='signed' and f.document_date<=(now() at time zone 'America/New_York')::date;
 if nullif(trim(holder_name),'') is null then raise exception 'Missing contract buyer'; end if;
 insert into public.dmcrm_collection_cards(org_id,sale_id,file_id,contract_id,signed_last4,cap_cents,processor_account,livemode,holder,created_by)
 values(p_org,p_sale,p_file,contract_ident,p_last4,p_cap,p_processor,p_live,holder_name,p_actor) returning id into ident;
 return ident;
end $$;

create function public.dmcrm_reserve_collection_debit(p_org uuid,p_sale uuid,p_actor uuid,p_card uuid,p_due date,p_amount bigint,p_revision text) returns uuid
language plpgsql security definer set search_path='' as $$
declare ident uuid;
begin
 perform public.dmcrm_lock_collection(p_org,p_sale,p_revision);
 if p_due <> (now() at time zone 'America/New_York')::date or not exists(select 1 from public.dmcrm_collection_cards
  where org_id=p_org and sale_id=p_sale and id=p_card and status='active' and p_amount<=cap_cents and contract_id=(select ri.file_id from public.dmcrm_retail_installments ri join public.dmcrm_sales s on s.org_id=ri.org_id and s.opportunity_id=ri.opportunity_id and s.snapshot#>>'{quote,id}'=ri.quote_id::text where s.id=p_sale and s.org_id=p_org) for update)
 then raise exception 'No current repayment authority'; end if;
 if exists(select from public.dmcrm_collection_card_attempts where org_id=p_org and sale_id=p_sale and (status in ('reserved','submitted','processing') or (review_reason is not null and reviewed_at is null))) then raise exception 'An earlier payment requires reconciliation'; end if;
 insert into public.dmcrm_collection_card_attempts(org_id,sale_id,card_id,due_on,amount_cents,created_by)
 values(p_org,p_sale,p_card,p_due,p_amount,p_actor) returning id into ident;
 return ident;
end $$;

-- This is the point of initiation. Revocation before the lock prevents submission.
create function public.dmcrm_submit_collection_debit(p_org uuid,p_attempt uuid,p_intent text,p_revision text) returns boolean
language plpgsql security definer set search_path='' as $$
declare a public.dmcrm_collection_card_attempts%rowtype;
begin
 select * into strict a from public.dmcrm_collection_card_attempts where org_id=p_org and id=p_attempt;
 perform public.dmcrm_lock_collection(p_org,a.sale_id,p_revision);
 perform 1 from public.dmcrm_collection_cards where org_id=p_org and id=a.card_id and status='active' for update;
 if not found or a.due_on<>(now() at time zone 'America/New_York')::date then return false; end if;
 update public.dmcrm_collection_card_attempts set status='submitted',intent_id=p_intent
 where org_id=p_org and id=p_attempt and status='reserved' and (intent_id is null or intent_id=p_intent);
 return found;
end $$;

create function public.dmcrm_finish_collection_debit(p_org uuid,p_attempt uuid,p_intent text,p_status text,p_effective date) returns void
language plpgsql security definer set search_path='' as $$
declare a public.dmcrm_collection_card_attempts%rowtype; eid uuid;
begin
 select * into strict a from public.dmcrm_collection_card_attempts where org_id=p_org and id=p_attempt for update;
 if a.intent_id is distinct from p_intent then raise exception 'Processor reference mismatch'; end if;
 if p_status not in ('paid','processing','declined','action','canceled') then raise exception 'Invalid attempt status'; end if;
 if a.status='paid' then return; end if;
 if p_status='paid' then
   if p_effective is null then raise exception 'Missing capture date'; end if;
   insert into public.dmcrm_collection_entries(org_id,sale_id,kind,amount_cents,effective_on,method,reference,note,created_by,source)
   values(a.org_id,a.sale_id,'payment',a.amount_cents,p_effective,'Card',p_intent,'Stripe scheduled debit installment',a.created_by,'stripe') returning id into eid;
 elsif a.status in ('declined','action','canceled') then return;
 end if;
 update public.dmcrm_collection_card_attempts set status=p_status,entry_id=eid where id=a.id;
end $$;

create function public.dmcrm_guard_pending_collection_debit() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='dmcrm_collection_entries' then
  if to_jsonb(new)->>'source'='stripe' then return new; end if;
  if to_jsonb(new)->>'method'='External debit' and exists(select from public.dmcrm_collection_card_attempts a where a.org_id=new.org_id and lower(a.intent_id)=lower(btrim(to_jsonb(new)->>'reference'))) then
   raise exception 'This reference belongs to a Collections Stripe attempt. Reconcile its existing transaction.' using errcode='22023';
  end if;
 end if;
 if exists(select from public.dmcrm_collection_card_attempts where org_id=new.org_id and sale_id=new.sale_id and (status in ('reserved','submitted','processing') or (review_reason is not null and reviewed_at is null))) then
  raise exception 'Reconcile pending Stripe debit first';
 end if;
 return new;
end $$;
create trigger dmcrm_guard_pending_classification before insert or update on public.dmcrm_collection_receipt_classes for each row execute function public.dmcrm_guard_pending_collection_debit();
create trigger dmcrm_guard_pending_collection_debit before insert on public.dmcrm_collection_entries for each row execute function public.dmcrm_guard_pending_collection_debit();

revoke all on function public.dmcrm_create_collection_consent(uuid,uuid,uuid,uuid,text,bigint,text,boolean,text), public.dmcrm_reserve_collection_debit(uuid,uuid,uuid,uuid,date,bigint,text),public.dmcrm_submit_collection_debit(uuid,uuid,text,text),public.dmcrm_finish_collection_debit(uuid,uuid,text,text,date),public.dmcrm_guard_pending_collection_debit() from public,anon,authenticated;
grant execute on function public.dmcrm_create_collection_consent(uuid,uuid,uuid,uuid,text,bigint,text,boolean,text),public.dmcrm_reserve_collection_debit(uuid,uuid,uuid,uuid,date,bigint,text),public.dmcrm_submit_collection_debit(uuid,uuid,text,text),public.dmcrm_finish_collection_debit(uuid,uuid,text,text,date) to service_role;

create function public.dmcrm_abandon_unsubmitted_debit(p_org uuid,p_attempt uuid) returns void language sql security definer set search_path='' as $$
 update public.dmcrm_collection_card_attempts set status='canceled' where org_id=p_org and id=p_attempt and status='reserved';
$$;
create function public.dmcrm_post_debit_reversal(p_org uuid,p_attempt uuid,p_ref text,p_amount bigint,p_effective date,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare a public.dmcrm_collection_card_attempts%rowtype; old public.dmcrm_collection_entries%rowtype; returned bigint;
begin
 select * into strict a from public.dmcrm_collection_card_attempts where org_id=p_org and id=p_attempt for update;
 if a.entry_id is null or a.status<>'paid' or p_ref !~ '^(re|dp)_[A-Za-z0-9]+$' then raise exception 'Unverified adjustment'; end if;
 select * into old from public.dmcrm_collection_entries where org_id=p_org and source='stripe' and reference=p_ref;
 if found then
  if old.reverses_id is distinct from a.entry_id or old.amount_cents<>p_amount then raise exception 'Adjustment mismatch'; end if;
  return;
 end if;
 select coalesce(sum(amount_cents),0) into returned from public.dmcrm_collection_entries where org_id=p_org and reverses_id=a.entry_id;
 if p_amount<=0 or p_amount+returned>a.amount_cents then raise exception 'Reconcile overlapping refund or chargeback'; end if;
 insert into public.dmcrm_collection_entries(org_id,sale_id,kind,amount_cents,effective_on,method,reference,note,created_by,source,reverses_id)
 values(a.org_id,a.sale_id,'reversal',p_amount,p_effective,'Card',p_ref,p_note,a.created_by,'stripe',a.entry_id);
end $$;
revoke all on function public.dmcrm_abandon_unsubmitted_debit(uuid,uuid),public.dmcrm_post_debit_reversal(uuid,uuid,text,bigint,date,text) from public,anon,authenticated;
grant execute on function public.dmcrm_abandon_unsubmitted_debit(uuid,uuid),public.dmcrm_post_debit_reversal(uuid,uuid,text,bigint,date,text) to service_role;
