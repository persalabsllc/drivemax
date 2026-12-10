-- State held separately from inventory edits and quote revisions.
alter table public.dmcrm_inventory add column guide_terms jsonb, add column guide_revision integer not null default 0;
alter table public.dmcrm_opportunities add column guide_terms jsonb, add column guide_revision integer not null default 0;
create table public.dmcrm_guide_history (
 id uuid primary key default gen_random_uuid(), org_id uuid not null, scope text not null check(scope in('stock','deal')), target_id uuid not null,
 revision integer not null, terms jsonb not null, reason text not null, actor_id uuid not null, created_at timestamptz not null default now(),
 unique(org_id,scope,target_id,revision)
);
alter table public.dmcrm_guide_history enable row level security;
revoke all on public.dmcrm_guide_history from public,anon,authenticated;
grant select on public.dmcrm_guide_history to service_role;
create function public.dmcrm_save_guide_terms(p_org uuid,p_actor uuid,p_values jsonb) returns void language plpgsql security definer set search_path='' as $$
declare r text; target uuid := (p_values->>'id')::uuid; scope text:=p_values->>'scope'; ver integer := (p_values->>'revision')::int; terms jsonb:=p_values->'terms'; affected int;
begin
 select m.role into r from public.dmcrm_members m join public.dmcrm_staff s on s.org_id=m.org_id and s.user_id=m.user_id and s.role=m.role and s.active where m.org_id=p_org and m.user_id=p_actor and m.active for share of m,s;
 if r is null or r not in('owner','manager','finance') or (scope='stock' and r='finance') then raise exception 'Permission denied' using errcode='42501';end if;
 if length(trim(coalesce(p_values->>'reason',''))) not between 3 and 500 or scope not in('deal','stock') or jsonb_typeof(terms) is distinct from 'object' or coalesce(terms->>'warranty','') not in('dealer','as_is','implied') or coalesce(terms->>'guideLanguage','') not in('en','es') then raise exception 'Invalid Guide';end if;
 if scope='stock' then
  perform 1 from public.dmcrm_inventory where org_id=p_org and id=target and deleted_at is null and status<>'sold' for update;
  if not found then raise exception 'Stock unavailable';end if;
  update public.dmcrm_inventory set guide_terms=terms,guide_revision=ver+1 where org_id=p_org and id=target and guide_revision=ver;
 else
  perform 1 from public.dmcrm_opportunities where org_id=p_org and id=target and status not in('sold','lost') for update;
  if not found then raise exception 'Deal closed';end if;
  update public.dmcrm_opportunities set guide_terms=terms,guide_revision=ver+1 where org_id=p_org and id=target and guide_revision=ver;
 end if;
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Guide changed' using errcode='40001';end if;
 insert into public.dmcrm_guide_history(org_id,scope,target_id,revision,terms,reason,actor_id) values(p_org,scope,target,ver+1,terms,p_values->>'reason',p_actor);
