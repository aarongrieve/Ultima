-- Daily reminders via pg_cron + pg_net calling the send-reminders Edge Function.
alter table public.operator_companies add column if not exists duty_reminder_sent_at timestamptz;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Store these two values once in Vault (see README):
--   select vault.create_secret('https://YOUR-PROJECT.supabase.co', 'project_url');
--   select vault.create_secret('a-long-random-string', 'cron_secret');
select cron.schedule(
  'ultima-daily-reminders',
  '0 8 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
