-- v5.9 Phase 3 · Manpower: where a dept is missing staff + add staff by template (5 Dec 2026)
-- admin_mp_missing(token, days): per store × dept × brand · required (store split, M+E) vs staff who punched
--   in the last N days (default 30) · only lines where staff < required.
-- admin_assoc_add(token, rows): rows [{store, cat, brand, vendor, name}] → new associate (same code pattern as
--   first punch: CAT-STORE-NNN). Already there (same store / dept / brand / name) → skipped, not duplicated.

create or replace function public.admin_mp_missing(p_token uuid, p_days int default 30)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  s := _admin(p_token);
  return json_build_object('ok', true, 'days', p_days, 'rows', (
    with q as (select r.store_code, r.category_id, coalesce(r.brand, '') brand, max(r.vendor) vendor, sum(r.morning + r.evening)::int req
                 from _req(d) r group by 1, 2, 3),
         f as (select a.store_code, a.category_id, a.brand, count(distinct p.associate_id)::int staff
                 from punches p join associates a on a.id = p.associate_id where p.work_date > d - greatest(p_days, 1) group by 1, 2, 3)
    select coalesce(json_agg(json_build_object('store', q.store_code, 'name', st.name, 'am', coalesce(am.name, st.am_emp), 'zfm', coalesce(zf.name, st.zfm_emp),
             'cat', q.category_id, 'brand', q.brand, 'vendor', q.vendor, 'req', q.req, 'staff', coalesce(f.staff, 0), 'miss', q.req - coalesce(f.staff, 0))
             order by coalesce(zf.name, ''), coalesce(am.name, ''), q.store_code, q.category_id), '[]')
      from q left join f using (store_code, category_id, brand)
      join stores st on st.store_code = q.store_code and st.active and not coalesce(st.is_test, false)
      left join users am on am.emp_code = st.am_emp left join users zf on zf.emp_code = st.zfm_emp
     where q.req > coalesce(f.staff, 0)));
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

create or replace function public.admin_assoc_add(p_token uuid, p_rows jsonb)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions; r jsonb; v_st text; v_cat text; v_br text; v_nm text; v_seq int; n int := 0; sk int := 0; errs jsonb := '[]';
begin
  s := _admin(p_token);
  if s.view_by is not null then raise exception 'READ_ONLY'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    v_st := upper(btrim(coalesce(r->>'store', ''))); v_cat := upper(btrim(coalesce(r->>'cat', '')));
    v_br := btrim(coalesce(r->>'brand', '')); v_nm := initcap(regexp_replace(btrim(coalesce(r->>'name', '')), '\s+', ' ', 'g'));
    if not exists (select 1 from stores where store_code = v_st) then errs := errs || jsonb_build_object('key', v_st || ' ' || v_nm, 'error', 'Store not found'); continue; end if;
    if not exists (select 1 from categories where id = v_cat) then errs := errs || jsonb_build_object('key', v_st || ' ' || v_nm, 'error', 'Dept not found'); continue; end if;
    if length(v_nm) < 2 then errs := errs || jsonb_build_object('key', v_st, 'error', 'Name missing'); continue; end if;
    if exists (select 1 from associates where store_code = v_st and category_id = v_cat and brand = v_br and norm_name = _norm(v_nm)) then sk := sk + 1; continue; end if;
    select coalesce(max(nullif(regexp_replace(code, '^.*-', ''), '')::int), 0) + 1 into v_seq
      from associates where store_code = v_st and category_id = v_cat and code ~ '-[0-9]+$';
    insert into associates(code, store_code, category_id, brand, vendor, name, norm_name)
    values (v_cat || '-' || v_st || '-' || lpad(v_seq::text, 3, '0'), v_st, v_cat, v_br, nullif(btrim(coalesce(r->>'vendor', '')), ''), v_nm, _norm(v_nm));
    n := n + 1;
  end loop;
  perform _log(s.emp_code, s.role, null, 'master_edit', null, 'staff added: ' || n || ' · skipped ' || sk);
  return json_build_object('ok', true, 'added', n, 'skipped', sk, 'errors', errs);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

revoke all on function public.admin_mp_missing(uuid,int) from public, authenticated;
revoke all on function public.admin_assoc_add(uuid,jsonb) from public, authenticated;
grant execute on function public.admin_mp_missing(uuid,int) to anon;
grant execute on function public.admin_assoc_add(uuid,jsonb) to anon;
