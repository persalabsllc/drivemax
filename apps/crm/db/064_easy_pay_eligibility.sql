-- Version 1 is a single-advance, closed-end Drive Max contract. Evaluate its
-- issued schedule, without assuming an exemption based on the collateral.
create function public.dmcrm_easy_pay_ordinary_contract(snapshot jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  purchase_date date;
  first_due date;
  final_due date;
  regular_count numeric;
  regular_payment numeric;
  final_payment numeric;
  financed numeric;
  finance_charge numeric;
  total_due numeric;
begin
  if snapshot->'version' is distinct from '1'::jsonb or exists(
    select 1 from unnest(array['apr','regularCount','regularPayment','finalPayment','amountFinanced','financeCharge','totalPayments']) as fields(k)
    where jsonb_typeof(snapshot->k) is distinct from 'number'
  ) or exists(
    select 1 from unnest(array['purchaseDate','firstDueDate','finalDueDate']) as fields(k)
    where coalesce(snapshot->>k,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ) then return false; end if;

  purchase_date := (snapshot->>'purchaseDate')::date;
  first_due := (snapshot->>'firstDueDate')::date;
  final_due := (snapshot->>'finalDueDate')::date;
  regular_count := (snapshot->>'regularCount')::numeric;
  regular_payment := (snapshot->>'regularPayment')::numeric;
  final_payment := (snapshot->>'finalPayment')::numeric;
  financed := (snapshot->>'amountFinanced')::numeric;
  finance_charge := (snapshot->>'financeCharge')::numeric;
  total_due := (snapshot->>'totalPayments')::numeric;

  if regular_count not between 1 and 119 or trunc(regular_count) <> regular_count
    or first_due - purchase_date not between 30 and 45 or final_due - purchase_date <= 45
    or final_due <> (first_due + make_interval(months => regular_count::integer))::date
    then return false; end if;

  -- The archive retains the Regulation Z APR rounded to two decimals. At the
  -- rounded threshold an APR above 36% cannot be ruled out from the snapshot.
  return (snapshot->>'apr')::numeric >= 0 and (snapshot->>'apr')::numeric < 36
    and financed > 0 and finance_charge >= 0 and regular_payment > 0 and final_payment > 0
    and greatest(regular_payment, final_payment) <= 2 * least(regular_payment, final_payment)
    and regular_count * regular_payment + final_payment = total_due
    and total_due = financed + finance_charge;
exception when data_exception then
  return false;
end $$;
revoke all on function public.dmcrm_easy_pay_ordinary_contract(jsonb) from public, anon, authenticated, service_role;