end $$;
revoke all on function public.dmcrm_save_guide_terms(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_save_guide_terms(uuid,uuid,jsonb) to service_role;
create function public.dmcrm_freeze_deal_guide() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.inventory_id is distinct from new.inventory_id or (old.status='sold' and new.status<>'sold') then
   new.guide_terms:=null;new.guide_revision:=old.guide_revision+1;
 end if;
 if new.status='sold' and old.status<>'sold' and new.guide_terms is null then
   select guide_terms into new.guide_terms from public.dmcrm_inventory where org_id=new.org_id and id=new.inventory_id for share;
   if new.guide_terms is null then new.guide_terms:=$default${"warranty": "dealer", "warrantyType": "limited", "labor": "100", "parts": "100", "systems": "Engine: internally lubricated, moving components only.\nTransmission: internally lubricated, moving components only.\nMechanical failure only. No deductible. Other components excluded; see written warranty.", "duration": "14 days or 500 miles after delivery, whichever occurs first.", "systemsEs": "Motor y transmisión: solo componentes móviles internos lubricados. Solo fallas mecánicas. Sin deducible. Otros componentes excluidos; consulte la garantía escrita.", "durationEs": "14 días o 500 millas después de la entrega, lo que ocurra primero.", "guideLanguage": "en", "serviceContract": true, "manufacturerWarranty": false, "manufacturerUsedWarranty": false, "otherUsedWarranty": false}$default$::jsonb; end if;
 end if;
 return new;
end $$;
create trigger dmcrm_freeze_deal_guide before update of status,inventory_id on public.dmcrm_opportunities for each row execute function public.dmcrm_freeze_deal_guide();

alter table public.dmcrm_title_cases add column clerk_staff_id uuid, add column signed_jacket_file_id uuid, add column filing_due_on date, add column evidence jsonb not null default '{}';
create table public.dmcrm_tag_stock (
 id uuid primary key default gen_random_uuid(), org_id uuid not null, number text not null, received_on date not null,
 state text not null default 'on_hand' check(state in('on_hand','issued','void')), case_id uuid, tag_id uuid,
 note text not null default '', void_reason text not null default '', voided_on date, created_by uuid, updated_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(org_id,number), foreign key(org_id,case_id) references public.dmcrm_title_cases(org_id,id)
);
alter table public.dmcrm_tag_stock enable row level security;
revoke all on public.dmcrm_tag_stock from public,anon,authenticated;
grant select on public.dmcrm_tag_stock to service_role;
-- Historical tag receipts were not recorded. Do not invent their receipt dates.
alter table public.dmcrm_tag_stock alter column received_on drop not null;
insert into public.dmcrm_tag_stock(org_id,number,received_on,state,case_id,tag_id,note)
 select org_id,replace(number,'-',''),null,case when status='void' then 'void' else 'issued' end,case_id,id,'Legacy issuance; physical receipt date unrecorded' from public.dmcrm_temp_tags;

create function public.dmcrm_tag_stock_action(p_org uuid,p_actor uuid,p_action text,p_numbers text[],p_date date,p_note text) returns void language plpgsql security definer set search_path='' as $$
declare n text; role_name text;
begin
 select m.role into role_name from public.dmcrm_members m join public.dmcrm_staff s on s.org_id=m.org_id and s.user_id=m.user_id and s.role=m.role and s.active where m.org_id=p_org and m.user_id=p_actor and m.active for share of m,s;
 if role_name is null or role_name not in('owner','manager') then raise exception 'Manager required' using errcode='42501';end if;
 if coalesce(cardinality(p_numbers),0) not between 1 and 500 or p_action not in('receive','void') or p_date is null or p_date>(now() at time zone 'America/New_York')::date or length(p_note)>500 then raise exception 'Invalid tag information';end if;
 foreach n in array p_numbers loop
  n:=replace(upper(trim(n)),'-','');
  if n!~'^[A-Z0-9]{1,40}$' then raise exception 'Invalid number';end if;
  if p_action='receive' then
   insert into public.dmcrm_tag_stock(org_id,number,received_on,created_by,updated_by,note) values(p_org,n,p_date,p_actor,p_actor,coalesce(p_note,''));
  else
   if length(trim(coalesce(p_note,'')))<3 then raise exception 'Void reason required';end if;
   update public.dmcrm_tag_stock set state='void',voided_on=p_date,void_reason=trim(p_note),updated_by=p_actor,updated_at=now() where org_id=p_org and number=n and state='on_hand' and received_on<=p_date;
   if not found then raise exception 'Only on-hand stock can be voided';end if;
  end if;
 end loop;
end $$;
revoke all on function public.dmcrm_tag_stock_action(uuid,uuid,text,text[],date,text) from public,anon,authenticated;
grant execute on function public.dmcrm_tag_stock_action(uuid,uuid,text,text[],date,text) to service_role;

create function public.dmcrm_use_received_tag() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (replace(old.number,'-','')<>replace(new.number,'-','') or old.issued_on<>new.issued_on) then raise exception 'Recorded tag identity is fixed; void and record the correct tag.'; end if;
 if tg_op='INSERT' then
  update public.dmcrm_tag_stock set state=case when new.status='void' then 'void' else 'issued' end,tag_id=new.id,case_id=new.case_id,updated_at=now() where org_id=new.org_id and number=replace(new.number,'-','') and state='on_hand' and received_on<=new.issued_on;
  if not found then raise exception 'Receive this tag into stock before issuing it.';end if;
 elsif new.status='void' and old.status<>'void' then
  update public.dmcrm_tag_stock set state='void',voided_on=new.closed_on,void_reason=new.notes,updated_at=now() where org_id=new.org_id and tag_id=new.id;
 end if;
 return new;
end $$;
-- The issuing command uses INSERT ... ON CONFLICT DO UPDATE. AFTER triggers observe the final operation.
create trigger dmcrm_use_received_tag after insert or update on public.dmcrm_temp_tags for each row execute function public.dmcrm_use_received_tag();

-- The same opportunity can be resold after an unwind. Do not reuse its previous buyer packet.
create function public.dmcrm_file_for_title(p_org uuid,p_case uuid,p_file uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.dmcrm_title_cases c join public.dmcrm_deal_files f on f.org_id=c.org_id and f.opportunity_id=c.opportunity_id and f.customer_id=c.customer_id
 where c.id=p_case and c.org_id=p_org and f.id=p_file and
 case when exists(select 1 from public.dmcrm_title_documents d where d.org_id=p_org and d.file_id=f.id)
 then exists(select 1 from public.dmcrm_title_documents d where d.org_id=p_org and d.file_id=f.id and d.case_id=c.id)
 else c.sale_id=(select s.id from public.dmcrm_sales s where s.org_id=p_org and s.opportunity_id=c.opportunity_id and (s.unwound_at is null or f.created_at<=s.unwound_at) order by s.created_at,s.id limit 1) end);
$$;
revoke all on function public.dmcrm_file_for_title(uuid,uuid,uuid) from public,anon,authenticated,service_role;

alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_command_before_paperwork_controls;
revoke all on function public.dmcrm_command_before_paperwork_controls(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; v jsonb:=p_command->'values'; c public.dmcrm_title_cases%rowtype; k text; e jsonb; fid uuid; staff uuid;
begin
 if p_command->>'type'='save_temp_tag' and coalesce((p_command->>'revision')::int,0)=0 and not exists(select 1 from public.dmcrm_temp_tags where org_id=p_org and id=(p_command->>'id')::uuid) then
  perform 1 from public.dmcrm_title_cases where org_id=p_org and id=(p_command->>'case_id')::uuid for update;
  if (select count(*) from public.dmcrm_temp_tags where org_id=p_org and case_id=(p_command->>'case_id')::uuid)>=2 then raise exception 'Only a second tag may be recorded for this sale.'; end if;
  if exists(select 1 from public.dmcrm_temp_tags where org_id=p_org and case_id=(p_command->>'case_id')::uuid) and
   (length(trim(coalesce(v->>'notes','')))<5 or not exists(select 1 from public.dmcrm_members where org_id=p_org and user_id=p_actor and active and role in('owner','manager'))) then raise exception 'A manager must document the basis for a replacement tag.';end if;
 end if;
 if p_command->>'type'<>'save_title_case' then return public.dmcrm_command_before_paperwork_controls(p_org,p_actor,p_command);end if;
 result:=public.dmcrm_command_before_paperwork_controls(p_org,p_actor,p_command);
 select * into strict c from public.dmcrm_title_cases where org_id=p_org and id=result for update;
 if v?'clerk_staff_id' then
  staff:=nullif(v->>'clerk_staff_id','')::uuid;
  if staff is not null and not exists(select 1 from public.dmcrm_staff where org_id=p_org and id=staff and active) then raise exception 'Select an active clerk.';end if;
 else staff:=c.clerk_staff_id;end if;
 if (v?'evidence' or c.status='complete') then
  e:=coalesce(v->'evidence',c.evidence,'{}');if jsonb_typeof(e)<>'object' then raise exception 'Invalid checklist evidence.';end if;
  foreach k in array array['buyer_signatures','dmv_receipt','transfer_verified'] loop
   fid:=nullif(e->k->>'file_id','')::uuid;
   if fid is not null and not exists(select 1 from public.dmcrm_deal_files f where f.org_id=p_org and f.opportunity_id=c.opportunity_id and f.customer_id=c.customer_id and f.id=fid and public.dmcrm_file_for_title(p_org,c.id,fid) and (f.kind='signed' or (k<>'buyer_signatures' and f.kind='title'))) then raise exception 'Choose signed or title evidence from this deal.';end if;
   if c.status='complete' and (fid is null or c.checklist->>k='not_needed') and length(trim(coalesce(e->k->>'reason','')))<3 then raise exception 'Record a reviewed file or a reason for each title exception.';end if;
  end loop;
 end if;
 if c.status='pending' and (staff is null or c.next_action_on is null) then raise exception 'Assign a clerk and follow-up date for a pending title.';end if;
 if c.status='complete' and c.submitted_on is null and length(trim(coalesce(e->'dmv_receipt'->>'reason','')))<3 then raise exception 'Record the DMV submission date or explain the exception.';end if;
 if v?'signed_jacket_file_id' and nullif(v->>'signed_jacket_file_id','') is not null and not exists(select 1 from public.dmcrm_deal_files f where f.org_id=p_org and f.customer_id=c.customer_id and f.opportunity_id=c.opportunity_id and f.kind='signed' and f.id=(v->>'signed_jacket_file_id')::uuid and public.dmcrm_file_for_title(p_org,c.id,f.id)) then raise exception 'Select a signed file belonging to this deal.'; end if;
 update public.dmcrm_title_cases set signed_jacket_file_id=case when v?'signed_jacket_file_id' then nullif(v->>'signed_jacket_file_id','')::uuid else c.signed_jacket_file_id end,clerk_staff_id=staff,filing_due_on=case when v?'filing_due_on' then nullif(v->>'filing_due_on','')::date else c.filing_due_on end,evidence=coalesce(e,c.evidence) where id=c.id;
 return result;
end $$;
revoke all on function public.dmcrm_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_command(uuid,uuid,jsonb) to service_role;
