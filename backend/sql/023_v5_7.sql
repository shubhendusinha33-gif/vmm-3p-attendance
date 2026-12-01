-- v5.7 (1 Dec 2026) — run AFTER 022. One transaction; the last SELECT must show every column true.
-- A  Security sync: dash_overview returns per-store SG status (sg_rows) so the P / H / A / MP chips follow every filter;
--    store month view (store_range) uses the same hours rule for past days; dash_store reads one store only (_sg_status_s).
-- B  AM direct edits for his stores (reason mandatory, logged as "Direct by AM"): staff edit, punch delete, break shift,
--    week off, HK split, actual count — same RPCs, new optional p_store. Admin too (not in View-as).
-- C  Change phone link directly (store logins SM / ASM / DM, AM, Admin) with reason: store_phone_reset.
-- D  AM can decide Security (SG) requests and mark Manual present (P*) for his stores, like the RLPO.
begin;

-- ---------- helper: which store may this session edit directly ----------
create or replace function public._edit_store(s public.sessions, p_store text) returns text language sql stable
as $f$ select case
    when s.view_by is not null then null
    when s.role = 'store' then case when public._is_mgr(s) then s.store_code end
    when s.role in ('am','admin') then (select st.store_code from public.stores st
         where st.store_code = upper(btrim(coalesce(p_store,''))) and st.active and (s.role = 'admin' or st.am_emp = s.emp_code))
  end $f$;
revoke all on function public._edit_store(public.sessions, text) from public, anon, authenticated;

-- ---------- patch tool: text replace on the live definition, drop old signature, create new ----------
create or replace function pg_temp.p57(sig text, reps text[], keep_old boolean default false) returns void language plpgsql as $p$
declare d text; i int;
begin
  d := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
  for i in 1 .. array_length(reps, 1) by 2 loop
    if position(reps[i] in d) = 0 then raise exception '% · patch % not found', sig, (i + 1) / 2; end if;
    d := replace(d, reps[i], reps[i + 1]);
  end loop;
  if not keep_old then execute 'drop function ' || sig; end if;
  execute d;
end $p$;

-- ---------- A: per-store Security status ----------
do $do$
declare d text := replace(pg_get_functiondef('public._sg_status(date,date)'::regprocedure), E'\r', '');
begin
  d := replace(d, 'FUNCTION public._sg_status(p_from date, p_to date)', 'FUNCTION public._sg_status_s(p_store text, p_from date, p_to date)');
  if position($$from public.punches p where p.category_id = 'SEC' and p.work_date between p_from and p_to$$ in d) = 0 then raise exception '_sg_status_s patch 1'; end if;
  d := replace(d, $$from public.punches p where p.category_id = 'SEC' and p.work_date between p_from and p_to$$,
                  $$from public.punches p where p.store_code = p_store and p.category_id = 'SEC' and p.work_date between p_from and p_to$$);
  if position($$from public.sg_exceptions e where e.work_date between p_from and p_to$$ in d) = 0 then raise exception '_sg_status_s patch 2'; end if;
  d := replace(d, $$from public.sg_exceptions e where e.work_date between p_from and p_to$$,
                  $$from public.sg_exceptions e join public.associates xa on xa.id = e.associate_id where xa.store_code = p_store and e.work_date between p_from and p_to$$);
  execute d;
end $do$;
revoke all on function public._sg_status_s(text, date, date) from public, anon, authenticated;

select pg_temp.p57('public.dash_overview(uuid,date,text,time without time zone)', array[
$$    'mispunch_date', v_mpd,$$,
$$    'sg_rows', case when v_sec then (select coalesce(json_agg(json_build_array(g.s, g.p, g.h, g.ps, g.mp, g.ax)), '[]') from (
        select x.store_code s, count(*) filter (where x.st = 'P')::int p, count(*) filter (where x.st = 'H')::int h,
               count(*) filter (where x.st = 'P*')::int ps, count(*) filter (where x.st = 'MP')::int mp, count(*) filter (where x.st = 'A')::int ax
        from _sg_status(p_date, p_date) x
        where v_sgday and x.store_code in (select _scope_stores(s)) and (p_shift = 'B' or x.shift = p_shift) group by 1
        union all
        select r->>'s', (r->>'p')::int, 0,
               (select count(*)::int from sg_exceptions e join associates a on a.id = e.associate_id
                 where e.work_date = p_date and e.status = 'P*' and a.store_code = r->>'s'
                   and not exists (select 1 from punches p where p.associate_id = e.associate_id and p.work_date = p_date and p.kind = 'IN')), 0, 0
        from json_array_elements(v_rows) r where not v_sgday and r->>'c' = 'SEC') g) end,
    'mispunch_date', v_mpd,$$], true);

