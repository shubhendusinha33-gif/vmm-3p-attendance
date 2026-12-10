-- v5.9c: Security night guard = first IN at or after 18:00 IST. IN alone is enough → P (any day, past days too,
-- because status is computed on the fly). RLPO / AM exceptions still win. Day guards keep the 8 / 12-hour rule.
do $do$
declare sig text; d text;
  a text := $$    case when j.ex is not null then j.ex$$;
  b text := $$    case when j.ex is not null then j.ex
         when j.fi is not null and (j.fi at time zone 'Asia/Kolkata')::time >= time '18:00' then 'P'$$;
begin
  foreach sig in array array['public._sg_status(date,date)', 'public._sg_status_s(text,date,date)'] loop
    d := replace(pg_get_functiondef(sig::regprocedure), E'\r', '');
    if position('18:00' in d) > 0 then continue; end if;
    if position(a in d) = 0 then raise exception 'night guard patch not found in %', sig; end if;
    execute replace(d, a, b);
  end loop;
end $do$;
