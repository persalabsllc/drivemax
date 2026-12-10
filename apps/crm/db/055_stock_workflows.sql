-- Written evidence of acquisition, invoice, wholesale and pricing decisions.
create table public.dmcrm_stock_entries (
  id uuid primary key default gen_random_uuid(), org_id uuid not null, inventory_id uuid not null,
  kind text not null check (kind in ('acquisition','opening','invoice','service','reversal','wholesale','wholesale_reversal','price_review')),
  amount numeric(12,2) not null, description text not null, reference text not null default '',
  source_id uuid, file_id uuid, details jsonb not null default '{}', request jsonb,
  created_at timestamptz not null default now(), created_by uuid,
  foreign key (org_id,inventory_id) references public.dmcrm_inventory(org_id,id),
  foreign key (org_id,file_id) references public.dmcrm_deal_files(org_id,id)
);
create index dmcrm_stock_history on public.dmcrm_stock_entries(org_id,inventory_id,created_at);
create unique index dmcrm_stock_source_once on public.dmcrm_stock_entries(org_id,kind,source_id) where source_id is not null and kind in ('acquisition','reversal','wholesale_reversal');
create unique index dmcrm_stock_opening on public.dmcrm_stock_entries(inventory_id) where kind='opening';
create table public.dmcrm_match_results (
  id uuid primary key default gen_random_uuid(),org_id uuid not null,customer_id uuid not null,inventory_id uuid not null,
  outcome text not null check(outcome in ('new','contacted','interested','appointment','declined','purchased')),
  revision integer not null default 1, updated_at timestamptz not null default now(), updated_by uuid not null,
  unique(org_id,customer_id,inventory_id),
  foreign key(org_id,customer_id) references public.dmcrm_customers(org_id,id),
  foreign key(org_id,inventory_id) references public.dmcrm_inventory(org_id,id)
);
alter table public.dmcrm_stock_entries enable row level security;
alter table public.dmcrm_match_results enable row level security;
revoke all on public.dmcrm_stock_entries,public.dmcrm_match_results from public,anon,authenticated;
grant all on public.dmcrm_stock_entries,public.dmcrm_match_results to service_role;
create trigger dmcrm_stock_entry_immutable before update or delete on public.dmcrm_stock_entries for each row execute function public.dmcrm_business_immutable();
create function public.dmcrm_stock_opening() returns trigger language plpgsql set search_path='' as $$
begin
 if new.recon>0 then
  insert into public.dmcrm_stock_entries(org_id,inventory_id,kind,amount,description)
  values(new.org_id,new.id,'opening',new.recon,'Recon recorded at stock intake');
 end if;
 return new;
end $$;
create trigger dmcrm_stock_opening after insert on public.dmcrm_inventory for each row execute function public.dmcrm_stock_opening();
insert into public.dmcrm_stock_entries(org_id,inventory_id,kind,amount,description)
select org_id,id,'opening',recon,'Existing recon balance at ledger opening' from public.dmcrm_inventory where recon>0;
revoke all on function public.dmcrm_stock_opening() from public,anon,authenticated,service_role;

-- All active staff may see the retail readiness facts used on a stock card.
-- Cost lines, notes, vendor details, and unpublished pricing stay in manager views.
create view public.dmcrm_stock_readiness with (security_invoker=true) as
 select i.id,i.org_id,coalesce(p.stage,'intake') as stage,coalesce(p.title_received,false) as title_received,
 p.due_on,v.status as listing_status,case when v.status in('available','pending') then v.internet_price end as advertised_price
 from public.dmcrm_inventory i left join public.dmcrm_inventory_prep p on p.org_id=i.org_id and p.id=i.id
 left join public.dmcrm_inventory_website l on l.org_id=i.org_id and l.inventory_id=i.id
 left join public.vehicles v on v.id=l.website_id where i.deleted_at is null;
revoke all on public.dmcrm_stock_readiness from public,anon,authenticated;
grant select on public.dmcrm_stock_readiness to service_role;

alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_command_before_stock_workflow;
revoke all on function public.dmcrm_command_before_stock_workflow(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 typ text:=p_command->>'type'; actor public.dmcrm_staff%rowtype; inv public.dmcrm_inventory%rowtype;
 app public.dmcrm_appraisals%rowtype; entry public.dmcrm_stock_entries%rowtype; src public.dmcrm_stock_entries%rowtype;
 ord public.dmcrm_service_orders%rowtype; outcome public.dmcrm_match_results%rowtype; tr public.dmcrm_trades%rowtype;
 iid uuid; rid uuid; sid uuid; fid uuid; amount numeric; v jsonb; combined numeric; k text; label text; ref text; info jsonb:='{}';
 today date:=(now() at time zone 'America/New_York')::date;
begin
 if typ not in ('save_inventory','save_inventory_prep','apply_service_recon','update_trade_intake','save_appraisal','approve_appraisal','archive_appraisal','acquire_appraisal','post_stock_cost',
  'reverse_stock_cost','dispose_stock','reverse_stock_disposition','review_stock_price','set_buyer_match') then
  return public.dmcrm_command_before_stock_workflow(p_org,p_actor,p_command);
 end if;
 select s.* into actor from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id
 where s.org_id=p_org and s.user_id=p_actor and s.active and m.active and s.role=m.role for share of s,m;
 if actor.id is null then raise exception 'Active team membership required' using errcode='42501';end if;
 if (typ<>'set_buyer_match' and actor.role not in ('owner','manager')) then raise exception 'Manager access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('dmcrm-stock:'||p_org::text,0));
 if typ in ('save_appraisal','approve_appraisal','archive_appraisal') then
  if exists(select 1 from public.dmcrm_stock_entries where org_id=p_org and kind='acquisition' and source_id=(p_command->>'id')::uuid) then raise exception 'That appraisal has already been acquired.';end if;
  return public.dmcrm_command_before_stock_workflow(p_org,p_actor,p_command);
 elsif typ='save_inventory' then
  select * into inv from public.dmcrm_inventory where org_id=p_org and id=(p_command->>'id')::uuid for update;
  v:=p_command->'vehicle';
  if v->>'status'='sold' and inv.status is distinct from 'sold' then raise exception 'Complete the retail sale in its deal, or record a wholesale disposition.'; end if;
  if inv.status='sold' and v->>'status'<>'sold' then raise exception 'Use the sold deal or wholesale disposition to return this vehicle to stock.'; end if;
  if inv.id is not null and (v->>'recon')::numeric is distinct from inv.recon then raise exception 'Post actual costs from the stock workspace. Preparation items are estimates.'; end if;
  return public.dmcrm_command_before_stock_workflow(p_org,p_actor,p_command);
 elsif typ='update_trade_intake' then
  select * into tr from public.dmcrm_trades where org_id=p_org and id=(p_command->>'id')::uuid;
  if tr.inventory_id is not null then
   select * into inv from public.dmcrm_inventory where org_id=p_org and id=tr.inventory_id;
   if inv.id is not null then p_command:=jsonb_set(p_command,'{trade,recon}',to_jsonb(inv.recon)); end if;
  end if;
  return public.dmcrm_command_before_stock_workflow(p_org,p_actor,p_command);
 elsif typ='apply_service_recon' or (typ='save_inventory_prep' and (p_command->>'sync_recon')::boolean) then
  raise exception 'Post actual costs from the stock workspace. Preparation items are estimates.';
 elsif typ='save_inventory_prep' then
  return public.dmcrm_command_before_stock_workflow(p_org,p_actor,p_command);
 elsif typ='set_buyer_match' then
  iid:=(p_command->>'inventory_id')::uuid;
  sid:=(p_command->>'id')::uuid;
  if not exists(select 1 from public.dmcrm_customers c where c.org_id=p_org and c.id=sid and c.merged_into is null and (actor.role in ('manager','owner') or c.assigned_to=actor.id)) then raise exception 'Assigned salesperson or manager required' using errcode='42501'; end if;
  if not exists(select 1 from public.dmcrm_inventory where org_id=p_org and id=iid and deleted_at is null) then raise exception 'Refresh the matching customer and vehicle before saving.'; end if;
  select * into outcome from public.dmcrm_match_results where org_id=p_org and customer_id=sid and inventory_id=iid for update;
  if coalesce(outcome.revision,0) is distinct from (p_command->>'revision')::int then raise exception 'Refresh the matching customer and vehicle before saving.'; end if;
  insert into public.dmcrm_match_results(org_id,customer_id,inventory_id,outcome,updated_by) values(p_org,sid,iid,p_command->>'outcome',p_actor)
   on conflict(org_id,customer_id,inventory_id) do update set outcome=excluded.outcome,revision=dmcrm_match_results.revision+1,updated_at=now(),updated_by=p_actor returning id into rid;
  insert into public.dmcrm_activities(org_id,customer_id,kind,body,created_by)
   select p_org,sid,'system','Stock '||stock_number||' buyer match: '||(p_command->>'outcome'),actor.name from public.dmcrm_inventory where id=iid and org_id=p_org;
  return rid;
 end if;
 rid:=(p_command->>'request_id')::uuid;
 select * into entry from public.dmcrm_stock_entries where id=rid;
 if found then
  if entry.org_id=p_org and entry.created_by=p_actor and entry.request=p_command then return entry.inventory_id; end if;
  raise exception 'Use a new request key for changed details.';
 end if;
 if typ='acquire_appraisal' then
  sid:=(p_command->>'id')::uuid;
  select * into app from public.dmcrm_appraisals where id=sid and org_id=p_org for update;
  v:=app.data->'vehicle';
  if exists(select 1 from public.dmcrm_stock_entries where org_id=p_org and kind='acquisition' and source_id=sid) then raise exception 'That appraisal has already been acquired.'; end if;
  if app.id is null or app.source='trade' or app.status<>'valued' or app.revision is distinct from (p_command->>'revision')::int or
    coalesce(v->>'vin','')!~'^[A-HJ-NPR-Z0-9]{17}$' or coalesce((v->>'year')::int,0)<1900 or coalesce(trim(v->>'make'),'')='' or coalesce(trim(v->>'model'),'')='' then raise exception 'This approved standalone appraisal needs complete vehicle details.'; end if;
  if coalesce(trim(p_command->>'seller'),'')='' or (p_command->>'seller_customer_id' is not null and not exists(select 1 from public.dmcrm_customers where org_id=p_org and id=(p_command->>'seller_customer_id')::uuid and merged_into is null)) then raise exception 'Review the amount, date and stock details.';end if;
  combined:=(p_command->>'purchase')::numeric+(p_command->>'fees')::numeric;
  if (p_command->>'acquired_on')::date>today or combined not between 0 and 1000000 or least((p_command->>'purchase')::numeric,(p_command->>'fees')::numeric)<0 then raise exception 'Review the amount, date and stock details.'; end if;
  if exists(select 1 from public.dmcrm_inventory where org_id=p_org and deleted_at is null and (vin=v->>'vin' or lower(stock_number)=lower(trim(p_command->>'stock_number')))) then raise exception 'That VIN or stock number is already in inventory.';end if;
  iid:=public.dmcrm_command_before_stock_workflow(p_org,p_actor,jsonb_build_object('type','save_inventory','vehicle',v||jsonb_build_object('stock_number',trim(p_command->>'stock_number'),'mileage',p_command->'mileage','color','','cost',combined,'recon',0,'price',p_command->'price','status','in_stock','acquired_on',p_command->'acquired_on')));
  insert into public.dmcrm_inventory_prep(org_id,id,items,revision) values(p_org,iid,coalesce((select jsonb_agg(jsonb_build_object('id',item->'id','description',item->'label','vendor','','amount',item->'amount','due_on','','done',false)) from jsonb_array_elements(app.data->'recon') item),'[]'::jsonb),1);
  k:='acquisition'; amount:=combined; label:='Acquired from '||app.source||' valuation'; info:=jsonb_strip_nulls(jsonb_build_object('seller',p_command->'seller','seller_customer_id',p_command->'seller_customer_id','approved_offer',app.data->'proposed_acv','target_retail',app.data->'target_value','purchase',p_command->'purchase','fees',p_command->'fees','acquired_on',p_command->'acquired_on','revision',app.revision));
 else
  iid:=(p_command->>'inventory_id')::uuid;
  select * into inv from public.dmcrm_inventory where id=iid and org_id=p_org and deleted_at is null for update;
  if inv.id is null then raise exception 'Refresh the stock workspace and use the current record.'; end if;
  if typ='reverse_stock_disposition' then
   sid:=(p_command->>'entry_id')::uuid;
   select * into src from public.dmcrm_stock_entries where id=sid and inventory_id=iid and org_id=p_org and kind='wholesale';
   if src.id is null or inv.status<>'sold' or exists(select 1 from public.dmcrm_stock_entries where kind='wholesale_reversal' and source_id=sid) then raise exception 'Refresh the stock workspace and use the current record.'; end if;
   update public.dmcrm_inventory set status='in_stock',updated_at=now() where id=iid;
   k:='wholesale_reversal'; amount:=-src.amount; label:=p_command->>'reason';
  elsif typ='dispose_stock' then
   if inv.status<>'in_stock' or exists(select 1 from public.dmcrm_opportunities where org_id=p_org and inventory_id=iid and status<>'lost') or exists(select 1 from public.dmcrm_trades where org_id=p_org and inventory_id=iid and status<>'returned' and deleted_at is null) then raise exception 'An active deal or trade is linked. Resolve it before wholesale disposition.'; end if;
   if (p_command->>'sold_on')::date not between inv.acquired_on and today then raise exception 'Review the amount, date and stock details.'; end if;
   k:='wholesale'; amount:=(p_command->>'proceeds')::numeric; label:=p_command->>'reason'; ref:=p_command->>'buyer';
   info:=jsonb_build_object('sold_on',p_command->>'sold_on','basis',inv.cost+inv.recon,'cost',inv.cost,'recon',inv.recon,'stock_number',inv.stock_number,'vehicle',concat_ws(' ',inv.year,inv.make,inv.model,nullif(inv.trim,'')));
   update public.dmcrm_inventory set status='sold',updated_at=now() where id=iid;
  elsif typ='review_stock_price' then
   if inv.price is distinct from (p_command->>'asking')::numeric or (p_command->>'expires')::date<today or not exists(select 1 from public.dmcrm_inventory_website l join public.vehicles v on v.id=l.website_id where l.inventory_id=iid and l.org_id=p_org and v.internet_price=(p_command->>'online')::numeric) then raise exception 'Refresh the stock workspace and use the current record.'; end if;
   k:='price_review';amount:=(p_command->>'online')::numeric; label:=p_command->>'reason';info:=jsonb_build_object('expires',p_command->>'expires','asking',inv.price);
  else
   if inv.status not in ('in_stock','pending') then raise exception 'Only costs for active stock can be posted or reversed.'; end if;
   if typ='reverse_stock_cost' then
    sid:=(p_command->>'entry_id')::uuid;
    select * into src from public.dmcrm_stock_entries where org_id=p_org and id=sid and inventory_id=iid and kind in ('opening','invoice','service');
    if src.id is null or exists(select 1 from public.dmcrm_stock_entries where kind='reversal' and source_id=sid) then raise exception 'Refresh the stock workspace and use the current record.'; end if;
    k:='reversal';amount:=-src.amount;label:=p_command->>'reason';
   else
    k:='invoice'; sid:=(p_command->>'order_id')::uuid; fid:=(p_command->>'file_id')::uuid;
    info:=jsonb_build_object('vendor',coalesce(p_command->>'vendor','')); label:=p_command->>'description';ref:=trim(p_command->>'reference');amount:=(p_command->>'amount')::numeric;
    if fid is not null and not exists(select 1 from public.dmcrm_deal_files where org_id=p_org and id=fid and inventory_id=iid) then raise exception 'Select a completed repair order or document linked to this vehicle.'; end if;
    if sid is not null then
     select * into ord from public.dmcrm_service_orders where id=sid and org_id=p_org and inventory_id=iid and kind='reconditioning' and status='completed';
     if ord.id is null or public.dmcrm_service_amount(ord.items,'actual_cost') is distinct from amount then raise exception 'Select a completed repair order or document linked to this vehicle.';end if;
     k:='service'; ref:='RO #'||ord.order_number;
    end if;
    if exists(select 1 from public.dmcrm_stock_entries e where e.org_id=p_org and e.inventory_id=iid and ((sid is not null and e.kind='service' and e.source_id=sid and not exists(select 1 from public.dmcrm_stock_entries r where r.kind='reversal' and r.source_id=e.id)) or (e.kind='invoice' and lower(coalesce(e.details->>'vendor',''))=lower(coalesce(p_command->>'vendor','')) and lower(e.reference)=lower(ref) and not exists(select 1 from public.dmcrm_stock_entries r where r.kind='reversal' and r.source_id=e.id)))) then raise exception 'This invoice or repair order has already been posted. Review its stock cost entry.';end if;
    if amount<=0 then raise exception 'Review the amount, date and stock details.';end if;
   end if;
   update public.dmcrm_inventory set recon=recon+amount,updated_at=now() where id=iid;
   update public.dmcrm_trades set recon=inv.recon+amount,revision=revision+1 where org_id=p_org and inventory_id=iid and status='retail' and deleted_at is null;
  end if;
 end if;
 insert into public.dmcrm_stock_entries(id,org_id,inventory_id,kind,amount,description,reference,source_id,file_id,details,created_by,request)
 values(rid,p_org,iid,k,amount,label,coalesce(ref,''),sid,fid,info,p_actor,p_command);
 return iid;
end $$;
revoke all on function public.dmcrm_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_command(uuid,uuid,jsonb) to service_role;
