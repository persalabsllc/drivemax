alter table public.dmcrm_opportunities
  add column agreed_quote_id uuid references public.dmcrm_quotes(id),
  add column paper_exception text check (length(paper_exception) between 8 and 500);
alter table public.dmcrm_deal_progress
  add column funding_owner_id uuid,
  add column funding_items jsonb not null default '[]' check (jsonb_typeof(funding_items)='array' and jsonb_array_length(funding_items)<=30),
  add foreign key (org_id,funding_owner_id) references public.dmcrm_staff(org_id,id);

create function public.dmcrm_apply_agreed_quote() returns trigger language plpgsql set search_path='' as $$
declare q public.dmcrm_quotes%rowtype;
begin
 if old.status in('sold','lost') and new.status not in('sold','lost') then
  new.agreed_quote_id:=null; new.paper_exception:=null;
 elsif new.status not in('sold','lost') and (new.inventory_id is distinct from old.inventory_id or
  new.vehicle_interest is distinct from old.vehicle_interest or new.vehicle_details->>'vin' is distinct from old.vehicle_details->>'vin' or
  new.trade is distinct from old.trade) then
  new.agreed_quote_id:=null; new.paper_exception:=null;
 elsif new.status='sold' and old.status<>'sold' then
  if new.agreed_quote_id is not null then
   select * into strict q from public.dmcrm_quotes where id=new.agreed_quote_id and org_id=new.org_id and opportunity_id=new.id and customer_id=new.customer_id;
   new.sale_snapshot:=jsonb_set(new.sale_snapshot,'{quote}',to_jsonb(q));
  elsif new.paper_exception is not null then
   new.sale_snapshot:=jsonb_set(new.sale_snapshot,'{quote}','null'::jsonb)||jsonb_build_object('paper_exception',new.paper_exception);
  end if;
 end if;
 return new;
end $$;
create trigger dmcrm_agreed_quote_snapshot before update on public.dmcrm_opportunities
 for each row execute function public.dmcrm_apply_agreed_quote();

-- Reuse the existing revision check, event writer and funding validation. A named finance
-- owner can update their own funding file while ordinary sales assignments retain their scope.
do $$ declare src text; a text:='a.role not in(''owner'',''manager'')'; scope text:='(a.role not in(''owner'',''manager'') and not (a.role=''finance'' and exists(select 1 from public.dmcrm_deal_progress g where g.org_id=p_org and g.id=rid and g.funding_owner_id=a.id)))'; segment text; original text;
begin
 select pg_get_functiondef('public.dmcrm_command_v17(uuid,uuid,jsonb)'::regprocedure) into src;
 segment:=substring(src from strpos(src,'if typ=''save_deal_progress'' then') for strpos(src,'elsif typ=''save_buyer_preferences'' then')-strpos(src,'if typ=''save_deal_progress'' then'));
 if segment is null or strpos(segment,'Manager access required for funding changes')=0 then raise exception 'Funding scope not found';end if;
 original:=segment; segment:=replace(segment,a,scope);
 execute replace(src,original,segment);
end $$;

alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_before_deal_jacket;
revoke all on function public.dmcrm_before_deal_jacket(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare typ text:=p_command->>'type'; o public.dmcrm_opportunities%rowtype; q public.dmcrm_quotes%rowtype;
 a public.dmcrm_staff%rowtype; g public.dmcrm_deal_progress%rowtype; owner_id uuid; pieces jsonb; piece jsonb; v jsonb:=p_command->'progress'; b text;
 incoming uuid; result uuid; detail text;
begin
 if typ='save_quote' and p_command?'expected_opportunity_updated_at' then
  perform 1 from public.dmcrm_opportunities where org_id=p_org and id=(p_command->>'opportunity_id')::uuid and customer_id=(p_command->>'customer_id')::uuid
    and updated_at=(p_command->>'expected_opportunity_updated_at')::timestamptz for update;
  if not found then raise exception 'The deal changed before the proposal was saved. Refresh and review the vehicle and figures.';end if;
 end if;
 if typ='accept_deal_quote' or (typ='close_opportunity' and p_command->>'outcome'='sold' and (p_command?'accepted_quote_id' or p_command?'paper_exception')) or typ='save_deal_progress' then
  select s.* into a from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.active and m.role=s.role
    where s.org_id=p_org and s.user_id=p_actor and s.active for share of s,m;
  if a.id is null then raise exception 'Active team membership required' using errcode='42501';end if;
  select * into o from public.dmcrm_opportunities where org_id=p_org and id=(p_command->>'id')::uuid for update;
  if o.id is null then
   if typ='save_deal_progress' then raise exception 'Assigned salesperson or manager required' using errcode='42501';end if;
   raise exception 'Opportunity unavailable';
  end if;
  if typ='save_deal_progress' then
   select * into g from public.dmcrm_deal_progress where id=o.id and org_id=p_org;
   owner_id:=case when v?'funding_owner_id' then (v->>'funding_owner_id')::uuid else g.funding_owner_id end;
   pieces:=coalesce(v->'funding_items',g.funding_items,'[]'::jsonb);
   if (owner_id is distinct from g.funding_owner_id and a.role not in('owner','manager')) or
      (pieces is distinct from coalesce(g.funding_items,'[]') and a.role not in('owner','manager') and not(a.role='finance' and a.id is not distinct from g.funding_owner_id))
    then raise exception 'Only the funding owner or a manager can change these funding details.';end if;
   if owner_id is not null and (owner_id is distinct from g.funding_owner_id) and not exists(select 1 from public.dmcrm_staff s where s.id=owner_id and s.org_id=p_org and s.active and s.role in('owner','manager','finance')) then raise exception 'Assign funding to an active finance manager or manager.';end if;
   if jsonb_typeof(pieces)<>'array' or jsonb_array_length(pieces)>30 then raise exception 'Check funding items';end if;
   for piece in select value from jsonb_array_elements(pieces) loop
    if piece->>'owner_id' is not null and not exists(select 1 from public.dmcrm_staff s where s.org_id=p_org and s.active and s.id=(piece->>'owner_id')::uuid) then raise exception 'Select an active team member';end if;
    if piece->>'document_id' is not null and not exists(select 1 from public.dmcrm_deal_files f where f.org_id=p_org and f.opportunity_id=o.id and f.id=(piece->>'document_id')::uuid) then raise exception 'Select a deal document for this stipulation.';end if;
   end loop;
   result:=public.dmcrm_before_deal_jacket(p_org,p_actor,p_command);
   update public.dmcrm_deal_progress set funding_owner_id=owner_id,funding_items=pieces where org_id=p_org and id=o.id;
   return result;
  end if;
  incoming:=coalesce(p_command->>'quote_id',p_command->>'accepted_quote_id')::uuid;
  if typ='close_opportunity' and o.status='sold' and o.agreed_quote_id is not distinct from incoming and o.paper_exception is not distinct from p_command->>'paper_exception' then return o.id;end if;
  if o.status in('sold','lost') then raise exception 'Closed opportunity is read-only';end if;
  if typ='accept_deal_quote' and a.role not in('owner','manager','finance') then raise exception 'Manager access required' using errcode='42501';end if;
  if a.role='sales' and (a.id is distinct from o.assigned_to or incoming is distinct from o.agreed_quote_id) then raise exception 'Manager access required' using errcode='42501';end if;
  if (p_command->>'expected_agreed_quote_id')::uuid is distinct from o.agreed_quote_id then raise exception 'The agreed proposal changed. Reopen the deal and review it again.';end if;
  if incoming is not null then
   select * into q from public.dmcrm_quotes where id=incoming and org_id=p_org and opportunity_id=o.id and customer_id=o.customer_id;
   if q.id is null or q.inventory_id is distinct from o.inventory_id or (o.inventory_id is null and q.vehicle<>o.vehicle_interest) or
     nullif(q.trade_input,'null'::jsonb) is distinct from nullif(o.trade,'null'::jsonb) then raise exception 'Select a saved proposal for the current vehicle and trade.';end if;
   v:=q.values;
   b:=concat_ws('/',round((v->>'price')::numeric*100),round((v->>'docFee')::numeric*100),round(coalesce((v->>'addOns')::numeric,0)*100),round((v->>'tradeAllowance')::numeric*100));
   if nullif(q.vehicle_details->>'vin','') is null or upper(q.vehicle_details->>'vin') is distinct from upper(coalesce((select i.vin from public.dmcrm_inventory i where i.id=o.inventory_id and i.org_id=p_org),o.vehicle_details->>'vin')) or
    (coalesce(v->>'taxMode','')<>'auto' and (coalesce(v->>'taxMode','')<>'manual' or coalesce(trim(v->>'taxReason'),'') in('','Previously saved estimate') or (v->>'reviewedTaxBasis') is distinct from b)) then
     raise exception 'Confirm the VIN and review tax before accepting this proposal.';end if;
   detail:='Agreed proposal '||q.id::text;
  else
   if typ='accept_deal_quote' or a.role not in('owner','manager') or coalesce(length(trim(p_command->>'paper_exception')),0) not between 8 and 500 then raise exception 'A manager must document the signed paper deal.';end if;
   detail:='Signed paper deal exception: '||(p_command->>'paper_exception');
  end if;
  update public.dmcrm_opportunities set agreed_quote_id=incoming,paper_exception=case when incoming is null then p_command->>'paper_exception' end,
   paperwork=case when agreed_quote_id is distinct from incoming or incoming is null then public.dmcrm_fi_paperwork(paperwork) else paperwork end,
   paperwork_revision=paperwork_revision+case when agreed_quote_id is distinct from incoming or incoming is null then 1 else 0 end
   where org_id=p_org and id=o.id;
  insert into public.dmcrm_activities(org_id,customer_id,opportunity_id,kind,body,created_by) values(p_org,o.customer_id,o.id,'system',detail,a.name);
  if typ='accept_deal_quote' then return o.id;end if;
 end if;
 return public.dmcrm_before_deal_jacket(p_org,p_actor,p_command);
end $$;
revoke all on function public.dmcrm_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_command(uuid,uuid,jsonb) to service_role;

-- Drafts belong to a single staff login and are never included in workspace exports.
create table public.dmcrm_desk_drafts (
 org_id uuid not null references public.dmcrm_orgs(id),
 user_id uuid not null references auth.users(id), draft_key text not null,
 anchor text not null check(length(anchor)<=2000), payload jsonb not null check(jsonb_typeof(payload)='object'),
 revision uuid not null, updated_at timestamptz not null default now(), primary key(org_id,user_id,draft_key)
);
alter table public.dmcrm_desk_drafts enable row level security;
revoke all on public.dmcrm_desk_drafts from public,anon,authenticated;
grant select,insert,update,delete on public.dmcrm_desk_drafts to service_role;


-- An explicit agreement may refer to an earlier proposal on the same vehicle.
do $$ declare body text; previous text:='else select id into latest_id from public.dmcrm_quotes where'; begin
 select pg_get_functiondef('public.dmcrm_command_before_product_pricing(uuid,uuid,jsonb)'::regprocedure) into body;
 if strpos(body,previous)=0 then raise exception 'Current protection proposal lookup missing';end if;
 execute replace(body,previous,'elsif o.agreed_quote_id is not null then latest_id:=o.agreed_quote_id; else select id into latest_id from public.dmcrm_quotes where');
end $$;


create function public.dmcrm_discard_closed_drafts() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from public.dmcrm_desk_drafts where org_id=new.org_id and draft_key=new.id::text;
 return new;
end $$;
create trigger dmcrm_clear_closed_drafts after update of status on public.dmcrm_opportunities for each row
 when (new.status in('sold','lost') and old.status is distinct from new.status)
 execute function public.dmcrm_discard_closed_drafts();
revoke all on function public.dmcrm_discard_closed_drafts(),public.dmcrm_apply_agreed_quote() from public,anon,authenticated,service_role;

create function public.dmcrm_validate_draft_owner() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.role=s.role
 where s.org_id=new.org_id and s.user_id=new.user_id and s.active and m.active and s.role in('owner','manager','finance') for share of s,m;
 if not found then raise exception 'Desking access required' using errcode='42501';end if;
 if new.draft_key<>'quick' then
  perform 1 from public.dmcrm_opportunities o where o.org_id=new.org_id and o.id=new.draft_key::uuid and o.status not in('sold','lost') for share;
  if not found then raise exception 'Closed opportunity is read-only';end if;
 end if;
 return new;
end $$;
create trigger dmcrm_validate_private_draft before insert or update on public.dmcrm_desk_drafts for each row execute function public.dmcrm_validate_draft_owner();
revoke all on function public.dmcrm_validate_draft_owner() from public,anon,authenticated,service_role;
