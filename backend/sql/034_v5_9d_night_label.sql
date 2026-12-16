-- v5.9d: Security night shift label. punch_submit (v5.6) already counts a morning punch (before 12:00) as the OUT of
-- yesterday's evening IN, but punch_lookup / store_roster looked only at today's punches, so the morning screen said
-- "Next: IN" and the OUT button was locked. _punch_day() gives the work date a punch made now would land on;
-- lookup and roster use it, so the guard sees "Next: OUT" (and the store list shows the guard as IN).
create or replace function public._punch_day(p_assoc bigint, p_cat text)
returns date language plpgsql stable security definer set search_path to 'public' as $function$
declare v_today date := _ist_today(); v_last punches;
begin
  if p_cat = 'SEC' and extract(hour from _ist_now()) < 12
     and not exists (select 1 from punches where associate_id = p_assoc and work_date = v_today) then
    select * into v_last from punches where associate_id = p_assoc and work_date = v_today - 1 order by ts desc limit 1;
    if found and v_last.kind = 'IN' and v_last.shift = 'E' and v_last.ts > now() - interval '16 hours' then return v_today - 1; end if;
  end if;
  return v_today;
end $function$;

do $do$
declare d text;
begin
  d := replace(pg_get_functiondef('public.punch_lookup(text,text,text,text,text,uuid)'::regprocedure), E'\r', '');
  if position('_punch_day' in d) = 0 then
    d := replace(d, 'associate_id = h.id and work_date = _ist_today()', 'associate_id = h.id and work_date = _punch_day(h.id, h.category_id)');
    d := replace(d, 'associate_id = a.id and work_date = _ist_today()', 'associate_id = a.id and work_date = _punch_day(a.id, a.category_id)');
    if position('_punch_day' in d) = 0 then raise exception 'punch_lookup patch failed'; end if;
    execute d;
  end if;
  d := replace(pg_get_functiondef('public.store_roster(uuid,text)'::regprocedure), E'\r', '');
  if position('_punch_day' in d) = 0 then
    d := replace(d, 'p.associate_id = a.id and p.work_date = _ist_today()', 'p.associate_id = a.id and p.work_date = _punch_day(a.id, a.category_id)');
    if position('_punch_day' in d) = 0 then raise exception 'store_roster patch failed'; end if;
    execute d;
  end if;
end $do$;
revoke all on function public._punch_day(bigint, text) from public, anon, authenticated;
