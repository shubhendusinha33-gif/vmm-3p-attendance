-- v5.9e: "Alert stores" — admin / ZFM / AM taps a button on the HK/SG nobody list; every store login (SM / ASM / DM) of those stores
-- and the stores' AMs get a push with sound. This function only AUTHORISES (session + scope + rate limit); the edge function sends.
create or replace function public.alert_authorize(p_token uuid, p_stores text[], p_msg text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; v_st text[]; v_am text[]; v_msg text := left(btrim(coalesce(p_msg, '')), 160); v_name text;
begin
  s := _sess(p_token);
  if s.role not in ('admin','hodept','zfm','am','rlpo') then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_stores is null or cardinality(p_stores) = 0 then return json_build_object('ok', false, 'error', 'NO_STORES'); end if;
  if exists (select 1 from access_log where emp_code = s.emp_code and event = 'alert_push' and ts > now() - interval '45 seconds') then
    return json_build_object('ok', false, 'error', 'TOO_SOON'); end if;
  select array_agg(st.store_code), array_agg(distinct st.am_emp) filter (where st.am_emp is not null)
    into v_st, v_am from stores st where st.store_code = any(p_stores) and st.store_code in (select _scope_stores(s));
  if v_st is null then return json_build_object('ok', false, 'error', 'NO_STORES'); end if;
  if cardinality(v_st) > 900 then return json_build_object('ok', false, 'error', 'TOO_MANY'); end if;
  if v_msg = '' then v_msg := 'Nobody has punched yet at your store. Please check and punch IN now.'; end if;
  select coalesce(name, s.emp_code) into v_name from users where emp_code = s.emp_code;
  perform _log(s.emp_code, s.role, null, 'alert_push', null, cardinality(v_st) || ' stores · ' || v_msg);
  return json_build_object('ok', true, 'stores', v_st, 'ams', coalesce(v_am, '{}'::text[]), 'from', coalesce(v_name, s.emp_code), 'msg', v_msg);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;
revoke all on function public.alert_authorize(uuid, text[], text) from public, anon, authenticated;
grant execute on function public.alert_authorize(uuid, text[], text) to service_role;
