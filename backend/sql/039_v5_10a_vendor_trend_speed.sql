-- v5.10a (speed fix; replaces 038): vendor / brand wise day-by-day history (trend table, drill popup, weakest stores, Excel)
-- Read only. One new function; no table or existing function is changed.
-- r = required (store split, less comp-off) · p = present (Security past days: hours rule) · i = staff who punched IN
create or replace function public.dash_vtrend(p_token uuid, p_end date, p_shift text default 'B', p_days int default 7)
returns json language plpgsql security definer set search_path = public set statement_timeout = '8s' set work_mem = '32MB' as $$
declare s sessions; v_today date := _ist_today(); v_n int := least(greatest(coalesce(p_days, 7), 1), 31); v_from date;
begin
  s := _sess(p_token);
  if s.role = 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  v_from := p_end - (v_n - 1);
  return (
  with sc as (select _scope_stores(s) code), cs as (select _scope_cats(s) id),
  dd as (select (p_end - g)::date d from generate_series(0, v_n - 1) g),
  rq as (select dd.d, r.store_code sx, r.category_id cx, lower(_bkey(r.brand, r.vendor)) k, max(_bkey(r.brand, r.vendor)) lbl,
                sum(_shift_req(r.morning, r.evening, p_shift))::int req
         from dd cross join lateral _req(dd.d) r
         where r.store_code in (select code from sc) and r.category_id in (select id from cs) group by 1, 2, 3, 4),
  raw as (select p.work_date d, p.store_code sx, p.category_id cx,
                 lower(_bkey(coalesce(nullif(p.brand, ''), a.brand), coalesce(nullif(p.vendor, ''), a.vendor))) k,
                 max(_bkey(coalesce(nullif(p.brand, ''), a.brand), coalesce(nullif(p.vendor, ''), a.vendor))) lbl,
                 count(distinct p.associate_id)::int n
          from punches p join associates a on a.id = p.associate_id
          where p.work_date between v_from and p_end and p.kind = 'IN'
            and p.store_code in (select code from sc) and p.category_id in (select id from cs)
            and (p_shift = 'B' or p.shift = p_shift)
          group by 1, 2, 3, 4),
  sg as (select g.work_date d, g.store_code sx, 'SEC'::text cx, lower(_bkey(a.brand, a.vendor)) k, max(_bkey(a.brand, a.vendor)) lbl, count(*)::int n
         from _sg_status(v_from, least(p_end, v_today - 1)) g join associates a on a.id = g.associate_id
         where 'SEC' in (select id from cs) and g.store_code in (select code from sc) and g.st in ('P', 'H', 'P*')
           and (p_shift = 'B' or g.shift = p_shift)
         group by 1, 2, 4),
  pr as (select d, sx, cx, k, lbl, n from raw where not (cx = 'SEC' and d < v_today)
         union all select d, sx, cx, k, lbl, n from sg),
  co as (select c.work_date d, a.store_code sx, a.category_id cx, lower(_bkey(a.brand, a.vendor)) k, count(*)::int n
         from compoffs c join associates a on a.id = c.associate_id
         where c.work_date between v_from and p_end and a.store_code in (select code from sc) group by 1, 2, 3, 4),
  -- v5.10a: no CTE-to-CTE joins (they ran past the time limit on live data). Stack all numbers, then add them up.
  u as (select sx, cx, k, lbl, d, req, 0 pn, 0 inn, 0 co from rq
        union all select sx, cx, k, null, d, 0, n, 0, 0 from pr
        union all select sx, cx, k, lbl, d, 0, 0, n, 0 from raw
        union all select sx, cx, k, lbl, d, 0, 0, 0, 0 from sg
        union all select sx, cx, k, null, d, 0, 0, 0, n from co),
  t as (select sx, cx, k, d, max(lbl) lbl, sum(req)::int req, sum(pn)::int pn, sum(inn)::int inn, sum(co)::int co
        from u group by sx, cx, k, d),
  w as (select sx, cx, k, max(lbl) lbl, array_agg(d) ds, array_agg(greatest(req - co, 0)) rs, array_agg(pn) ps, array_agg(inn) ins
        from t group by sx, cx, k
        having max(lbl) is not null),
  g as (select w.sx, w.cx, w.k, w.lbl, dd.d,
               coalesce(w.rs[array_position(w.ds, dd.d)], 0) req,
               coalesce(w.ps[array_position(w.ds, dd.d)], 0) pn,
               coalesce(w.ins[array_position(w.ds, dd.d)], 0) inn
        from w cross join dd)
  select json_build_object('ok', true, 'end', p_end, 'days', v_n, 'rows', (
    select coalesce(json_agg(json_build_array(z.sx, z.cx, z.lbl, z.r, z.p, z.i)), '[]') from (
      select g.sx, g.cx, g.lbl, array_agg(g.req order by g.d) r, array_agg(g.pn order by g.d) p, array_agg(g.inn order by g.d) i
      from g group by g.sx, g.cx, g.k, g.lbl
      having sum(g.req) > 0 or sum(g.pn) > 0 or sum(g.inn) > 0) z)));
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $$;
revoke execute on function public.dash_vtrend(uuid, date, text, int) from public, authenticated;
grant execute on function public.dash_vtrend(uuid, date, text, int) to anon;

notify pgrst, 'reload schema';

-- check: should return true
select exists (select 1 from pg_proc where proname = 'dash_vtrend' and proconfig::text ilike '%statement_timeout=8s%') as vtrend_fast_ok;
