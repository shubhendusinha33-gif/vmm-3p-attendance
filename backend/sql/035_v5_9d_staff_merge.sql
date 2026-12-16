-- v5.9d: store_staff_merge(token, dup, keep, reason, store) - a staff member entered twice (two spellings) is merged into
-- the right name. NOTHING is erased: every punch, request, comp-off, week-off/break-shift, rating and exception of the
-- duplicate moves to the right name; only the empty duplicate name row is dropped. SM / ASM (direct), AM, admin.
create or replace function public.store_staff_merge(p_token uuid, p_dup bigint, p_keep bigint, p_reason text, p_store text default null)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare v_sc text; s sessions; d associates; k associates; v_rm text := left(nullif(btrim(coalesce(p_reason,'')), ''), 200);
  n_p int; n_cr int; n_co int; n_bs int; n_sg int; n_rt int; r record;
begin
  s := _sess_rw(p_token);
  v_sc := _edit_store(s, p_store);
  if v_sc is null then return json_build_object('ok', false, 'error', case when s.role = 'store' then 'SM_ASM_ONLY' else 'FORBIDDEN' end); end if;
  if p_dup is null or p_keep is null or p_dup = p_keep then return json_build_object('ok', false, 'error', 'BAD_INPUT'); end if;
  if length(coalesce(v_rm,'')) < 5 then return json_build_object('ok', false, 'error', 'REASON_REQUIRED'); end if;
  select * into d from associates where id = p_dup and store_code = v_sc for update;
  if not found then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  select * into k from associates where id = p_keep and store_code = v_sc for update;
  if not found then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  if d.category_id <> k.category_id then return json_build_object('ok', false, 'error', 'SAME_DEPT_ONLY'); end if;

  update punches set associate_id = k.id where associate_id = d.id; get diagnostics n_p = row_count;
  update change_requests set associate_id = k.id where associate_id = d.id; get diagnostics n_cr = row_count;
  update compoffs c set associate_id = k.id where c.associate_id = d.id
    and not exists (select 1 from compoffs x where x.associate_id = k.id and x.work_date = c.work_date); get diagnostics n_co = row_count;
  update break_shift set associate_id = k.id where associate_id = d.id; get diagnostics n_bs = row_count;
  update sg_exceptions e set associate_id = k.id where e.associate_id = d.id
    and not exists (select 1 from sg_exceptions x where x.associate_id = k.id and x.work_date = e.work_date); get diagnostics n_sg = row_count;
  update staff_rating g set associate_id = k.id where g.associate_id = d.id
    and not exists (select 1 from staff_rating x where x.associate_id = k.id and x.work_date = g.work_date); get diagnostics n_rt = row_count;
  -- same day punched under both names: re-pair IN / OUT in time order
  for r in select distinct work_date wd from punches where associate_id = k.id and work_date in (select work_date from punches where associate_id = k.id group by 1 having count(*) > 1) loop
    update punches x set kind = case when y.rn % 2 = 1 then 'IN' else 'OUT' end
    from (select id, row_number() over (order by ts) rn from punches where associate_id = k.id and work_date = r.wd) y
    where x.id = y.id and x.kind is distinct from case when y.rn % 2 = 1 then 'IN' else 'OUT' end;
  end loop;
  if k.device_id is null and d.device_id is not null then
    update associates set device_id = null where id = d.id;
    update associates set device_id = d.device_id where id = k.id;
  end if;
  delete from associates where id = d.id;
  perform _log(s.emp_code, s.role, v_sc, 'staff_merge', null,
    d.code || ' ' || d.name || ' → ' || k.code || ' ' || k.name || ' · punches moved ' || n_p || ', requests ' || n_cr || ', comp-offs ' || n_co || ' · ' || v_rm);
  return json_build_object('ok', true, 'moved', n_p, 'name', k.name);
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;
revoke all on function public.store_staff_merge(uuid,bigint,bigint,text,text) from public, authenticated;
grant execute on function public.store_staff_merge(uuid,bigint,bigint,text,text) to anon;
