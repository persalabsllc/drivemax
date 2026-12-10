-- Keep unsuccessful or unclassified calls as attempts in forward-looking reports.
do $$
declare def text; orig text := 'if new.kind=''call'' then event_name:=''contacted'';end if;';
begin
 select pg_get_functiondef('public.dmcrm_sales_event_record()'::regprocedure) into def;
 if position(orig in def)=0 then raise exception 'Unexpected sales event trigger';end if;
 execute replace(def,orig,$new$if new.kind='call' and trim(new.body) ~* '^(?:(?:inbound|outbound) call · )?(?:connected|spoke (?:to|with)\y[^\n]*)[.! ]*(?:\r?\n|$)' then event_name:='contacted';end if;$new$);
end $$;

-- Honor the dealership's posted staffed hours. Appointment-specific confirmations
-- and reminders have their own workflow settings and can still run after hours.
alter table public.dmcrm_orgs add column staffed_hours jsonb not null default '[null,["09:00","17:00"],["09:00","17:00"],["09:00","17:00"],["09:00","17:00"],["12:00","16:00"],null]'::jsonb, add column staffed_hours_revision int not null default 0;
create function public.dmcrm_staffed_at(p_org uuid,t timestamp) returns boolean language sql stable set search_path='' as $$
 select coalesce(t::time >= (slot->>0)::time and t::time < (slot->>1)::time,false)
 from (select staffed_hours->(extract(isodow from t)::int-1) slot from public.dmcrm_orgs where id=p_org) store;
$$;
do $$ declare def text; orig text:='(local_time::time<''09:00''::time or local_time::time>=''18:00''::time)';
begin
 select pg_get_functiondef('public.dmcrm_workflow_prepare()'::regprocedure) into def;
 if position(orig in def)=0 then raise exception 'Unexpected sending hours';end if;
 def:=replace(def,orig,'not public.dmcrm_staffed_at(j.org_id,local_time)');
 def:=replace(def,'if j.run_at<now()-interval ''48 hours'' then', $code$if j.run_at<now()-interval '48 hours' and (not exists(select 1 from public.dmcrm_workflow_rules wr where wr.id=j.rule_id and wr.business_hours) or exists(select 1 from generate_series(greatest(j.run_at,now()-interval '7 days'),now()-interval '48 hours',interval '1 hour') checkpoints(eligible_at) where public.dmcrm_staffed_at(j.org_id,checkpoints.eligible_at at time zone 'America/New_York'))) then$code$);
 execute def;
end $$;

alter table public.dmcrm_tasks add column due_at timestamptz;

