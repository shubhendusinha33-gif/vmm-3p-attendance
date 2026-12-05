-- v5.9b (5 Dec 2026): no selfie skip. photo_fail only logs the reason; the photo token stays valid until
-- the next punch closes it (edge function "photo" v13: 24 h safety cap instead of a short expiry).
create or replace function public.photo_fail(p_photo_token uuid, p_reason text, p_skip boolean default false)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare v_id bigint;
begin
  update punches set photo_tries = photo_tries + 1,
         photo_error = left(coalesce(nullif(btrim(p_reason), ''), 'Unknown'), 60)
   where photo_token = p_photo_token and photo_status = 'pending'
  returning id into v_id;
  return json_build_object('ok', v_id is not null);
end $function$;
