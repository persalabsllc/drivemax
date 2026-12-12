-- The purchase date belongs to the agreed in-house contract. closed_at still records
-- the actual time the operator posted the sale. Other types keep their normal sale date.
create function public.dmcrm_installment_sale_date() returns trigger
language plpgsql set search_path = '' as $$
declare
  quote jsonb := new.sale_snapshot->'quote';
  purchase text := quote->'values'->>'purchaseDate';
begin
  if quote->'values'->>'mode' is distinct from 'finance'
     or quote->'values'->>'financingSource' is distinct from 'drive-max' then
    return new;
  end if;
  if new.agreed_quote_id is null or quote->>'id' is distinct from new.agreed_quote_id::text then
    raise exception 'Agree to the Drive Max financing proposal before closing the sale.';
  end if;
  if purchase is null or purchase !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Set the actual purchase date in desking before closing the sale.';
  end if;
  new.sold_on := purchase::date;
  if new.sold_on > (now() at time zone 'America/New_York')::date then
    raise exception 'The in-house sale cannot be closed before its contract purchase date.';
  end if;
  new.sale_snapshot := jsonb_set(new.sale_snapshot, '{customer,sold_on}', to_jsonb(new.sold_on));
  return new;
end $$;

-- PostgreSQL runs BEFORE triggers in name order. The agreed-quote trigger has
-- already frozen the chosen quote, even if a newer, unaccepted proposal exists.
create trigger dmcrm_installment_sale_date before update of status on public.dmcrm_opportunities
for each row when (new.status = 'sold' and old.status <> 'sold')
execute function public.dmcrm_installment_sale_date();
revoke all on function public.dmcrm_installment_sale_date() from public, anon, authenticated, service_role;

-- Use that persisted business date in the close command's existing visit,
-- 2/7/30-day follow-up and anniversary logic. The audit timestamp remains now().
do $$
declare
  src text := pg_get_functiondef('public.dmcrm_command_v3(uuid,uuid,jsonb)'::regprocedure);
  anchor text := 'updated_at=now() where org_id=p_org and id=oid;' || chr(10) ||
                 '  update public.dmcrm_tasks set canceled_at=now() where org_id=p_org and opportunity_id=oid';
  patched text;
begin
  patched := replace(src, anchor, replace(anchor, 'id=oid;', 'id=oid returning coalesce(sold_on,today) into today;'));
  if patched = src then raise exception 'Could not locate the opportunity sale date in the close command'; end if;
  execute patched;
end $$;
