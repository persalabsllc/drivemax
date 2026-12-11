-- The identity UUID links a login to its staff records. Invitations and customer
-- contact addresses have their own lifecycles and are never linked by this change.
create function public.dmcrm_account_email_conflicts(p_actor uuid, p_email text)
returns boolean language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from auth.users u where u.id <> p_actor and lower(btrim(u.email)) = p_email)
    or exists (
      select 1 from public.dmcrm_staff other
      where other.user_id is distinct from p_actor and lower(btrim(other.email)) = p_email
        and exists (select 1 from public.dmcrm_staff own
                    where own.user_id = p_actor and own.org_id = other.org_id)
    ) then return true; end if;

  if exists (select 1 from pg_catalog.pg_attribute
             where attrelid = 'public.staff'::regclass and attname = 'email' and not attisdropped)
    and exists (select 1 from public.staff own where own.id = p_actor) then
    return exists (select 1 from public.staff other
                   where other.id <> p_actor and lower(btrim(other.email)) = p_email);
  end if;
  return false;
end $$;
revoke all on function public.dmcrm_account_email_conflicts(uuid,text) from public, anon, authenticated, service_role;

-- Only the authenticated application server can ask this question for an active
-- dealership member. No row identifiers, organizations or invitation details leave it.
create function public.dmcrm_account_email_available(p_org uuid, p_actor uuid, p_email text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare address text := lower(btrim(p_email));
begin
  if not exists (
    select 1 from public.dmcrm_members m join public.dmcrm_staff s
      on s.org_id = m.org_id and s.user_id = m.user_id
    where m.org_id = p_org and m.user_id = p_actor and m.active and s.active
  ) then raise exception 'Active team membership required' using errcode = '42501'; end if;
  if coalesce(length(address), 0) not between 3 and 250 then return false; end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'auth.users'::regclass
                 and attname = 'email' and not attisdropped) then return false; end if;
  return not public.dmcrm_account_email_conflicts(p_actor, address);
end $$;
revoke all on function public.dmcrm_account_email_available(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.dmcrm_account_email_available(uuid,uuid,text) to service_role;

create function public.dmcrm_sync_confirmed_account_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare address text := lower(btrim(new.email)); website_link boolean;
begin
  select exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.staff'::regclass
                 and attname = 'email' and not attisdropped)
    and exists (select 1 from public.staff where id = new.id) into website_link;
  if not website_link and not exists (select 1 from public.dmcrm_staff where user_id = new.id)
    then return new; end if;

  -- Serialize case variants at confirmation. The CRM directory also has a
  -- per-organization lower(email) unique index. Legacy staff is case-sensitive,
  -- so serialize its ordinary writers while checking and updating an existing row.
  perform pg_advisory_xact_lock(hashtextextended(address, 57001));
  if website_link then lock table public.staff in share row exclusive mode; end if;
  if public.dmcrm_account_email_conflicts(new.id, address) then
    raise exception 'Email address unavailable' using errcode = '23505';
  end if;
  update public.dmcrm_staff set email = address
    where user_id = new.id and email is distinct from address;
  if website_link then
    update public.staff set email = address where id = new.id and email is distinct from address;
  end if;
  return new;
end $$;
revoke all on function public.dmcrm_sync_confirmed_account_email() from public, anon, authenticated, service_role;

-- Reduced test databases without a confirmed canonical address cannot produce
-- the confirmation event. Normal Supabase Auth stores pending requests separately.
do $$
begin
  if (select count(*) from pg_catalog.pg_attribute where attrelid = 'auth.users'::regclass
      and attname in ('email','email_confirmed_at') and not attisdropped) = 2 then
    create trigger dmcrm_confirmed_account_email
      after update of email on auth.users for each row
      when (old.email is distinct from new.email and new.email_confirmed_at is not null
            and nullif(btrim(new.email), '') is not null)
      execute function public.dmcrm_sync_confirmed_account_email();
  end if;
end $$;
