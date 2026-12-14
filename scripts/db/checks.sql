-- Fails (raises) when a security invariant is broken. Runs on a disposable database after all migrations.
do $$
declare bad text;
begin
  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if bad is not null then raise exception 'tables without row level security: %', bad; end if;

  -- Server-only integration tables: no policy may expose them to browser roles.
  select string_agg(tablename || '.' || policyname, ', ') into bad
    from pg_policies
   where schemaname = 'public'
     and tablename in ('integration_settings', 'ai_prompt_versions', 'integration_credentials', 'integration_audit_log', 'ai_request_logs', 'integration_jobs');
  if bad is not null then raise exception 'integration tables must have no policies: %', bad; end if;

  -- Accounts are not public content: every read policy on profiles must depend on who is asking.
  select string_agg(policyname, ', ') into bad
    from pg_policies
   where schemaname = 'public' and tablename = 'profiles' and cmd in ('SELECT', 'ALL')
     and coalesce(qual, '') !~ '(auth\.uid|auth\.jwt|current_profile_role)';
  if bad is not null then raise exception 'profiles is readable without identity through: %', bad; end if;

  -- Complaints are personal reports: no policy may open them without asking who the caller is.
  select string_agg(policyname, ', ') into bad
    from pg_policies
   where schemaname = 'public' and tablename = 'complaints'
     and coalesce(qual, '') || coalesce(with_check, '') !~ '(auth\.uid|auth\.jwt|current_profile_role)';
  if bad is not null then raise exception 'complaints is open without identity through: %', bad; end if;

  if has_function_privilege('anon', 'public.activate_ai_prompt_version(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.activate_ai_prompt_version(uuid)', 'execute') then
    raise exception 'activate_ai_prompt_version is callable from the browser';
  end if;

  -- Append-only logs: even the server role may not rewrite history (delete on request logs is for retention only).
  if has_table_privilege('service_role', 'public.integration_audit_log', 'update')
     or has_table_privilege('service_role', 'public.integration_audit_log', 'delete')
     or has_table_privilege('service_role', 'public.integration_audit_log', 'truncate')
     or has_table_privilege('service_role', 'public.ai_request_logs', 'update')
     or has_table_privilege('service_role', 'public.ai_request_logs', 'truncate') then
    raise exception 'audit/request logs are writable beyond append for service_role';
  end if;

  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in ('integration_settings', 'ai_prompt_versions', 'integration_credentials', 'integration_audit_log', 'ai_request_logs', 'integration_jobs')
     and (has_table_privilege('anon', c.oid, 'select,insert,update,delete') or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete'));
  if bad is not null then raise exception 'browser roles have privileges on: %', bad; end if;
end $$;
