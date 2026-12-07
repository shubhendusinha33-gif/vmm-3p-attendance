-- v5.9 Phase 2 · Store side (5 Dec 2026)
-- A  store_split: every dept / brand gets a store-set count (Morning / Evening) from the HO budget,
--    + or − allowed, total never 0. _req uses it, so REQUIRED, GAP and % everywhere = store split (not budget).
--    HK legacy split (hk_split) now also counts the store's numbers (was capped to budget).
-- B  Fix mis-punch: store adds the missing OUT / IN itself for yesterday (settings.fix_direct_days, default 1);
--    older (up to 7 days) or Security → request to AM / RLPO; on approval the punch is added.
-- C  _bud(date): plain HO budget per store / dept / brand (for the BUD columns).

alter table public.settings add column if not exists fix_direct_days integer not null default 1;
alter table public.settings add column if not exists rate_due time not null default '11:00';

-- ---------- A: store split ----------
create table if not exists public.store_split (
  id bigserial primary key,
  store_code text not null references public.stores(store_code),
  category_id text not null,
  brand text not null default '',
  morning integer not null check (morning between 0 and 99),
  evening integer not null check (evening between 0 and 99),
  effective_from date not null,
  set_by text, reason text, created_at timestamptz not null default now(),
  check (morning + evening >= 1));
create index if not exists store_split_idx on public.store_split (store_code, category_id, brand, effective_from desc, id desc);
alter table public.store_split enable row level security;
revoke all on public.store_split from anon, authenticated;

create or replace function public._req(p_date date)
returns table(store_code text, category_id text, brand text, vendor text, morning integer, evening integer)
language sql stable as $function$
  select c.store_code, c.category_id, c.brand, c.vendor,
    case when ss.morning is not null then ss.morning
         when c.hk_total is null then c.morning
         when h.morning + h.evening = coalesce(ac.n, c.hk_total) then h.morning   -- v5.9: store numbers, not capped to budget
         else c.hk_total end,
    case when ss.evening is not null then ss.evening
         when c.hk_total is null then c.evening
         when h.morning + h.evening = coalesce(ac.n, c.hk_total) then h.evening
         else 0 end
  from (select distinct on (m.store_code, m.category_id, m.brand) m.*
        from public.manpower m where m.effective_from <= p_date
        order by m.store_code, m.category_id, m.brand, m.effective_from desc, m.id desc) c
  left join lateral (select z.morning, z.evening from public.store_split z
                     where z.store_code = c.store_code and z.category_id = c.category_id and z.brand = c.brand and z.effective_from <= p_date
                     order by z.effective_from desc, z.id desc limit 1) ss on true
  left join lateral (select x.morning, x.evening from public.hk_split x
                     where x.store_code = c.store_code and x.effective_from <= p_date
                     order by x.effective_from desc, x.id desc limit 1) h on c.category_id = 'HK' and c.hk_total is not null
  left join lateral (select y.n from public.actual_count y where y.store_code = c.store_code and y.category_id = 'HK' and y.effective_from <= p_date
                     order by y.effective_from desc, y.id desc limit 1) ac on c.category_id = 'HK' and c.hk_total is not null
$function$;

-- C: plain budget
create or replace function public._bud(p_date date)
returns table(store_code text, category_id text, brand text, vendor text, morning integer, evening integer)
language sql stable as $function$
  select c.store_code, c.category_id, c.brand, c.vendor,
         case when c.hk_total is not null then c.hk_total else c.morning end,
         case when c.hk_total is not null then 0 else c.evening end
  from (select distinct on (m.store_code, m.category_id, m.brand) m.*
        from public.manpower m where m.effective_from <= p_date
        order by m.store_code, m.category_id, m.brand, m.effective_from desc, m.id desc) c
$function$;
revoke all on function public._bud(date) from public, anon, authenticated;

