-- v5.8 (2 Dec 2026) — IN / OUT cards + "Not followed" tab. Run AFTER 024. Last row must show true.
-- dash_inout(token, date, shift): per store & dept → IN, OUT, IN-without-OUT; staff list of IN-without-OUT (name, dept, IN time);
-- audit selfies missed and pending approvals per store. Scope = the login's stores / depts (Admin all, ZFM zone, AM own stores).
-- Today (live): "no OUT" counts only shifts already over (morning from 16:00, evening from 23:00 IST).
begin;

create or replace function public.dash_inout(p_token uuid, p_date date, p_shift text default 'B')
returns json language plpgsql security definer set search_path to 'public'
as $function$
declare s sessions; v_today date := _ist_today(); v_hr int := extract(hour from _ist_now())::int;
begin
  s := _sess(p_token);
  if s.role not in ('admin','zfm','am','rlpo','hodept') then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if p_date > v_today or p_date < v_today - 62 then return json_build_object('ok', false, 'error', 'BAD_DATE'); end if;
  return (
    with sc as (select _scope_stores(s) code), cs as (select _scope_cats(s) id),
    l as (select p.associate_id aid, min(p.store_code) sc, min(p.category_id) c,
                 (array_agg(p.kind order by p.ts desc))[1] last_kind, bool_or(p.kind = 'OUT') any_out,
                 (array_agg(p.shift order by p.ts))[1] sh,
                 min(p.ts) filter (where p.kind = 'IN') first_in
          from punches p
          where p.work_date = p_date and p.store_code in (select code from sc) and p.category_id in (select id from cs)
          group by p.associate_id),
    lf as (select l.*, l.last_kind = 'IN' and (p_date < v_today or (l.sh = 'M' and v_hr >= 16) or (l.sh = 'E' and v_hr >= 23)) no_out
           from l where p_shift = 'B' or l.sh = p_shift)
    select json_build_object('ok', true, 'date', p_date, 'live', p_date = v_today, 'hour', v_hr,
      'rows', (select coalesce(json_agg(json_build_array(x.sc, x.c, x.n_in, x.n_out, x.n_no)), '[]') from (
                 select lf.sc, lf.c, count(*) filter (where lf.first_in is not null)::int n_in,
                        count(*) filter (where lf.any_out)::int n_out, count(*) filter (where lf.no_out)::int n_no
                 from lf group by 1, 2) x),
      'staff', (select coalesce(json_agg(json_build_array(lf.sc, lf.c, a.name, a.code, to_char(lf.first_in at time zone 'Asia/Kolkata', 'HH24:MI'), lf.sh)
                 order by lf.sc, lf.c, a.name), '[]')
                from lf join associates a on a.id = lf.aid where lf.no_out),
      'selfie', (select coalesce(json_agg(json_build_array(y.store_code, y.n)), '[]') from (
                 select p.store_code, count(*)::int n from punches p
                 where p.work_date = p_date and p.store_code in (select code from sc)
                   and (p.photo_status = 'missing' or (p.photo_status = 'pending' and p.ts < now() - interval '15 minutes')) group by 1) y),
      'pending', (select coalesce(json_agg(json_build_array(z.store_code, z.n)), '[]') from (
                 select r.store_code, count(*)::int n from change_requests r
                 where r.status = 'pending' and r.store_code in (select code from sc) group by 1) z))
  );
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;

revoke all on function public.dash_inout(uuid, date, text) from public;
grant execute on function public.dash_inout(uuid, date, text) to anon;

commit;

select to_regprocedure('public.dash_inout(uuid,date,text)') is not null inout_ok;
