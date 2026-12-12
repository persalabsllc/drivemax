-- An original is issued once per agreed proposal. The PDF and printable data are
-- committed together. A temporary copy of the bytes survives storage outages.
create table public.dmcrm_retail_installments (
  file_id uuid primary key,
  org_id uuid not null,
  opportunity_id uuid not null,
  customer_id uuid not null,
  quote_id uuid not null references public.dmcrm_quotes(id),
  created_at timestamptz not null default now(),
  review_hash text not null check (review_hash ~ '^[a-f0-9]{64}$'),
  snapshot jsonb not null,
  details jsonb not null,
  pending_pdf bytea,
  foreign key (org_id,file_id) references public.dmcrm_deal_files(org_id,id),
  foreign key (org_id,opportunity_id,customer_id) references public.dmcrm_opportunities(org_id,id,customer_id),
  unique (org_id,opportunity_id,quote_id)
);
alter table public.dmcrm_retail_installments enable row level security;
revoke all on public.dmcrm_retail_installments from public,anon,authenticated,service_role;
grant select, update(pending_pdf) on public.dmcrm_retail_installments to service_role;

create function public.dmcrm_issue_retail_installment(
  p_org uuid,p_actor uuid,p_opportunity uuid,p_quote uuid,
  p_opportunity_version timestamptz,p_customer_version timestamptz,p_review_hash text,
  p_snapshot jsonb,p_details jsonb,p_pdf_base64 text,p_sha256 text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  o public.dmcrm_opportunities%rowtype; c public.dmcrm_customers%rowtype;
  existing public.dmcrm_retail_installments%rowtype;
  actor_name text; terms jsonb; bytes bytea; file_id uuid:=gen_random_uuid(); file_name text;
begin
  select s.name into actor_name from public.dmcrm_members m join public.dmcrm_staff s
    on s.org_id=m.org_id and s.user_id=m.user_id and s.role=m.role and s.active
    where m.org_id=p_org and m.user_id=p_actor and m.active and m.role in('owner','manager','finance') for share of m,s;
  if not found then raise exception 'Desking access required' using errcode='42501'; end if;

  select * into o from public.dmcrm_opportunities where org_id=p_org and id=p_opportunity for update;
  if not found then raise exception 'Deal unavailable' using errcode='22023'; end if;
  select * into existing from public.dmcrm_retail_installments r
    where r.org_id=p_org and r.opportunity_id=o.id and r.quote_id=p_quote;
  if found then
    if existing.review_hash is distinct from p_review_hash then
      raise exception 'Another original was issued for this proposal' using errcode='40001';
    end if;
    return existing.file_id;
  end if;
  select * into strict c from public.dmcrm_customers where org_id=p_org and id=o.customer_id for share;
  if o.status='lost' or o.updated_at is distinct from p_opportunity_version
     or (o.status<>'sold' and c.updated_at is distinct from p_customer_version) then
    raise exception 'Deal changed since preview' using errcode='40001';
  end if;
  if o.status='sold' then
    if o.sale_snapshot#>>'{quote,id}' is distinct from p_quote::text then
      raise exception 'Closing proposal changed' using errcode='40001';
    end if;
    terms:=o.sale_snapshot#>'{quote,values}';
  else
    if o.agreed_quote_id is distinct from p_quote then
      raise exception 'Agreed proposal changed' using errcode='40001';
    end if;
    select q.values into strict terms from public.dmcrm_quotes q
      where q.id=p_quote and q.org_id=p_org and q.customer_id=o.customer_id and q.opportunity_id=o.id for share;
  end if;
  if terms->>'financingSource' is distinct from 'drive-max' or terms->>'mode' is distinct from 'finance' then
    raise exception 'Drive Max financing required' using errcode='22023';
  end if;
  bytes:=decode(p_pdf_base64,'base64');
  if octet_length(bytes) not between 10 and 3000000 or substring(bytes from 1 for 5)<>decode('255044462d','hex')
     or encode(sha256(bytes),'hex') is distinct from p_sha256
     or jsonb_typeof(p_snapshot) is distinct from 'object' or jsonb_typeof(p_details) is distinct from 'object' then
    raise exception 'Invalid contract archive' using errcode='22023';
  end if;
  file_name:='Drive Max Retail Installment - '||left(o.id::text,8)||' - '||left(p_quote::text,8)||'.pdf';
  insert into public.dmcrm_deal_files(id,org_id,customer_id,opportunity_id,inventory_id,name,kind,size,mime,path,document_date,notes,sha256,created_by)
  values(file_id,p_org,o.customer_id,o.id,o.inventory_id,file_name,'packet',octet_length(bytes),'application/pdf',
    p_org::text||'/'||o.id::text||'/retail-installment/'||file_id::text||'.pdf',
    (terms->>'purchaseDate')::date,'Issued signing original. Store the customer-signed copy separately.',p_sha256,p_actor);
  insert into public.dmcrm_retail_installments(file_id,org_id,opportunity_id,customer_id,quote_id,review_hash,snapshot,details,pending_pdf)
    values(file_id,p_org,o.id,o.customer_id,p_quote,p_review_hash,p_snapshot,p_details,bytes);
  insert into public.dmcrm_activities(org_id,customer_id,opportunity_id,kind,body,created_by)
    values(p_org,o.customer_id,o.id,'system','Retail installment contract issued for proposal '||left(p_quote::text,8),actor_name);
  return file_id;
end $$;
revoke all on function public.dmcrm_issue_retail_installment(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text,jsonb,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.dmcrm_issue_retail_installment(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text,jsonb,jsonb,text,text) to service_role;
