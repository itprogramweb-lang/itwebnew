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

  if has_function_privilege('anon', 'public.activate_ai_prompt_version(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.activate_ai_prompt_version(uuid)', 'execute') then
    raise exception 'activate_ai_prompt_version is callable from the browser';
  end if;
end $$;
