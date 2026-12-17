-- v5.9r: App adoption — who has installed the PWA, who has alerts ON. Admin tab reads adoption_report().
-- (1) one row per login+device; installed turns true once the app is opened as an installed app (standalone) and stays true.
create table if not exists public.app_devices (
  emp_code text not null references public.users(emp_code) on delete cascade,
  device_id text not null, role text, store_code text,
  installed boolean not null default false, ua text,
  first_seen timestamptz not null default now(), last_seen timestamptz not null default now(),
  primary key (emp_code, device_id));
alter table public.app_devices enable row level security;
revoke all on public.app_devices from anon, authenticated;

create or replace function public.app_seen(p_token uuid, p_installed boolean, p_ua text default null)
returns json language plpgsql security definer set search_path = public as $$
declare s sessions; v_dev text;
begin
  select * into s from sessions where token = p_token and ended_at is null;
  if s.token is null then return json_build_object('ok', false, 'error', 'NO_SESSION'); end if;
  v_dev := coalesce(s.device_id, md5(coalesce(p_ua, '')));
  insert into app_devices(emp_code, device_id, role, store_code, installed, ua)
  values (s.emp_code, v_dev, s.role, s.store_code, coalesce(p_installed, false), left(p_ua, 200))
  on conflict (emp_code, device_id) do update
    set installed = app_devices.installed or excluded.installed, last_seen = now(), role = excluded.role, store_code = excluded.store_code, ua = excluded.ua;
  return json_build_object('ok', true);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $$;

-- (2) admin / HO Dept: login-level rows (the screen groups them by ZFM / AM / Store)
create or replace function public.adoption_report(p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare s sessions;
begin
  s := _sess(p_token);
  if s.role not in ('admin','hodept') then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return json_build_object('ok', true,
    'stores', coalesce((select json_agg(json_build_object('c', st.store_code, 'n', st.name, 'am', st.am_emp, 'z', st.zfm_emp) order by st.store_code)
                        from stores st where coalesce(st.active, true) and not coalesce(st.is_test, false)), '[]'::json),
    'users', coalesce((select json_agg(json_build_object('e', u.emp_code, 'n', u.name, 'r', u.role, 'p', u.post, 's', u.store_code,
                        'i', exists (select 1 from app_devices d where d.emp_code = u.emp_code and d.installed),
                        'a', exists (select 1 from push_subs ps where ps.emp_code = u.emp_code),
                        'l', (select max(d.last_seen) from app_devices d where d.emp_code = u.emp_code),
                        'g', u.last_login_at))
                        from users u where u.active and not coalesce(u.is_test, false) and u.role in ('store','am','zfm')), '[]'::json),
    'at', now());
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $$;

-- (3) AM / ZFM / HO Dept / Admin phones can now switch alerts on too (store logins already could)
create or replace function public.push_subscribe(p_token uuid, p_sub jsonb, p_ua text default null)
returns json language plpgsql security definer set search_path = public as $$
declare s sessions; v_ep text := p_sub->>'endpoint';
begin
  s := _sess_rw(p_token);
  if s.role not in ('store','am','zfm','hodept','admin','rlpo') then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if v_ep is null or v_ep !~ '^https://' or p_sub->'keys'->>'p256dh' is null or p_sub->'keys'->>'auth' is null then
    return json_build_object('ok', false, 'error', 'BAD_SUB'); end if;
  insert into push_subs(emp_code, role, store_code, endpoint, p256dh, auth, ua)
  values (s.emp_code, s.role, s.store_code, v_ep, p_sub->'keys'->>'p256dh', p_sub->'keys'->>'auth', left(p_ua, 200))
  on conflict (endpoint) do update set emp_code = excluded.emp_code, role = excluded.role, store_code = excluded.store_code,
    p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, fails = 0;
  perform _log(s.emp_code, s.role, s.store_code, 'push_on', null, left(p_ua, 120));
  return json_build_object('ok', true);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $$;

do $$ declare f text; begin
  foreach f in array array['app_seen(uuid,boolean,text)', 'adoption_report(uuid)'] loop
    execute format('revoke execute on function public.%s from public, authenticated', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop; end $$;
notify pgrst, 'reload schema';
