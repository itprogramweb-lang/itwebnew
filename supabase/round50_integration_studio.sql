-- Round 50: Integration Studio (AI provider settings, prompt versions, credential vault, audit, usage).
-- Do not run automatically. Apply manually after a verified backup. Additive only: no existing
-- table is altered, so the previous application release keeps working with or without it.

create table if not exists integration_settings (
  key text primary key check (key in ('ai', 'line')),
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists ai_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  task text not null check (task in ('line_news_draft')),
  version integer not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  instructions text not null check (char_length(instructions) between 20 and 6000),
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  unique (task, version)
);
create unique index if not exists idx_ai_prompt_one_active on ai_prompt_versions (task) where status = 'active';

create table if not exists integration_credentials (
  id uuid primary key,
  provider text not null check (provider in ('gemini')),
  label text not null check (char_length(label) between 1 and 80),
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  last4 text not null,
  status text not null default 'standby' check (status in ('standby', 'active', 'disabled')),
  created_by uuid,
  created_at timestamptz not null default now(),
  last_validated_at timestamptz,
  last_validation_status text,
  last_used_at timestamptz
);
create unique index if not exists idx_integration_credentials_one_active on integration_credentials (provider) where status = 'active';

create table if not exists integration_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_email text,
  action text not null,
  target text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_integration_audit_created on integration_audit_log (created_at desc);

create table if not exists ai_request_logs (
  id bigint generated always as identity primary key,
  task text not null,
  provider text not null,
  model text not null,
  ok boolean not null,
  reason text,
  latency_ms integer,
  prompt_tokens integer,
  output_tokens integer,
  fallback boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_request_logs_created on ai_request_logs (created_at desc);

-- Server (service role) only: RLS on with no policies, and no grants to browser roles.
alter table integration_settings enable row level security;
alter table ai_prompt_versions enable row level security;
alter table integration_credentials enable row level security;
alter table integration_audit_log enable row level security;
alter table ai_request_logs enable row level security;
revoke all on integration_settings, ai_prompt_versions, integration_credentials, integration_audit_log, ai_request_logs from anon, authenticated;
grant select, insert, update, delete on integration_settings, ai_prompt_versions, integration_credentials to service_role;
grant select, insert on integration_audit_log, ai_request_logs to service_role;
-- Supabase default privileges give service_role every right on new tables, so the grant above alone
-- does not make these two append-only. Take the rest back (round52 returns delete on ai_request_logs
-- for the retention job). service_role bypasses RLS, so this is the only guard on its own role.
revoke truncate, update, delete on integration_audit_log, ai_request_logs from service_role;

-- Swap the active prompt version in one transaction (also used for rollback to an older version).
create or replace function activate_ai_prompt_version(p_id uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare v_task text;
begin
  select task into v_task from ai_prompt_versions where id = p_id for update;
  if v_task is null then raise exception 'prompt_version_not_found'; end if;
  update ai_prompt_versions set status = 'archived' where task = v_task and status = 'active' and id <> p_id;
  update ai_prompt_versions set status = 'active', activated_at = now() where id = p_id;
end $$;
revoke all on function activate_ai_prompt_version(uuid) from public, anon, authenticated;
grant execute on function activate_ai_prompt_version(uuid) to service_role;