select pg_temp.p57('public.store_range(uuid,text,date,date)', array[
$$               where store_code = v_store and kind = 'IN' and work_date between p_from and v_to) p group by 1)$$,
$$               where store_code = v_store and kind = 'IN' and work_date between p_from and v_to
                 and not (category_id = 'SEC' and work_date < _ist_today())
               union
               select 'SEC', g.associate_id, g.work_date from _sg_status_s(v_store, p_from, least(v_to, _ist_today() - 1)) g
               where g.st in ('P','H','P*')) p group by 1)$$], true);

select pg_temp.p57('public.dash_store(uuid,text,date,text)', array[
'from _sg_status(p_date, p_date) g', 'from _sg_status_s(v_store, p_date, p_date) g'], true);

-- ---------- B: AM / Admin direct edits (new optional p_store) ----------
-- write functions: SM/ASM own store, AM his stores, Admin any (never in View-as)
select pg_temp.p57('public.store_break_shift(uuid,bigint,boolean,text)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if not _is_mgr(s) then return json_build_object('ok', false, 'error', 'SM_ASM_ONLY'); end if;$$,
  $$v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;$$,
  $$'Direct by store (no approval)'$$, $$case when s.role = 'store' then 'Direct by store (no approval)' else 'Direct by ' || upper(s.role) || ' (no approval)' end$$]);

select pg_temp.p57('public.store_week_off(uuid,bigint,date,boolean,text)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if not _is_mgr(s) then return json_build_object('ok', false, 'error', 'SM_ASM_ONLY'); end if;$$,
  $$v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;$$,
  $$'Direct by store (no approval)'$$, $$case when s.role = 'store' then 'Direct by store (no approval)' else 'Direct by ' || upper(s.role) || ' (no approval)' end$$]);

select pg_temp.p57('public.store_staff_edit(uuid,bigint,text,text,text,text)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if not _is_mgr(s) then return json_build_object('ok', false, 'error', 'SM_ASM_ONLY'); end if;$$,
  $$v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;$$,
  $$'Direct by store (no approval)'$$, $$case when s.role = 'store' then 'Direct by store (no approval)' else 'Direct by ' || upper(s.role) || ' (no approval)' end$$]);

select pg_temp.p57('public.store_punch_delete(uuid,bigint,text,text)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if not _is_mgr(s) then return json_build_object('ok', false, 'error', 'SM_ASM_ONLY'); end if;$$,
  $$v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;$$,
  $$'Direct by store (no approval)'$$, $$case when s.role = 'store' then 'Direct by store (no approval)' else 'Direct by ' || upper(s.role) || ' (no approval)' end$$]);

select pg_temp.p57('public.actual_set(uuid,text,integer,text)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if not _is_mgr(s) then return json_build_object('ok', false, 'error', 'SM_ASM_ONLY'); end if;$$,
  $$v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;$$]);

-- HK split: any store login of the store (as today), AM his stores, Admin
select pg_temp.p57('public.hk_split_set(uuid,integer,integer,date)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if s.role <> 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  $$v_sc := case when s.role = 'store' then s.store_code else _edit_store(s, p_store) end;
  if v_sc is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$]);

-- read functions: store own, AM / ZFM / Admin any store in scope
select pg_temp.p57('public.store_punches(uuid,bigint,date)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if s.role <> 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  $$v_sc := case when s.role = 'store' then s.store_code when upper(p_store) in (select _scope_stores(s)) then upper(p_store) end;
  if v_sc is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  '_is_mgr(s) and p_date', '_edit_store(s, p_store) is not null and p_date']);

select pg_temp.p57('public.hk_split_get(uuid)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if s.role <> 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  $$v_sc := case when s.role = 'store' then s.store_code when upper(p_store) in (select _scope_stores(s)) then upper(p_store) end;
  if v_sc is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  'v_can := _is_mgr(s);', 'v_can := case when s.role = ''store'' then _is_mgr(s) else _edit_store(s, p_store) is not null end;']);

select pg_temp.p57('public.actual_get(uuid)', array[
  's.store_code', 'v_sc',
  E')\n RETURNS json', E', p_store text DEFAULT NULL::text)\n RETURNS json',
  'declare s sessions;', 'declare v_sc text; s sessions;',
  $$if s.role <> 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  $$v_sc := case when s.role = 'store' then s.store_code when upper(p_store) in (select _scope_stores(s)) then upper(p_store) end;
  if v_sc is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;$$,
  $$'can_edit', _is_mgr(s)$$, $$'can_edit', _edit_store(s, p_store) is not null$$]);

