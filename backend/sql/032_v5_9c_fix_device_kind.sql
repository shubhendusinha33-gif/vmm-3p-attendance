-- v5.9c: store "Fix mis-punch" inserted device_kind 'fix', which breaks punches_device_kind_check
-- (allowed: 'own', 'mod'). A store-entered fix is a moderated entry, so it is stored as 'mod'
-- (same as other store-phone punches; mod_emp still records who did it).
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