create or replace function public.split_get(p_token uuid, p_store text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; v_store text; v_today date := _ist_today();
begin
  s := _sess(p_token);
  v_store := case when s.role = 'store' then s.store_code else upper(btrim(coalesce(p_store,''))) end;
  if s.role not in ('store','am','zfm','admin') or v_store is null or v_store = '' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if s.role = 'am' and not exists (select 1 from stores where store_code = v_store and am_emp = s.emp_code) then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return json_build_object('ok', true, 'store', v_store,
    'can_edit', _edit_store(s, v_store) is not null or (s.role = 'store' and s.view_by is null),
    'rows', (select coalesce(json_agg(json_build_object('cat', b.category_id, 'brand', b.brand, 'vendor', b.vendor,
        'bud_m', b.morning, 'bud_e', b.evening, 'm', r.morning, 'e', r.evening,
        'set', exists (select 1 from store_split z where z.store_code = v_store and z.category_id = b.category_id and z.brand = b.brand),
        'from', (select max(z.effective_from) from store_split z where z.store_code = v_store and z.category_id = b.category_id and z.brand = b.brand and z.effective_from <= v_today))
        order by array_position(array['HK','SEC','TRAVEL','CDIT'], b.category_id), b.brand), '[]')
      from _bud(v_today) b join _req(v_today) r using (store_code, category_id, brand)
      where b.store_code = v_store and b.morning + b.evening > 0),
    'history', (select coalesce(json_agg(json_build_object('cat', z.category_id, 'brand', z.brand, 'm', z.morning, 'e', z.evening,
        'from', z.effective_from, 'by', coalesce(u.name, z.set_by), 'reason', z.reason, 'at', to_char(z.created_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'))
        order by z.id desc), '[]') from (select * from store_split where store_code = v_store order by id desc limit 30) z left join users u on u.emp_code = z.set_by));
end $function$;

create or replace function public.split_set(p_token uuid, p_items jsonb, p_reason text, p_store text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; v_store text; x jsonb; v_m int; v_e int; v_n int := 0; v_rs text := left(nullif(btrim(coalesce(p_reason,'')), ''), 200);
begin
  s := _sess_rw(p_token);
  v_store := case when s.role = 'store' and s.view_by is null then s.store_code else _edit_store(s, p_store) end;
  if v_store is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if length(coalesce(v_rs,'')) < 3 then return json_build_object('ok', false, 'error', 'REASON_REQUIRED'); end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_m := coalesce((x->>'m')::int, 0); v_e := coalesce((x->>'e')::int, 0);
    if v_m < 0 or v_e < 0 or v_m > 99 or v_e > 99 then return json_build_object('ok', false, 'error', 'BAD_VALUE'); end if;
    if v_m + v_e < 1 then return json_build_object('ok', false, 'error', 'SPLIT_ZERO', 'cat', x->>'cat', 'brand', x->>'brand'); end if;
    if not exists (select 1 from _bud(_ist_today()) b where b.store_code = v_store and b.category_id = x->>'cat' and b.brand = coalesce(x->>'brand','')) then
      return json_build_object('ok', false, 'error', 'NOT_IN_BUDGET'); end if;
    insert into store_split(store_code, category_id, brand, morning, evening, effective_from, set_by, reason)
    values (v_store, x->>'cat', coalesce(x->>'brand',''), v_m, v_e, _ist_today(), s.emp_code, v_rs);
    v_n := v_n + 1;
  end loop;
  perform _log(s.emp_code, s.role, v_store, 'split_set', null, v_n || ' rows · ' || v_rs);
  return json_build_object('ok', true, 'saved', v_n);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

-- ---------- B: fix mis-punch ----------
create or replace function public._fix_apply(p_assoc bigint, p_store text, p_date date, p_kind text, p_time text, p_by text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare a associates; ref punches; v_ts timestamptz := ((p_date::text || ' ' || p_time)::timestamp at time zone 'Asia/Kolkata');
begin
  select * into a from associates where id = p_assoc;
  select * into ref from punches where associate_id = p_assoc and work_date = p_date order by ts limit 1;
  insert into punches(associate_id, store_code, category_id, brand, vendor, work_date, kind, ts, shift, device_kind, mod_emp, photo_status)
  values (p_assoc, p_store, coalesce(ref.category_id, a.category_id), coalesce(ref.brand, a.brand, ''), coalesce(ref.vendor, a.vendor),
          p_date, p_kind, v_ts, coalesce(ref.shift, 'M'), 'mod', p_by, 'none');
  update punches x set kind = case when y.rn % 2 = 1 then 'IN' else 'OUT' end
  from (select id, row_number() over (order by ts) rn from punches where associate_id = p_assoc and work_date = p_date) y
  where x.id = y.id and x.kind is distinct from case when y.rn % 2 = 1 then 'IN' else 'OUT' end;
end $function$;
revoke all on function public._fix_apply(bigint, text, date, text, text, text) from public, anon, authenticated;

-- staff with IN and no OUT (or OUT only) in the last 7 days
create or replace function public.store_fix_list(p_token uuid)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; v_today date := _ist_today(); v_days int;
begin
  s := _sess(p_token);
  if s.role <> 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select fix_direct_days into v_days from settings where id = 1;
  return json_build_object('ok', true, 'direct_days', v_days, 'today', v_today,
    'rows', (select coalesce(json_agg(r order by r.d desc, r.name), '[]') from (
      select a.id, a.name, a.code, p.category_id cat, p.brand, p.vendor, p.work_date d, count(*) n,
             min(to_char(p.ts at time zone 'Asia/Kolkata', 'HH24:MI')) filter (where p.kind = 'IN') first_in,
             max(to_char(p.ts at time zone 'Asia/Kolkata', 'HH24:MI')) filter (where p.kind = 'OUT') last_out,
             (array_agg(p.kind order by p.ts desc))[1] last_kind,
             (p.work_date >= v_today - v_days and p.category_id <> 'SEC') direct,
             (select cr.status from change_requests cr where cr.associate_id = a.id and cr.work_date = p.work_date
                and cr.kind in ('missed_out','missed_in') order by cr.id desc limit 1) req
      from punches p join associates a on a.id = p.associate_id
      where p.store_code = s.store_code and p.work_date between v_today - 7 and v_today - 1
      group by a.id, a.name, a.code, p.category_id, p.brand, p.vendor, p.work_date
      having count(*) % 2 = 1) r));
end $function$;

create or replace function public.store_fix_punch(p_token uuid, p_associate bigint, p_date date, p_time text, p_reason text)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; a associates; v_today date := _ist_today(); v_days int; v_n int; v_last text; v_kind text; v_cat text;
  v_rs text := left(nullif(btrim(coalesce(p_reason,'')), ''), 200); v_direct boolean;
begin
  s := _sess_rw(p_token);
  if s.role <> 'store' or s.view_by is not null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return json_build_object('ok', false, 'error', 'BAD_TIME'); end if;
  if length(coalesce(v_rs,'')) < 3 then return json_build_object('ok', false, 'error', 'REASON_REQUIRED'); end if;
  if p_date >= v_today or p_date < v_today - 7 then return json_build_object('ok', false, 'error', 'BAD_DATE'); end if;
  select * into a from associates where id = p_associate;
  if not found then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select count(*), (array_agg(kind order by ts desc))[1], (array_agg(category_id order by ts))[1] into v_n, v_last, v_cat
    from punches where associate_id = a.id and work_date = p_date and store_code = s.store_code;
  if v_n = 0 then return json_build_object('ok', false, 'error', 'NO_PUNCH'); end if;
  if v_n % 2 = 0 then return json_build_object('ok', false, 'error', 'NOTHING_TO_FIX'); end if;
  v_kind := case when v_last = 'IN' then 'OUT' else 'IN' end;
  if exists (select 1 from change_requests where associate_id = a.id and work_date = p_date and kind in ('missed_out','missed_in') and status = 'pending') then
    return json_build_object('ok', false, 'error', 'ALREADY_SENT'); end if;
  select fix_direct_days into v_days from settings where id = 1;
  v_direct := p_date >= v_today - v_days and v_cat <> 'SEC';
  if v_direct then
    perform _fix_apply(a.id, s.store_code, p_date, v_kind, p_time, s.emp_code);
    insert into change_requests(store_code, kind, associate_id, work_date, payload, reason, requested_by, status, decided_by, decided_at, note)
    values (s.store_code, case when v_kind = 'OUT' then 'missed_out' else 'missed_in' end, a.id, p_date,
      jsonb_build_object('time', p_time, 'direct', true), v_rs, s.emp_code, 'approved', s.emp_code, now(), 'Direct by store (yesterday)');
  else
    insert into change_requests(store_code, kind, associate_id, work_date, payload, reason, requested_by, status)
    values (s.store_code, case when v_kind = 'OUT' then 'missed_out' else 'missed_in' end, a.id, p_date,
      jsonb_build_object('time', p_time), v_rs, s.emp_code, 'pending');
  end if;
  perform _log(s.emp_code, s.role, s.store_code, 'fix_punch', null,
    a.name || ' (' || a.code || ') ' || v_kind || ' ' || p_time || ' on ' || p_date || case when v_direct then ' · direct' else ' · sent to AM' end || ' · ' || v_rs);
  return json_build_object('ok', true, 'direct', v_direct, 'kind', v_kind);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

-- cr_decide: approving missed_out / missed_in adds the punch
do $do$
declare d text := replace(pg_get_functiondef('public.cr_decide(uuid,bigint,boolean,text,text)'::regprocedure), E'\r', '');
  a1 text := E'    elsif r.kind = ''phone_reset'' then\n';
begin
  if position('_fix_apply' in d) > 0 then raise notice 'cr_decide already patched'; return; end if;
  if position(a1 in d) = 0 then raise exception 'cr_decide: patch text not found'; end if;
  d := replace(d, a1, E'    elsif r.kind in (''missed_out'',''missed_in'') then\n'
    || E'      if (select count(*) from punches where associate_id = r.associate_id and work_date = r.work_date) % 2 = 1 then\n'
    || E'        perform _fix_apply(r.associate_id, r.store_code, r.work_date, case when r.kind = ''missed_out'' then ''OUT'' else ''IN'' end, r.payload->>''time'', s.emp_code);\n'
    || E'      end if;\n' || a1);
  execute d;
end $do$;

grant execute on function public.split_get(uuid, text), public.split_set(uuid, jsonb, text, text),
  public.store_fix_list(uuid), public.store_fix_punch(uuid, bigint, date, text, text) to anon;
revoke all on function public.split_get(uuid, text), public.split_set(uuid, jsonb, text, text),
  public.store_fix_list(uuid), public.store_fix_punch(uuid, bigint, date, text, text) from public, authenticated;

-- D  keep the old daily HK split gate in step: every hk_split save also becomes the store split for HK
create or replace function public._hk_to_split() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.morning + new.evening >= 1 then
    insert into store_split(store_code, category_id, brand, morning, evening, effective_from, set_by, reason)
    values (new.store_code, 'HK', '', new.morning, new.evening, new.effective_from, new.set_by, 'HK daily split');
  end if;
  return new;
end $function$;
drop trigger if exists hk_to_split on public.hk_split;
create trigger hk_to_split after insert on public.hk_split for each row execute function public._hk_to_split();