-- Customize the existing automatic follow-up within the same checkout transaction.
alter function public.dmcrm_command(uuid,uuid,jsonb) rename to dmcrm_command_before_lead_workflows;
create function public.dmcrm_command(p_org uuid,p_actor uuid,p_command jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare v public.dmcrm_visits%rowtype; a public.dmcrm_staff%rowtype; result uuid; follow jsonb:=p_command->'follow_up'; owner_id uuid;
begin
 if p_command->>'type'<>'check_out' or follow is null then return public.dmcrm_command_before_lead_workflows(p_org,p_actor,p_command);end if;
 select s.* into a from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.active and m.role=s.role where s.org_id=p_org and s.user_id=p_actor and s.active;
 if not found then raise exception 'Membership required' using errcode='42501';end if;
 select * into strict v from public.dmcrm_visits where org_id=p_org and id=(p_command->>'id')::uuid for update;
 owner_id:=coalesce((follow->>'assigned_to')::uuid,a.id);
 if (owner_id<>a.id and a.role not in('owner','manager')) or not exists(select 1 from public.dmcrm_staff where org_id=p_org and id=owner_id and active) then raise exception 'Invalid follow-up owner' using errcode='42501';end if;
 if coalesce(length(trim(follow->>'action')),0) not between 2 and 160 or coalesce(length(trim(follow->>'reason')),0) not between 1 and 200 or (follow->>'due_date')::date is null then raise exception 'Enter visit reason, next action and date';end if;
 result:=public.dmcrm_command_before_lead_workflows(p_org,p_actor,p_command);
 if v.departed_at is not null then return result;end if;
 update public.dmcrm_tasks set title=follow->>'action',due_date=(follow->>'due_date')::date,due_at=(follow->>'due_at')::timestamptz,assigned_to=owner_id where org_id=p_org and origin_key='visit:'||v.id and completed_at is null and canceled_at is null;
 insert into public.dmcrm_activities(org_id,customer_id,opportunity_id,kind,body,created_by) values(p_org,v.customer_id,v.opportunity_id,'note',
  'Visit outcome: '||(follow->>'reason')||E'\nAgreed next step: '||(follow->>'action')||' · '||(follow->>'due_date'),a.name);
 return result;
end $$;
revoke all on function public.dmcrm_command_before_lead_workflows(uuid,uuid,jsonb),public.dmcrm_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.dmcrm_command(uuid,uuid,jsonb) to service_role;

alter table public.dmcrm_activities add column repeat_inquiry_id uuid references public.dmcrm_website_intake(id);

-- A second form may be the next step on a vehicle the customer already asked
-- about. Reuse only a unique recent open deal for the exact matched unit.
do $$ declare def text; startmark text:='insert into public.dmcrm_opportunities(org_id,customer_id,title,source,inventory_id,vehicle_interest,vehicle_details,assigned_to,created_at)';
 finishmark text:='returning id,assigned_to into oid,owner_id;'; taskmark text:='insert into public.dmcrm_tasks(org_id,customer_id,opportunity_id,assigned_to,title,due_date,kind,channel,origin_key)';
begin
 select pg_get_functiondef('public.dmcrm_import_website_inquiry(uuid)'::regprocedure) into def;
 if position(startmark in def)=0 or position(finishmark in def)=0 or position(taskmark in def)=0 then raise exception 'Website intake definition changed';end if;
 def:=replace(def,'is_new boolean:=false;','is_new boolean:=false;reused boolean:=false;');
 def:=replace(def,startmark,$new$
  if not is_new and not review and iv.id is not null and coalesce(d->>'purpose','') not in('purchase-offer','similar-vehicle') then
   select (array_agg(op.id))[1] into oid from public.dmcrm_opportunities op where op.org_id=q.org_id and op.customer_id=cid and op.inventory_id=iv.id and op.status not in('sold','lost') and op.updated_at>=q.received_at-interval '30 days' having count(*)=1;
  end if;
  if oid is null then $new$||startmark);
 def:=replace(def,finishmark,finishmark||$new$
  else
   reused:=true;
   select op.assigned_to into owner_id from public.dmcrm_opportunities op where op.org_id=q.org_id and op.id=oid;
   update public.dmcrm_opportunities set updated_at=greatest(updated_at,q.received_at) where org_id=q.org_id and id=oid;
  end if;$new$);
 def:=replace(def,'returning id into aid;', 'returning id into aid; if reused then update public.dmcrm_activities set repeat_inquiry_id=q.id where id=aid and org_id=q.org_id;end if;');
 def:=replace(def,'Returning customer: new opportunity added; existing profile and deals retained.','Returning customer: inquiry attached; existing profile and deals retained.');
 def:=replace(def,taskmark,$new$if not exists(select 1 from public.dmcrm_tasks t where t.org_id=q.org_id and t.opportunity_id=oid and t.origin_key like 'website:%' and t.completed_at is null and t.canceled_at is null and t.title=case when d->>'purpose'='test-drive' then 'Confirm website test drive' when d->>'purpose'='purchase-offer' then 'Follow up on vehicle appraisal request' else 'Respond to website inquiry' end) then $new$||taskmark);
 def:=replace(def,'''website:''||q.id);','''website:''||q.id); end if;');
 execute def;
end $$;
create function public.dmcrm_confirm_test_drive_task() returns trigger language plpgsql set search_path='' as $$
begin
 if new.kind='test_drive' and new.opportunity_id is not null and new.status in('scheduled','confirmed') then
  update public.dmcrm_tasks set completed_at=now() where org_id=new.org_id and customer_id=new.customer_id and opportunity_id=new.opportunity_id and origin_key like 'website:%' and title='Confirm website test drive' and canceled_at is null and completed_at is null;
 end if;
 return new;
end $$;
create trigger dmcrm_confirm_test_drive_task after insert or update of status on public.dmcrm_appointments for each row execute function public.dmcrm_confirm_test_drive_task();

create table public.dmcrm_sms_numbers (
 org_id uuid not null references public.dmcrm_orgs(id), phone text not null check(phone ~ '^[0-9]{10}$'),
 stopped boolean not null default false, stop_at timestamptz, last_inbound timestamptz, inbound_customer uuid,
 primary key(org_id,phone), foreign key(org_id,inbound_customer) references public.dmcrm_customers(org_id,id)
);
alter table public.dmcrm_sms_numbers enable row level security;
revoke all on public.dmcrm_sms_numbers from public,anon,authenticated;
grant all on public.dmcrm_sms_numbers to service_role;
create function public.dmcrm_claim_sms(p_org uuid,p_actor uuid,p_id uuid,p_revision int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.dmcrm_messages%rowtype;c public.dmcrm_customers%rowtype;st public.dmcrm_staff%rowtype; n public.dmcrm_sms_numbers%rowtype; phone_key text;
begin
 select s.* into st from public.dmcrm_staff s join public.dmcrm_members mem on mem.org_id=s.org_id and mem.user_id=s.user_id and mem.active and mem.role=s.role where s.org_id=p_org and s.user_id=p_actor and s.active;
 if not found then raise exception 'Draft unavailable' using errcode='42501';end if;
 select * into strict m from public.dmcrm_messages where org_id=p_org and id=p_id for update;
 select * into strict c from public.dmcrm_customers where org_id=p_org and id=m.customer_id;
 if m.channel<>'sms' or m.direction<>'outbound' or (st.role not in('owner','manager') and (m.created_by<>p_actor or not (c.assigned_to is not distinct from st.id or exists(select 1 from public.dmcrm_opportunities where org_id=p_org and customer_id=c.id and assigned_to=st.id)))) then raise exception 'Draft unavailable' using errcode='42501';end if;
 if m.status in('queued','sent','delivered') then return jsonb_build_object('status',m.status,'claimed',false);end if;
 if m.status<>'draft' or m.revision<>p_revision then raise exception 'Draft changed. Refresh before sending.';end if;
 phone_key:=public.dmcrm_phone_key(c.phone);
 if phone_key !~ '^[0-9]{10}$' or public.dmcrm_phone_key(m.recipient)<>phone_key or length(m.body)>1600 or m.body like '%{{%' then raise exception 'Use the customer phone and a message of 1–1600 characters.';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||phone_key,54));
 select * into n from public.dmcrm_sms_numbers where org_id=p_org and phone=phone_key;
 if n.stopped then raise exception 'Texting stopped for this number.';end if;
 if (public.dmcrm_sms_permission(p_org,p_actor,c.id,'status',null)->>'state') not in ('allowed','reply') then raise exception 'Documented text permission or a recent incoming text is required.';end if;
 update public.dmcrm_messages set status='queued',recipient='+1'||phone_key,revision=revision+1,updated_at=now(),error=null where id=m.id;
 return jsonb_build_object('status','queued','claimed',true,'to','+1'||phone_key,'body',m.body);
