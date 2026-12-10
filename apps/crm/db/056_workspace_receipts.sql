-- A retried browser request returns its original result even after a lost response.
create table public.dmcrm_command_receipts (
  org_id uuid not null references public.dmcrm_orgs(id),
  actor uuid not null,
  request_id uuid not null,
  fingerprint bytea not null,
  result_id uuid,
  created_at timestamptz not null default now(),
  primary key(org_id, actor, request_id)
);
alter table public.dmcrm_command_receipts enable row level security;
revoke all on public.dmcrm_command_receipts from public, anon, authenticated;

create function public.dmcrm_command_once(p_org uuid,p_actor uuid,p_request uuid,p_command jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.dmcrm_command_receipts%rowtype; result uuid;
  signature bytea := sha256(convert_to(p_command::text,'UTF8'));
begin
  if p_request is null or not exists (
    select 1 from public.dmcrm_members m join public.dmcrm_staff s
      on s.org_id=m.org_id and s.user_id=m.user_id
    where m.org_id=p_org and m.user_id=p_actor and m.active and s.active
  ) then raise exception 'CRM membership required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||p_actor::text||p_request::text,0));
  select * into prior from public.dmcrm_command_receipts
    where org_id=p_org and actor=p_actor and request_id=p_request;
  if found then
    if prior.fingerprint<>signature then raise exception 'This save request has different details.'; end if;
    return prior.result_id;
  end if;
  result := public.dmcrm_command(p_org,p_actor,p_command);
  insert into public.dmcrm_command_receipts(org_id,actor,request_id,fingerprint,result_id)
    values(p_org,p_actor,p_request,signature,result);
  return result;
end $$;
revoke all on function public.dmcrm_command_once(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dmcrm_command_once(uuid,uuid,uuid,jsonb) to service_role;