-- ---------- C: change phone link directly ----------
create or replace function public.store_phone_reset(p_token uuid, p_associate bigint, p_remark text, p_store text default null)
returns json language plpgsql security definer set search_path to 'public'
as $function$
declare s sessions; a associates; v_sc text; v_rm text := left(nullif(btrim(coalesce(p_remark,'')), ''), 200);
begin
  s := _sess_rw(p_token);
  v_sc := case when s.role = 'store' then s.store_code else _edit_store(s, p_store) end;
  if v_sc is null then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select * into a from associates where id = p_associate and store_code = v_sc for update;
  if not found then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if length(coalesce(v_rm,'')) < 5 then return json_build_object('ok', false, 'error', 'REASON_REQUIRED'); end if;
  if a.device_id is null then return json_build_object('ok', false, 'error', 'NO_PHONE_LINK'); end if;
  update associates set device_id = null where id = a.id;
  update change_requests set status = 'rejected', decided_by = s.emp_code, decided_at = now(), note = 'Closed: phone link changed directly'
   where associate_id = a.id and kind = 'phone_reset' and status = 'pending';
  insert into change_requests(store_code, kind, associate_id, work_date, payload, reason, requested_by, status, decided_by, decided_at, note)
  values (v_sc, 'phone_reset', a.id, _ist_today(), jsonb_build_object('had_phone', true, 'device', right(a.device_id, 6), 'direct', true),
    v_rm, s.emp_code, 'approved', s.emp_code, now(), case when s.role = 'store' then 'Direct by store (no approval)' else 'Direct by ' || upper(s.role) || ' (no approval)' end);
  perform _log(s.emp_code, s.role, v_sc, 'phone_reset', null, a.name || ' (' || a.code || ') phone link changed · ' || v_rm);
  return json_build_object('ok', true);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

grant execute on function public.store_break_shift(uuid, bigint, boolean, text, text), public.store_week_off(uuid, bigint, date, boolean, text, text),
  public.store_staff_edit(uuid, bigint, text, text, text, text, text), public.store_punches(uuid, bigint, date, text),
  public.store_punch_delete(uuid, bigint, text, text, text), public.actual_set(uuid, text, integer, text, text), public.actual_get(uuid, text),
  public.hk_split_get(uuid, text), public.hk_split_set(uuid, integer, integer, date, text), public.store_phone_reset(uuid, bigint, text, text) to anon;

-- staff lists carry "phone linked" (+ break shift, brands) for the Change phone link / AM edit screens
select pg_temp.p57('public.store_roster(uuid,text)', array[
  'select a.id, a.code, a.name, a.brand, a.vendor,', 'select a.id, a.code, a.name, a.brand, a.vendor, a.device_id is not null as phone, a.category_id as c,'], true);
select pg_temp.p57('public.associates_list(uuid,text)', array[
  $$'c', category_id, 'brand', brand, 'vendor', vendor)$$,
  $$'c', category_id, 'brand', brand, 'vendor', vendor, 'phone', device_id is not null, 'bs', _bs_on(id, _ist_today()))$$,
  $$return json_build_object('ok', true, 'rows',$$,
  $$return json_build_object('ok', true, 'can_edit', _edit_store(s, v_store) is not null,
    'brands', (select coalesce(json_object_agg(c.id, c.brands), '{}') from categories c where cardinality(c.brands) > 0), 'rows',$$], true);

-- ---------- D: AM decides Security requests + Manual present (P*) ----------
select pg_temp.p57('public._can_decide(sessions,change_requests)', array[
  $$(s.role = 'am' and not public._is_sg_kind(r.kind) and r.kind <> 'cross_store'$$, $$(s.role = 'am' and r.kind <> 'cross_store'$$], true);
select pg_temp.p57('public.rlpo_manual(uuid,bigint,date,text)', array[
  $$if s.role <> 'rlpo' then$$, $$if s.role not in ('rlpo','am') then$$,
  $$x.rlpo_emp = s.emp_code)$$, $$s.emp_code in (x.rlpo_emp, x.am_emp))$$], true);
select pg_temp.p57('public._cr_rows(sessions,timestamp with time zone,timestamp with time zone,text,text)', array[
  $$'approver', case when _is_sg_kind(r.kind) then 'RLPO' when$$, $$'approver', case when _is_sg_kind(r.kind) then 'RLPO / AM' when$$], true);

commit;

-- check: every column true
select to_regprocedure('public.store_phone_reset(uuid,bigint,text,text)') is not null phone_ok,
       to_regprocedure('public.store_staff_edit(uuid,bigint,text,text,text,text,text)') is not null am_edit_ok,
       to_regprocedure('public.store_staff_edit(uuid,bigint,text,text,text,text)') is null old_dropped,
       position('sg_rows' in pg_get_functiondef('public.dash_overview(uuid,date,text,time without time zone)'::regprocedure)) > 0 sg_rows_ok,
       position('_sg_status_s' in pg_get_functiondef('public.store_range(uuid,text,date,date)'::regprocedure)) > 0 range_ok,
       position('_is_sg_kind(r.kind) and r.kind' in pg_get_functiondef('public._can_decide(sessions,change_requests)'::regprocedure)) = 0 am_sg_ok;
