-- v5.9 Phase 3 · dashboard (5 Dec 2026)
-- dash_bud(token, date): HO budget per store × dept (BUD column next to REQ* in the dashboard). Any signed-in non-store user.
create or replace function public.dash_bud(p_token uuid, p_date date)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare s sessions;
begin
  s := _sess(p_token);
  if s.role = 'store' then return json_build_object('ok', false, 'error', 'FORBIDDEN'); end if;
  return json_build_object('ok', true, 'rows', (select coalesce(json_agg(json_build_array(b.store_code, b.category_id, b.n)), '[]')
    from (select store_code, category_id, sum(morning + evening)::int n from _bud(p_date) group by 1, 2) b));
exception when others then return json_build_object('ok', false, 'error', SQLERRM);
end $function$;
revoke all on function public.dash_bud(uuid, date) from public, authenticated;
grant execute on function public.dash_bud(uuid, date) to anon;
