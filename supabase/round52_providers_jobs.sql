-- Round 52: more AI providers, a small job queue and job settings. Apply after round50, after a verified backup.
-- Safe to run again. It only widens two checks and adds one table.

alter table integration_settings drop constraint if exists integration_settings_key_check;
alter table integration_settings add constraint integration_settings_key_check check (key in ('ai', 'line', 'jobs'));

alter table integration_credentials drop constraint if exists integration_credentials_provider_check;
alter table integration_credentials add constraint integration_credentials_provider_check check (provider in ('gemini', 'anthropic', 'openai', 'openrouter'));

create table if not exists integration_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('credential.health', 'line.expire_drafts', 'logs.prune')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead', 'cancelled')),
  dedupe_key text not null,
  attempts integer not null default 0,
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  result jsonb,
  last_error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One open job per piece of work: enqueueing it twice is a no-op.
create unique index if not exists idx_integration_jobs_open on integration_jobs (dedupe_key) where status in ('queued', 'running');
create index if not exists idx_integration_jobs_due on integration_jobs (status, run_after);

alter table integration_jobs enable row level security;
revoke all on integration_jobs from anon, authenticated;
grant select, insert, update, delete on integration_jobs to service_role;
-- Needed only by the retention job; the application never updates a log row.
grant delete on ai_request_logs to service_role;
