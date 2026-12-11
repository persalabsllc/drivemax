// Catalog checks run during release without writing to Auth or contacting a user.
export async function verifyAccountEmail(client) {
  const {
    rows: [result],
  } = await client.query(`
    select
      (select count(*) = 2 from pg_catalog.pg_attribute where attrelid = 'auth.users'::regclass
       and attname in ('email', 'email_confirmed_at') and not attisdropped) as has_confirmation,
      exists (select 1 from pg_catalog.pg_trigger where tgrelid = 'auth.users'::regclass
              and tgname = 'dmcrm_confirmed_account_email' and tgenabled = 'O'
              and tgfoid = 'public.dmcrm_sync_confirmed_account_email()'::regprocedure) as sync_enabled,
      has_function_privilege('service_role','public.dmcrm_account_email_available(uuid,uuid,text)','execute')
      and not exists (
        select 1 from (values ('anon'),('authenticated')) as r(name)
        cross join (values ('public.dmcrm_account_email_available(uuid,uuid,text)'),
                           ('public.dmcrm_account_email_conflicts(uuid,text)'),
                           ('public.dmcrm_sync_confirmed_account_email()')) as f(name)
        where has_function_privilege(r.name, f.name, 'execute')
      ) as api_private
  `);
  if (result.has_confirmation !== result.sync_enabled || !result.api_private) {
    throw new Error("Account email synchronization verification failed");
  }
}
