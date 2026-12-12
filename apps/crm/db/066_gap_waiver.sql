-- Quote versions and completed sales keep their originals. Only items that
-- identify this Drive Max GAP program are subject to its pricing and terms.
create function public.dmcrm_check_gap_choice(products jsonb)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if exists (select 1 from jsonb_array_elements(products) p where p ? 'gap_program')
     and (select count(*) from jsonb_array_elements(products) p where p->>'kind' = 'gap') > 1 then
    raise exception 'Choose only one GAP waiver per package or deal.' using errcode = '22023';
  end if;
end $$;

create function public.dmcrm_check_gap_values(vals jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  selected_products jsonb := coalesce(vals->'products', '[]'::jsonb);
  menu_products jsonb := coalesce(vals#>'{fiMenu,products}', '[]'::jsonb);
  p jsonb;
  option jsonb;
  included jsonb;
begin
  if (vals @? '$.products[*].gap_program' or vals @? '$.fiMenu.products[*].gap_program') is not true then
    return;
  end if;

  if vals->>'mode' is distinct from 'finance' or vals->>'financingSource' is distinct from 'drive-max' then
    raise exception 'Drive Max GAP requires an eligible financed deal.' using errcode = '22023';
  end if;
  if jsonb_typeof(vals->'months') is distinct from 'number'
     or (vals->>'months')::numeric not between 1 and 120
     or (vals->>'months')::numeric <> trunc((vals->>'months')::numeric)
     or jsonb_typeof(vals->'apr') is distinct from 'number'
     or (vals->>'apr')::numeric not between 0 and 50 then
    raise exception 'Review the loan term and rate before adding GAP.' using errcode = '22023';
  end if;

  for p in select value from jsonb_array_elements(selected_products || menu_products) where value ? 'gap_program' loop
    if p->>'gap_program' is distinct from 'dm_gap_v1' or p->>'kind' is distinct from 'gap'
       or p->'cost' is distinct from '299'::jsonb or jsonb_typeof(p->'price') is distinct from 'number'
       or (p->>'price')::numeric not between 299 and 1500
       or (p->>'price')::numeric <> round((p->>'price')::numeric, 2) then
      raise exception 'Drive Max GAP costs $299. Enter a retail price from $299 to $1,500 in dollars and cents.' using errcode = '22023';
    end if;
    if p->>'provider' is distinct from 'Drive Max Used Cars LLC' then
      raise exception 'Confirm Drive Max Used Cars LLC as the provider of this GAP waiver.' using errcode = '22023';
    end if;
    if p->'term_months' is distinct from vals->'months'
       or p->'mileage_limit' is distinct from '0'::jsonb
       or p->'deductible' is distinct from '0'::jsonb
       or (p ? 'unlimited_miles' and p->'unlimited_miles' <> 'false'::jsonb)
       or p ?| array['protection_plan','pricing_snapshot','claim_limit','maintenance_visits'] then
      raise exception 'Use the selected loan term and GAP coverage terms.' using errcode = '22023';
    end if;
  end loop;

  perform public.dmcrm_check_gap_choice(selected_products);
  for option in select value from jsonb_array_elements(vals#>'{fiMenu,packages}') loop
    select coalesce(jsonb_agg(product), '[]'::jsonb) into included from jsonb_array_elements(menu_products) product
      where option->'product_ids' ? (product->>'id');
    perform public.dmcrm_check_gap_choice(included);
  end loop;
end $$;

create function public.dmcrm_guard_gap_quote() returns trigger
language plpgsql security definer set search_path = '' as $$
declare stripped jsonb;
begin
  perform public.dmcrm_check_gap_values(new.values);
  -- A legacy lender row can be carried forward as it was recorded. A new
  -- election identifying this program cannot drop its version to evade pricing.
  for stripped in
    select p from jsonb_array_elements(
      coalesce(new.values->'products','[]'::jsonb) ||
      coalesce(new.values#>'{fiMenu,products}','[]'::jsonb)
    ) p
    where p->>'kind' = 'gap' and not (p ? 'gap_program')
      and lower(trim(p->>'name')) = 'guaranteed asset protection (gap)'
      and lower(trim(p->>'provider')) = 'drive max used cars llc'
  loop
    if not exists (
      select 1 from public.dmcrm_quotes q
      cross join lateral jsonb_array_elements(
        coalesce(q.values->'products','[]'::jsonb) ||
        coalesce(q.values#>'{fiMenu,products}','[]'::jsonb)
      ) old_product
      where q.org_id = new.org_id and q.customer_id = new.customer_id
        and q.opportunity_id is not distinct from new.opportunity_id
        and old_product = stripped
    ) then
      raise exception 'Add Drive Max GAP from the product selector to use the current waiver and price.' using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;
create trigger dmcrm_guard_gap_quote before insert or update of values on public.dmcrm_quotes
  for each row execute function public.dmcrm_guard_gap_quote();

create function public.dmcrm_guard_gap_sale() returns trigger
language plpgsql security definer set search_path = '' as $$
declare vals jsonb := new.snapshot#>'{quote,values}'; p jsonb;
begin
  if (vals @? '$.products[*].gap_program') is true then
    perform public.dmcrm_check_gap_values(vals);
    for p in select value from jsonb_array_elements(vals->'products') where value ? 'gap_program' loop
      if (new.accounting->'product_costs') ? (p->>'id') and
         (new.accounting#>array['product_costs',p->>'id']) is distinct from p->'cost' then
        raise exception 'The dealer cost of the Drive Max GAP waiver is fixed at $299.' using errcode = '22023';
      end if;
    end loop;
  end if;
  return new;
end $$;
create trigger dmcrm_guard_gap_sale before insert or update of accounting, snapshot on public.dmcrm_sales
  for each row execute function public.dmcrm_guard_gap_sale();

revoke all on function public.dmcrm_check_gap_choice(jsonb), public.dmcrm_check_gap_values(jsonb),
  public.dmcrm_guard_gap_quote(), public.dmcrm_guard_gap_sale() from public, anon, authenticated, service_role;
