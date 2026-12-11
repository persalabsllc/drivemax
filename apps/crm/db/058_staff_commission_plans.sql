-- Staff rates and deal earnings stay within the existing RLS-protected payroll tables.
-- Commission rows created before this migration retain their original amounts.
create function public.dmcrm_valid_commission_rule(rule jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare rate numeric;
begin
  if rule = 'null'::jsonb then return true; end if;
  if jsonb_typeof(rule) is distinct from 'object' then return false; end if;
  if not (rule ?& array['mode','value'])
     or (rule - array['mode','value']) <> '{}'::jsonb
     or jsonb_typeof(rule->'value') is distinct from 'number'
     or (rule->>'mode') is null or rule->>'mode' not in ('percent','flat') then return false; end if;
  rate := (rule->>'value')::numeric;
  return rate = round(rate,2) and rate between 0 and case rule->>'mode' when 'percent' then 100 else 1000000 end;
end $$;

create function public.dmcrm_valid_commission_plan(plan jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(plan) is distinct from 'object' then return false; end if;
  return plan ?& array['sales','fi'] and (plan - array['sales','fi']) = '{}'::jsonb
    and public.dmcrm_valid_commission_rule(plan->'sales') and public.dmcrm_valid_commission_rule(plan->'fi');
end $$;

alter table public.dmcrm_staff
  add column commission_plan jsonb not null default '{"sales":null,"fi":null}'::jsonb
    check (public.dmcrm_valid_commission_plan(commission_plan)),
  add column commission_plan_revision integer not null default 0 check (commission_plan_revision >= 0);
alter table public.dmcrm_commissions add column plan_snapshot jsonb
  check (plan_snapshot is null or (
    jsonb_typeof(plan_snapshot) = 'object' and plan_snapshot ? 'source'
    and jsonb_typeof(plan_snapshot->'source')='string' and plan_snapshot->>'source' in ('default','staff')
    and public.dmcrm_valid_commission_rule(plan_snapshot - 'source')
  ));

create function public.dmcrm_commission_rule(plan jsonb, category text) returns jsonb
language sql immutable set search_path='' as $$
  select case when (plan->category) is null or (plan->category) = 'null'::jsonb then
    jsonb_build_object('mode','percent','value',case category when 'sales' then 25 else 5 end,'source','default')
  else (plan->category) || jsonb_build_object('source','staff') end
$$;

-- This is the original front/F&I gross formula with an explicit per-entry rate.
-- Priced flats and a zero rate do not depend on missing gross inputs.
create function public.dmcrm_commission_amount(p_sale jsonb,p_category text,rule jsonb) returns numeric
language plpgsql immutable set search_path='' as $$
declare
  q jsonb:=nullif(p_sale->'snapshot'->'quote','null'); v jsonb; a jsonb:=p_sale->'accounting';
  vehicle jsonb; trade_data jsonb; item jsonb; cost numeric; recon numeric; basis numeric;
  revenue numeric:=0; costs numeric:=0; product_cost numeric; rate numeric:=(rule->>'value')::numeric;
begin
  if p_category not in ('sales','fi') then return 0; end if;
  if rule->>'mode'='flat' or rate=0 then return rate; end if;
  if q is null then return null; end if;
  v:=q->'values';
  if p_category='sales' then
    vehicle:=coalesce(nullif(q->'vehicle_details','null'),p_sale#>'{snapshot,opportunity,vehicle_details}');
    cost:=coalesce((a->>'vehicle_cost')::numeric,(vehicle->>'cost')::numeric);
    recon:=coalesce((a->>'recon')::numeric,(vehicle->>'recon')::numeric);
    if cost is null or recon is null then return null; end if;
    basis:=(v->>'price')::numeric-cost-recon+coalesce((v->>'addOns')::numeric,0)
      -coalesce((a->>'accessory_cost')::numeric,0)-coalesce((a->>'other_cost')::numeric,0)
      -coalesce((a->>'lender_fees')::numeric,0)-coalesce((a->>'pack')::numeric,0);
    trade_data:=coalesce(nullif(q->'trade_snapshot','null'),nullif(p_sale#>'{snapshot,opportunity,trade}','null'));
    if trade_data is not null then
      basis:=basis+coalesce((v->>'acv')::numeric,(trade_data->>'acv')::numeric)
                  -coalesce((v->>'tradeAllowance')::numeric,(trade_data->>'allowance')::numeric);
    end if;
  else
    if jsonb_typeof(v->'products')='array' then
      for item in select value from jsonb_array_elements(v->'products') loop
        revenue:=revenue+(item->>'price')::numeric;
        product_cost:=case
          when jsonb_typeof(item->'pricing_snapshot')='object' then (item->>'cost')::numeric
          when a->'product_costs' ? (item->>'id') then (a->'product_costs'->>(item->>'id'))::numeric
          else (item->>'cost')::numeric end;
        if product_cost is null then return null; end if;
        costs:=costs+product_cost;
      end loop;
    else
      revenue:=coalesce((v->>'serviceContract')::numeric,0);
      if revenue<>0 then
        costs:=(a->>'legacy_product_cost')::numeric;
        if costs is null then return null; end if;
      end if;
    end if;
    basis:=round(revenue-costs,2)+coalesce((a->>'finance_reserve')::numeric,0);
  end if;
  return round(greatest(round(basis,2),0)*rate/100,2);
end $$;

create or replace function public.dmcrm_default_commission(p_sale jsonb,p_category text) returns numeric
language sql immutable set search_path='' as $$
  select public.dmcrm_commission_amount(p_sale,p_category,public.dmcrm_commission_rule(null,p_category))
$$;

create or replace function public.dmcrm_seed_commissions() returns trigger
language plpgsql security definer set search_path='' as $$
declare who public.dmcrm_staff%rowtype; category text; rule jsonb; earned numeric;
begin
  if new.status <> 'sold' then return new; end if;
  select * into who from public.dmcrm_staff where org_id=new.org_id and id=(new.snapshot#>>'{salesperson,id}')::uuid for share;
  if not found then return new; end if;
  foreach category in array array['sales','fi'] loop
    rule:=public.dmcrm_commission_rule(who.commission_plan,category);
    earned:=public.dmcrm_commission_amount(to_jsonb(new),category,rule);
    insert into public.dmcrm_commissions(id,org_id,sale_id,staff_id,staff_name,category,amount,calculation,pending,plan_snapshot)
    values(gen_random_uuid(),new.org_id,new.id,who.id,who.name,category,coalesce(earned,0),'default',earned is null,rule);
  end loop;
  return new;
end $$;

-- Keep the original accounting writer, paid-amount checks, revision, ledger and
-- history intact. The server derives rates from the actual recipient, never the client.
create or replace function public.dmcrm_command_v10(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.dmcrm_sales%rowtype; previous public.dmcrm_commissions%rowtype;
  item jsonb; entries jsonb:='[]'; rule jsonb; staff_plan jsonb; earned numeric; rid uuid;
begin
  if p_command->>'type' <> 'save_accounting' then return public.dmcrm_command_v9(p_org,p_actor,p_command); end if;
  if not exists(select 1 from public.dmcrm_members m join public.dmcrm_staff st on st.org_id=m.org_id and st.user_id=m.user_id
      where m.org_id=p_org and m.user_id=p_actor and m.active and st.active and st.role in('owner','manager'))
    then raise exception 'Manager access required' using errcode='42501'; end if;
  select * into s from public.dmcrm_sales where org_id=p_org and id=(p_command->>'sale_id')::uuid for update;
  if s.id is null then raise exception 'Sale unavailable' using errcode='42501'; end if;
  s.accounting:=p_command->'accounting';
  if jsonb_typeof(p_command->'commissions') is distinct from 'array' or jsonb_array_length(p_command->'commissions')>50
    then raise exception 'Invalid accounting'; end if;
  for item in select value from jsonb_array_elements(p_command->'commissions') loop
    if coalesce(item->>'calculation','manual') not in('default','manual') then raise exception 'Invalid commission calculation'; end if;
    select * into previous from public.dmcrm_commissions
      where org_id=p_org and sale_id=s.id and id=(item->>'id')::uuid for update;
    if previous.paid_amount>0 and (previous.staff_id is distinct from (item->>'staff_id')::uuid or previous.category is distinct from item->>'category')
      then raise exception 'Paid commission recipient and category must be retained'; end if;
    if item->>'calculation'='default' then
      if item->>'category' not in('sales','fi') then raise exception 'Only sales and F&I use default commissions'; end if;
      if previous.calculation='default' and previous.staff_id=(item->>'staff_id')::uuid and previous.category=item->>'category' then
        rule:=coalesce(previous.plan_snapshot,public.dmcrm_commission_rule(null,previous.category));
      else
        select commission_plan into staff_plan from public.dmcrm_staff
          where org_id=p_org and id=(item->>'staff_id')::uuid for share;
        if not found then raise exception 'Select a dealership team member'; end if;
        rule:=public.dmcrm_commission_rule(staff_plan,item->>'category');
      end if;
      earned:=public.dmcrm_commission_amount(to_jsonb(s),item->>'category',rule);
      if (item->>'paid_amount')::numeric>coalesce(earned,0) then raise exception 'Default commission is below the paid amount. Review costs or keep the agreed amount as a manual entry.'; end if;
      item:=item||jsonb_build_object('amount',coalesce(earned,0),'pending',earned is null,'plan_snapshot',rule);
    else
      item:=item||jsonb_build_object('calculation','manual','pending',false,'plan_snapshot',null);
    end if;
    entries:=entries||jsonb_build_array(item);
  end loop;
  rid:=public.dmcrm_command_v9(p_org,p_actor,jsonb_set(p_command,'{commissions}',entries));
  for item in select value from jsonb_array_elements(entries) loop
    update public.dmcrm_commissions set calculation=item->>'calculation',pending=(item->>'pending')::boolean,
      plan_snapshot=nullif(item->'plan_snapshot','null'::jsonb)
    where org_id=p_org and sale_id=rid and id=(item->>'id')::uuid;
  end loop;
  return rid;
end $$;

create function public.dmcrm_save_staff_commission_plan(p_org uuid,p_actor uuid,p_staff uuid,p_revision jsonb,p_plan jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor public.dmcrm_staff%rowtype; target public.dmcrm_staff%rowtype;
begin
  select s.* into actor from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id
    where m.org_id=p_org and m.user_id=p_actor and m.active and s.active and s.role=m.role for share of s,m;
  if actor.id is null then raise exception 'Active team membership required' using errcode='42501'; end if;
  if actor.role not in('owner','manager') then raise exception 'You cannot change this staff commission plan' using errcode='42501'; end if;
  select * into target from public.dmcrm_staff where org_id=p_org and id=p_staff for update;
  if not found then raise exception 'Team member unavailable' using errcode='42501'; end if;
  if actor.role='manager' and (target.id=actor.id or target.role<>'sales')
    then raise exception 'You cannot change this staff commission plan' using errcode='42501'; end if;
  if not public.dmcrm_valid_commission_plan(p_plan) then raise exception 'Invalid staff commission plan'; end if;
  if p_revision is distinct from to_jsonb(target.commission_plan_revision)
    then raise exception 'Commission plan changed in another session. Reload before saving.' using errcode='40001'; end if;
  if target.commission_plan is distinct from p_plan then
    update public.dmcrm_staff set commission_plan=p_plan,commission_plan_revision=commission_plan_revision+1
      where org_id=p_org and id=p_staff;
    insert into public.dmcrm_audit(org_id,actor,action,record_id) values(p_org,p_actor,'save_staff_commission_plan',p_staff);
  end if;
  return p_staff;
end $$;

alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_before_staff_commission_plan;
revoke all on function public.dmcrm_before_staff_commission_plan(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare staff_id uuid; profile jsonb:=p_command->'staff'; revision jsonb;
begin
  if p_command->>'type'='save_staff_commission_plan' then
    return public.dmcrm_save_staff_commission_plan(p_org,p_actor,(p_command->>'id')::uuid,p_command->'revision',p_command->'plan');
  end if;
  staff_id:=public.dmcrm_before_staff_commission_plan(p_org,p_actor,p_command);
  if p_command->>'type'='save_staff' and profile ? 'commission_plan' then
    revision:=profile->'commission_plan_revision';
    if (p_command->>'id') is null and revision is null then revision:='0'::jsonb; end if;
    perform public.dmcrm_save_staff_commission_plan(p_org,p_actor,staff_id,revision,profile->'commission_plan');
  end if;
  return staff_id;
end $$;
revoke all on function public.dmcrm_valid_commission_rule(jsonb),public.dmcrm_valid_commission_plan(jsonb),
  public.dmcrm_commission_rule(jsonb,text),public.dmcrm_commission_amount(jsonb,text,jsonb),
  public.dmcrm_save_staff_commission_plan(uuid,uuid,uuid,jsonb,jsonb),public.dmcrm_command(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
-- The table checks can also run in service-role statements; these validate inputs only.
grant execute on function public.dmcrm_valid_commission_rule(jsonb),public.dmcrm_valid_commission_plan(jsonb),
  public.dmcrm_command(uuid,uuid,jsonb) to service_role;
