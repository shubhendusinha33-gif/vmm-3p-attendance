-- v5.9 Phase 3 · Admin: single / multi delete (HO Dept, consent log, access log) + new settings (5 Dec 2026)
-- 1  consent_view returns row id (needed to delete chosen rows).
-- 2  admin_consent_delete(ids) · admin_access_delete(emp codes, role) · admin_dept_delete(ids).
--    Dept delete: its HO users are switched Off and unlinked (never deleted) so their history stays.
-- 3  admin_settings_set accepts fix_direct_days (0-7) and rate_due (time).
begin;

do $do$
declare d text := pg_get_functiondef('public.consent_view(uuid,date,date,text)'::regprocedure);
begin
  if position('''id'', l.id' in d) > 0 then return; end if;
  d := replace(d, 'json_build_object(''at'', to_char(l.ts', 'json_build_object(''id'', l.id, ''at'', to_char(l.ts');
  execute d;
end $do$;

do $do$
declare d text := pg_get_functiondef('public.admin_settings_set(uuid,jsonb)'::regprocedure);
  a text := 'low_days = coalesce((p->>''low_days'')::int, low_days)';
begin
  if position('fix_direct_days' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'admin_settings_set: patch text not found'; end if;
  d := replace(d, a, a || E',\n    fix_direct_days = coalesce((p->>''fix_direct_days'')::int, fix_direct_days),\n    rate_due = coalesce((p->>''rate_due'')::time, rate_due)');
  d := replace(d, 'or cfg.store_idle_min < 1 then', 'or cfg.store_idle_min < 1 or cfg.fix_direct_days not between 0 and 7 then');
  execute d;
end $do$;

create or replace function public.admin_consent_delete(p_token uuid, p_ids bigint[])
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; n int;
begin
  s := _admin(p_token);
  if s.view_by is not null then raise exception 'READ_ONLY'; end if;
  delete from consent_log where id = any(coalesce(p_ids, '{}'));
  get diagnostics n = row_count;
  perform _log(s.emp_code, s.role, null, 'log_deleted', null, 'consent rows: ' || n);
  return json_build_object('ok', true, 'deleted', n);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

create or replace function public.admin_access_delete(p_token uuid, p_emps text[], p_role text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; n int;
begin
  s := _admin(p_token);
  if s.view_by is not null then raise exception 'READ_ONLY'; end if;
  delete from access_log where emp_code = any(coalesce(p_emps, '{}')) and (p_role is null or role = p_role);
  get diagnostics n = row_count;
  perform _log(s.emp_code, s.role, null, 'log_deleted', null, 'access rows: ' || n || ' · ' || coalesce(array_length(p_emps, 1), 0) || ' user(s)');
  return json_build_object('ok', true, 'deleted', n);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

create or replace function public.admin_dept_delete(p_token uuid, p_ids bigint[])
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; n int; u int; names text;
begin
  s := _admin(p_token);
  if s.view_by is not null then raise exception 'READ_ONLY'; end if;
  select string_agg(name, ', ') into names from departments where id = any(coalesce(p_ids, '{}'));
  update users set active = false, dept_id = null where dept_id = any(coalesce(p_ids, '{}'));
  get diagnostics u = row_count;
  delete from departments where id = any(coalesce(p_ids, '{}'));
  get diagnostics n = row_count;
  perform _log(s.emp_code, s.role, null, 'master_edit', null, 'dept deleted · ' || coalesce(names, '') || ' · users off: ' || u);
  return json_build_object('ok', true, 'deleted', n, 'users_off', u);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

revoke all on function public.admin_consent_delete(uuid,bigint[]) from public, authenticated;
revoke all on function public.admin_access_delete(uuid,text[],text) from public, authenticated;
revoke all on function public.admin_dept_delete(uuid,bigint[]) from public, authenticated;
grant execute on function public.admin_consent_delete(uuid,bigint[]) to anon;
grant execute on function public.admin_access_delete(uuid,text[],text) to anon;
grant execute on function public.admin_dept_delete(uuid,bigint[]) to anon;

commit;
