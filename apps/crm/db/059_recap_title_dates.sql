-- The day the dealership physically received the stock title is independent of
-- sale, DMV submission, document upload, and the older title-reviewed checkbox.
alter table public.dmcrm_inventory_prep add column title_received_on date,
  add constraint dmcrm_stock_title_date_reviewed check (title_received_on is null or title_received);
alter table public.dmcrm_title_cases add column manual_purchase_on date,
  add column manual_title_received_on date,
  add column manual_dates_reference text not null default '' check (length(manual_dates_reference)<=250),
  add constraint dmcrm_manual_purchase_before_sale check (manual_purchase_on is null or manual_purchase_on<=sold_on);

-- Resolve the vehicle from the sale's frozen identity. A quote for a different
-- or unverified VIN/stock cannot supply a stock ID or a purchase date.
create function public.dmcrm_recap_stock_source(snap jsonb, sold date)
returns table(inventory_id text, vin text, stock_number text, purchase_on date)
language plpgsql immutable set search_path='' as $$
declare
  opp jsonb:=snap->'opportunity'; q jsonb:=snap->'quote';
  oid text:=nullif(opp->>'inventory_id',''); qid text:=nullif(q->>'inventory_id','');
  ov text:=nullif(upper(btrim(opp#>>'{vehicle_details,vin}')),'');
  qv text:=nullif(upper(btrim(q#>>'{vehicle_details,vin}')),'');
  os text:=nullif(upper(btrim(opp#>>'{vehicle_details,stock_number}')),'');
  qs text:=nullif(upper(btrim(q#>>'{vehicle_details,stock_number}')),'');
  matches_quote boolean; raw_date text; parsed date;
begin
  matches_quote:=(oid is null or qid is null or oid=qid)
    and (ov is null or qv is null or ov=qv) and (os is null or qs is null or os=qs)
    and (coalesce(oid=qid,false) or coalesce(ov=qv,false) or coalesce(os=qs,false));
  inventory_id:=coalesce(oid,case when matches_quote then qid end);
  vin:=coalesce(ov,case when matches_quote then qv end);
  stock_number:=coalesce(os,case when matches_quote then qs end);
  foreach raw_date in array array[opp#>>'{vehicle_details,acquired_on}',case when matches_quote then q#>>'{vehicle_details,acquired_on}' end] loop
    if raw_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin
        parsed:=raw_date::date;
        if parsed<=sold then purchase_on:=parsed; exit; end if;
      exception when datetime_field_overflow or invalid_datetime_format then null;
      end;
    end if;
  end loop;
  return next;
end $$;
revoke all on function public.dmcrm_recap_stock_source(jsonb,date) from public,anon,authenticated,service_role;

alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_before_recap_title_dates;
revoke all on function public.dmcrm_before_recap_title_dates(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  typ text:=p_command->>'type'; rid uuid; actor public.dmcrm_staff%rowtype;
  prep public.dmcrm_inventory_prep%rowtype; inv public.dmcrm_inventory%rowtype;
  c public.dmcrm_title_cases%rowtype; sale public.dmcrm_sales%rowtype; src record;
  today date:=(now() at time zone 'America/New_York')::date;
  receipt date; purchase date; reviewed boolean; ref text; before_dates jsonb; after_dates jsonb;
begin
  if typ not in ('save_stock_title_receipt','save_manual_title_dates','save_inventory_prep','save_inventory') then
    return public.dmcrm_before_recap_title_dates(p_org,p_actor,p_command);
  end if;
  select s.* into actor from public.dmcrm_staff s join public.dmcrm_members m on m.user_id=s.user_id and m.org_id=s.org_id and m.role=s.role
    where s.org_id=p_org and s.user_id=p_actor and s.active and m.active for share of s,m;
  if actor.id is null then raise exception 'CRM membership required' using errcode='42501'; end if;
  rid:=(p_command->>'id')::uuid;

  if typ='save_manual_title_dates' then
    if actor.role not in('owner','manager','finance') then raise exception 'A manager or the assigned finance staff member must review these dates.' using errcode='42501'; end if;
    select * into c from public.dmcrm_title_cases where org_id=p_org and id=rid;
    if not found then raise exception 'Title case unavailable' using errcode='42501'; end if;
    perform 1 from public.dmcrm_opportunities where org_id=p_org and id=c.opportunity_id and customer_id=c.customer_id
      and (actor.role in('owner','manager') or assigned_to=actor.id) for share;
    if not found then raise exception 'Assigned salesperson or manager required' using errcode='42501'; end if;
    select * into sale from public.dmcrm_sales where org_id=p_org and id=c.sale_id and opportunity_id=c.opportunity_id and customer_id=c.customer_id for share;
    if not found or sale.status<>'sold' then raise exception 'Unwound sale is read-only'; end if;
    select * into c from public.dmcrm_title_cases where org_id=p_org and id=rid for update;
    if c.revision is distinct from (p_command->>'revision')::integer then raise exception 'Record changed. Refresh before saving.' using errcode='40001'; end if;
    if not (p_command ?& array['purchase_on','title_received_on']) then raise exception 'Review the dates and paperwork reference.'; end if;
    select * into src from public.dmcrm_recap_stock_source(sale.snapshot,sale.sold_on);
    if src.inventory_id is not null then raise exception 'Record these dates on the linked inventory unit.'; end if;
    purchase:=(p_command->>'purchase_on')::date; receipt:=(p_command->>'title_received_on')::date;
    ref:=btrim(coalesce(p_command->>'reference',''));
    if length(ref)>250 or (p_command ? 'reference' and jsonb_typeof(p_command->'reference') <> 'string') then raise exception 'Review the dates and paperwork reference.'; end if;
    if purchase is not null and src.purchase_on is not null then raise exception 'The purchase date is already recorded on the sale.'; end if;
    if purchase>sale.sold_on then raise exception 'The purchase date cannot be after the sale date.'; end if;
    if receipt>today then raise exception 'The title receipt date cannot be in the future.'; end if;
    before_dates:=jsonb_build_object('purchase_on',c.manual_purchase_on,'title_received_on',c.manual_title_received_on,'reference',c.manual_dates_reference);
    after_dates:=jsonb_build_object('purchase_on',purchase,'title_received_on',receipt,'reference',ref);
    if before_dates is distinct from after_dates then
      update public.dmcrm_title_cases set manual_purchase_on=purchase,manual_title_received_on=receipt,manual_dates_reference=ref,
        revision=revision+1,updated_at=now() where org_id=p_org and id=rid;
      insert into public.dmcrm_title_events(org_id,case_id,event,actor_name,detail)
        values(p_org,rid,'Manual acquisition dates reviewed',actor.name,jsonb_build_object('before',before_dates,'after',after_dates));
    end if;
    return rid;
  end if;

  if actor.role not in ('owner','manager') then raise exception 'Manager access required' using errcode='42501'; end if;
  -- The original stock workflow serializes by organization before locking any unit.
  perform pg_advisory_xact_lock(hashtextextended('dmcrm-stock:'||p_org::text,0));
  if typ='save_inventory' then
    select * into inv from public.dmcrm_inventory where org_id=p_org and id=rid for update;
    if inv.id is not null and p_command ? 'expected_acquired_on'
      and inv.acquired_on is distinct from (p_command->>'expected_acquired_on')::date then
      raise exception 'Record changed. Refresh before saving.' using errcode='40001';
    end if;
    if inv.id is not null and inv.acquired_on is distinct from (p_command#>>'{vehicle,acquired_on}')::date and exists (
      select 1 from public.dmcrm_sales s cross join lateral public.dmcrm_recap_stock_source(s.snapshot,s.sold_on) f
      where s.org_id=p_org and s.status='sold' and s.sold_on<(p_command#>>'{vehicle,acquired_on}')::date and f.inventory_id=rid::text
        and (f.vin is null or f.vin=upper(btrim(inv.vin))) and (f.stock_number is null or f.stock_number=upper(btrim(inv.stock_number)))
    ) then raise exception 'The purchase date cannot be after the sale date.'; end if;
    return public.dmcrm_before_recap_title_dates(p_org,p_actor,p_command);
  end if;

  if typ='save_inventory_prep' and (p_command->>'sync_recon')::boolean then
    raise exception 'Post actual costs from the stock workspace. Preparation items are estimates.';
  end if;

  -- Share the existing preparation lock with the dedicated sold-stock correction;
  -- neither can replace facts saved by the other using an old revision.
  perform pg_advisory_xact_lock(hashtextextended('dmcrm:save_inventory_prep:'||rid::text,0));
  perform 1 from public.dmcrm_inventory where org_id=p_org and id=rid and deleted_at is null for share;
  if not found then raise exception 'Vehicle unavailable' using errcode='42501'; end if;
  select * into prep from public.dmcrm_inventory_prep where org_id=p_org and id=rid for update;
  if coalesce(prep.revision,0) is distinct from (p_command->>'revision')::integer then
    raise exception 'Record changed. Refresh before saving.' using errcode='40001';
  end if;

  if typ='save_stock_title_receipt' then
    if not (p_command ? 'received_on') then raise exception 'Review the dates and paperwork reference.'; end if;
    receipt:=(p_command->>'received_on')::date;
    if receipt>today then raise exception 'The title receipt date cannot be in the future.'; end if;
    if receipt is not distinct from prep.title_received_on then return rid; end if;
    insert into public.dmcrm_inventory_prep(id,org_id,title_received,title_received_on,revision)
      values(rid,p_org,true,receipt,1) on conflict(id) do update set
      title_received=public.dmcrm_inventory_prep.title_received or excluded.title_received_on is not null,
      title_received_on=excluded.title_received_on,revision=public.dmcrm_inventory_prep.revision+1,updated_at=now();
  else
    receipt:=case when (p_command->'prep') ? 'title_received_on' then (p_command#>>'{prep,title_received_on}')::date else prep.title_received_on end;
    if receipt>today then raise exception 'The title receipt date cannot be in the future.'; end if;
    reviewed:=coalesce((p_command#>>'{prep,title_received}')::boolean,false) or receipt is not null;
    -- When clearing an old receipt, the existing upsert still sees its old date.
    -- Release the reviewed flag and the date together after the upsert succeeds.
    perform public.dmcrm_before_recap_title_dates(p_org,p_actor,
      jsonb_set(p_command,'{prep,title_received}',to_jsonb(reviewed or prep.title_received_on is not null)));
    update public.dmcrm_inventory_prep set title_received_on=receipt,title_received=reviewed,
      revision=case when prep.id is null then 1 else revision end where org_id=p_org and id=rid;
  end if;
  if receipt is distinct from prep.title_received_on then
    insert into public.dmcrm_audit(org_id,actor,action,record_id) values(p_org,p_actor,'save_stock_title_receipt',rid);
  end if;
  return rid;
end $$;
revoke all on function public.dmcrm_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_command(uuid,uuid,jsonb) to service_role;