end $$;

create function public.dmcrm_record_sms_result(p_org uuid,p_id uuid,p_provider text,p_recipient text,p_status text,p_error text) returns void
language plpgsql security definer set search_path='' as $$
declare m public.dmcrm_messages%rowtype;
begin
 if p_status not in('queued','sent','delivered','failed') then return;end if;
 select * into m from public.dmcrm_messages where org_id=p_org and channel='sms' and direction='outbound' and (id=p_id or (p_id is null and provider_id=p_provider)) for update;
 if not found or m.status in('draft','canceled') or (m.provider_id is not null and p_provider is not null and m.provider_id<>p_provider) or public.dmcrm_phone_key(m.recipient)<>public.dmcrm_phone_key(p_recipient) then return;end if;
 if m.status in('delivered','failed') or (m.status='sent' and p_status='queued') then return;end if;
 update public.dmcrm_messages set status=p_status,provider_id=coalesce(provider_id,p_provider),error=nullif(left(p_error,350),''),updated_at=now() where id=m.id;
end $$;

create function public.dmcrm_receive_sms(p_org uuid,p_provider text,p_from text,p_text text,p_at timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare phone_key text:=public.dmcrm_phone_key(p_from); matches uuid[]; cid uuid;oid uuid; n public.dmcrm_sms_numbers%rowtype;
 stop_word boolean:=upper(trim(p_text)) in('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPT OUT','OPTOUT');
 start_word boolean:=upper(trim(p_text)) in('START','UNSTOP'); at_time timestamptz:=least(p_at,now());
begin
 if phone_key !~ '^[0-9]{10}$' or coalesce(length(p_provider),0) not between 1 and 180 or coalesce(length(p_text),0) not between 1 and 16000 then return;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||phone_key,54));
 if exists(select 1 from public.dmcrm_messages where org_id=p_org and channel='sms' and provider_id=p_provider) then return;end if;
 select * into n from public.dmcrm_sms_numbers where org_id=p_org and phone=phone_key;
 select array_agg(id) into matches from public.dmcrm_customers where org_id=p_org and merged_into is null and public.dmcrm_phone_key(phone)=phone_key;
 if cardinality(matches)=1 then cid:=matches[1];
 elsif n.inbound_customer is not null and exists(select 1 from public.dmcrm_customers where org_id=p_org and id=n.inbound_customer and merged_into is null and source='Text inquiry' and public.dmcrm_phone_key(phone)=phone_key) then cid:=n.inbound_customer;
 else insert into public.dmcrm_customers(org_id,name,phone,source) values(p_org,'Text inquiry · '||right(phone_key,4),'+1'||phone_key,'Text inquiry') returning id into cid;
 end if;
 select (array_agg(id))[1] into oid from public.dmcrm_opportunities where org_id=p_org and customer_id=cid and status not in('sold','lost') having count(*)=1;
 insert into public.dmcrm_sms_numbers(org_id,phone,stopped,stop_at,last_inbound,inbound_customer) values(p_org,phone_key,stop_word,case when stop_word or start_word then at_time end,at_time,cid)
 on conflict(org_id,phone) do update set last_inbound=greatest(dmcrm_sms_numbers.last_inbound,at_time),inbound_customer=case when dmcrm_sms_numbers.last_inbound is null or at_time>=dmcrm_sms_numbers.last_inbound then cid else dmcrm_sms_numbers.inbound_customer end,
 stopped=case when (stop_word or start_word) and (dmcrm_sms_numbers.stop_at is null or at_time>dmcrm_sms_numbers.stop_at or (at_time=dmcrm_sms_numbers.stop_at and stop_word)) then stop_word else dmcrm_sms_numbers.stopped end,
 stop_at=case when stop_word or start_word then greatest(dmcrm_sms_numbers.stop_at,at_time) else dmcrm_sms_numbers.stop_at end;
 insert into public.dmcrm_messages(id,org_id,customer_id,opportunity_id,channel,direction,status,recipient,body,created_by,provider_id,created_at,updated_at)
 values(gen_random_uuid(),p_org,cid,oid,'sms','inbound','received','+1'||phone_key,p_text,'00000000-0000-4000-8000-000000000000',p_provider,at_time,at_time);
end $$;
revoke all on function public.dmcrm_claim_sms(uuid,uuid,uuid,int),public.dmcrm_record_sms_result(uuid,uuid,text,text,text,text),public.dmcrm_receive_sms(uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.dmcrm_claim_sms(uuid,uuid,uuid,int),public.dmcrm_record_sms_result(uuid,uuid,text,text,text,text),public.dmcrm_receive_sms(uuid,text,text,text,timestamptz) to service_role;

create table public.dmcrm_sms_consent (
 org_id uuid not null, customer_id uuid not null,phone text not null check(phone ~ '^[0-9]{10}$'),
 recorded_at timestamptz not null default now(), actor uuid not null, evidence text not null check(length(evidence) between 8 and 300),
 primary key(org_id,customer_id,phone),foreign key(org_id,customer_id) references public.dmcrm_customers(org_id,id),
 foreign key(org_id,actor) references public.dmcrm_staff(org_id,id)
);
alter table public.dmcrm_sms_consent enable row level security;
revoke all on public.dmcrm_sms_consent from public,anon,authenticated;
grant all on public.dmcrm_sms_consent to service_role;

create function public.dmcrm_sms_permission(p_org uuid,p_actor uuid,p_customer uuid,p_action text,p_evidence text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.dmcrm_customers%rowtype;st public.dmcrm_staff%rowtype;n public.dmcrm_sms_numbers%rowtype;key text; ok boolean;
begin
 select s.* into st from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.active and m.role=s.role where s.org_id=p_org and s.user_id=p_actor and s.active;
 if not found then raise exception 'Customer unavailable' using errcode='42501';end if;
 select * into c from public.dmcrm_customers where org_id=p_org and id=p_customer and merged_into is null;
 if not found or (st.role not in('owner','manager') and c.assigned_to is distinct from st.id and not exists(select 1 from public.dmcrm_opportunities o where o.org_id=p_org and o.customer_id=c.id and o.assigned_to=st.id)) then raise exception 'Customer unavailable' using errcode='42501';end if;
 key:=public.dmcrm_phone_key(c.phone);
 if key !~ '^[0-9]{10}$' then return jsonb_build_object('state','no_phone');end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||key,54));
 select * into n from public.dmcrm_sms_numbers where org_id=p_org and phone=key;
 if p_action='stop' then
  insert into public.dmcrm_sms_numbers(org_id,phone,stopped,stop_at) values(p_org,key,true,now()) on conflict(org_id,phone) do update set stopped=true,stop_at=excluded.stop_at;
  insert into public.dmcrm_activities(org_id,customer_id,kind,body,created_by) values(p_org,c.id,'system','Texting stopped at customer request for number ending '||right(key,4),st.name);
  return jsonb_build_object('state','stopped');
 elsif p_action='allow' then
  if n.stopped then raise exception 'Customer must text START to remove the number-level stop.';end if;
  if coalesce(length(trim(p_evidence)),0) not between 8 and 300 then raise exception 'Record when and how the customer gave permission.';end if;
  insert into public.dmcrm_sms_consent(org_id,customer_id,phone,actor,evidence) values(p_org,c.id,key,st.id,trim(p_evidence)) on conflict(org_id,customer_id,phone) do update set recorded_at=now(),actor=excluded.actor,evidence=excluded.evidence;
  insert into public.dmcrm_activities(org_id,customer_id,kind,body,created_by) values(p_org,c.id,'system','Text permission recorded for number ending '||right(key,4)||': '||trim(p_evidence),st.name);
 elsif p_action<>'status' then raise exception 'Invalid preference';end if;
 if n.stopped then return jsonb_build_object('state','stopped');end if;
 select exists(select 1 from public.dmcrm_sms_consent where org_id=p_org and customer_id=c.id and phone=key and (n.stop_at is null or recorded_at>n.stop_at)) or
 exists(select 1 from public.dmcrm_website_intake q where q.org_id=p_org and q.customer_id=c.id and q.state='imported' and public.dmcrm_phone_key(q.payload->>'phone')=key and q.payload->'details'->>'smsConsent'='yes' and q.payload->'details'->>'contactNoticeVersion'='2026-10-20-sms-v2' and (n.stop_at is null or q.received_at>n.stop_at))
 into ok;
 return jsonb_build_object('state',case when ok then 'allowed' when n.inbound_customer=c.id and n.last_inbound>=now()-interval '24 hours' then 'reply' else 'missing' end);
end $$;
revoke all on function public.dmcrm_sms_permission(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.dmcrm_sms_permission(uuid,uuid,uuid,text,text) to service_role;

-- A later delivery receipt must not look like a fresh personal response.
alter table public.dmcrm_messages add column sent_at timestamptz;
create function public.dmcrm_first_send_time() returns trigger language plpgsql set search_path='' as $$
begin
 if new.direction='outbound' and new.status in('sent','delivered') and new.sent_at is null then new.sent_at:=coalesce(new.updated_at,now());end if;
 return new;
end $$;
create trigger dmcrm_first_send_time before insert or update of status on public.dmcrm_messages for each row execute function public.dmcrm_first_send_time();

-- Staff can keep an exact match or split a genuinely separate purchase. All
-- existing quotes, signed documents and other submissions stay on their deal.
create function public.dmcrm_review_repeat_inquiry(p_org uuid,p_actor uuid,p_id uuid,p_split boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare q public.dmcrm_website_intake%rowtype;op public.dmcrm_opportunities%rowtype;st public.dmcrm_staff%rowtype; rid uuid; origin text; action_title text; task_channel text;
begin
 select s.* into st from public.dmcrm_staff s join public.dmcrm_members m on m.org_id=s.org_id and m.user_id=s.user_id and m.active and m.role=s.role where s.org_id=p_org and s.user_id=p_actor and s.active;
 if not found then raise exception 'Inquiry unavailable' using errcode='42501';end if;
 select * into strict q from public.dmcrm_website_intake where org_id=p_org and id=p_id and state='imported' for update;
 select * into strict op from public.dmcrm_opportunities where org_id=p_org and id=q.opportunity_id for update;
 if st.role not in('owner','manager') and op.assigned_to is distinct from st.id then raise exception 'Inquiry unavailable' using errcode='42501';end if;
 if not exists(select 1 from public.dmcrm_activities where id=q.activity_id and org_id=p_org and repeat_inquiry_id=q.id) then return op.id;end if;
 if op.status in('sold','lost') then raise exception 'Closed deals cannot be changed';end if;
 rid:=op.id;
 if p_split then
  insert into public.dmcrm_opportunities(org_id,customer_id,title,source,assigned_to,vehicle_interest,inventory_id,vehicle_details,created_at)
   values(p_org,q.customer_id,'Website inquiry · '||op.vehicle_interest,'Website',op.assigned_to,op.vehicle_interest,op.inventory_id,op.vehicle_details,q.received_at) returning id into rid;
  update public.dmcrm_website_intake set opportunity_id=rid where org_id=p_org and id=q.id;
  origin:='website:'||q.id;
  action_title:=case when q.payload->'details'->>'purpose'='test-drive' then 'Confirm website test drive' else 'Respond to website inquiry' end;
  task_channel:=case when q.payload->>'preferred_contact'='Email' then 'email' else 'call' end;
  insert into public.dmcrm_tasks(org_id,customer_id,opportunity_id,assigned_to,title,due_date,kind,channel,origin_key)
   values(p_org,q.customer_id,rid,op.assigned_to,action_title,(now() at time zone 'America/New_York')::date,'unsold_followup',task_channel,origin)
   on conflict(org_id,origin_key) do update set opportunity_id=excluded.opportunity_id;
 end if;
 update public.dmcrm_activities set repeat_inquiry_id=null,opportunity_id=rid where org_id=p_org and id=q.activity_id;
 insert into public.dmcrm_activities(org_id,customer_id,opportunity_id,kind,body,created_by) values(p_org,q.customer_id,rid,'system',
  case when p_split then 'Repeat website inquiry opened as a separate purchase.' else 'Repeat website inquiry confirmed on this purchase.' end,st.name);
 return rid;
end $$;
revoke all on function public.dmcrm_review_repeat_inquiry(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.dmcrm_review_repeat_inquiry(uuid,uuid,uuid,boolean) to service_role;

-- Reading an escalated chat does not answer it. The bell retains its unread
-- count while staff queues track a human response or explicit closure.
create function public.dmcrm_chat_alerts_and_waiting(p_org uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare alerts jsonb; staff public.dmcrm_staff%rowtype; waiting jsonb;
begin
 alerts:=public.dmcrm_chat_staff(p_org,p_actor,'alerts','{}');
 select * into strict staff from public.dmcrm_staff where org_id=p_org and user_id=p_actor and active;
 select coalesce(jsonb_agg(jsonb_build_object('key','chat:'||t.id,'kind','chat','id',t.id,'assigned_to',t.assigned_to,'customer_id',t.customer_id,'opportunity_id',t.opportunity_id,'customer_name',coalesce(nullif(t.visitor_name,''),'Website visitor'),'channel',null,'title','Website chat needs a reply','detail',coalesce(last_message.body,'Website chat needs a person'),'created_at',coalesce(t.last_visitor_at,t.updated_at)) order by t.updated_at),'[]') into waiting
 from public.dmcrm_chat_threads t left join lateral(select left(m.body,160) body from public.dmcrm_chat_messages m where m.thread_id=t.id and m.org_id=p_org and m.sender='visitor' order by m.created_at desc limit 1) last_message on true
 where t.org_id=p_org and (staff.role in('owner','manager') or t.assigned_to is null or t.assigned_to=staff.id) and
 (t.state='waiting' or (t.state='human' and t.last_visitor_at is not null and not exists(select 1 from public.dmcrm_chat_messages m where m.org_id=p_org and m.thread_id=t.id and m.sender='staff' and m.created_at>=t.last_visitor_at)));
 return jsonb_build_object('alerts',alerts,'waiting',waiting);
end $$;
revoke all on function public.dmcrm_chat_alerts_and_waiting(uuid,uuid) from public,anon,authenticated;
grant execute on function public.dmcrm_chat_alerts_and_waiting(uuid,uuid) to service_role;
