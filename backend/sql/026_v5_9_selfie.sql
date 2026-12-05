-- v5.9 Phase 1 · Selfie never blocks a punch (5 Dec 2026)
-- 1  punches.photo_error / photo_tries: every failed selfie keeps a reason (shown in Selfie health).
-- 2  punch_submit: a pending audit selfie NEVER blocks the next punch any more (was: blocked for 12 min with
--    SELFIE_DUE, then the old token expired at 15 min → "TOKEN_EXPIRED", store stuck). The old one is closed as
--    'missing' (reason kept) and the audit selfie moves to THIS punch with a fresh token.
-- 3  photo_fail(token, reason, skip): the phone reports a failed try; after 2 tries the staff can skip —
--    the punch stays saved (present), selfie marked 'missing' with the reason.
-- 4  The photo edge function upload window goes from 15 min to 120 min (deployed separately).
begin;

alter table public.punches add column if not exists photo_error text;
alter table public.punches add column if not exists photo_tries smallint not null default 0;

do $do$
declare d text := replace(pg_get_functiondef('public.punch_submit(text,text,text,text,text,double precision,double precision,text,uuid,boolean,text)'::regprocedure), E'\r', '');
  a1 text := E'  if found and v_pend.ts < now() - interval ''12 minutes'' then\n';
  a2 text := E'    update punches set photo_status = ''missing'', photo_token = null where id = v_pend.id;\n';
begin
  if position('v5.9 never block' in d) > 0 then raise notice 'punch_submit already patched'; return; end if;
  if position(a1 in d) = 0 or position(a2 in d) = 0 then raise exception 'punch_submit: patch text not found'; end if;
  d := replace(d, a1, E'  if found then  -- v5.9 never block: any pending selfie is closed, audit moves to this punch\n');
  d := replace(d, a2, E'    update punches set photo_status = ''missing'', photo_token = null,\n'
    || E'      photo_error = coalesce(photo_error, ''Not taken before next punch'') where id = v_pend.id;\n');
  execute d;
end $do$;

create or replace function public.photo_fail(p_photo_token uuid, p_reason text, p_skip boolean default false)
returns json language plpgsql security definer set search_path to 'public' as $function$
declare v_id bigint;
begin
  update punches set photo_tries = photo_tries + 1,
         photo_error = left(coalesce(nullif(btrim(p_reason), ''), 'Unknown'), 60),
         photo_status = case when p_skip then 'missing' else photo_status end,
         photo_token  = case when p_skip then null else photo_token end
   where photo_token = p_photo_token and photo_status = 'pending'
  returning id into v_id;
  return json_build_object('ok', v_id is not null);
end $function$;
revoke all on function public.photo_fail(uuid,text,boolean) from public, authenticated;
grant execute on function public.photo_fail(uuid,text,boolean) to anon;

-- today's stuck pending selfies older than 2 h: close them so nobody is asked again
update public.punches set photo_status = 'missing', photo_token = null, photo_error = coalesce(photo_error, 'Expired (before v5.9)')
 where photo_status = 'pending' and ts < now() - interval '2 hours';

commit;

select position('v5.9 never block' in pg_get_functiondef('public.punch_submit(text,text,text,text,text,double precision,double precision,text,uuid,boolean,text)'::regprocedure)) > 0 as never_block_ok,
       exists (select 1 from pg_proc where proname = 'photo_fail') as photo_fail_ok,
       (select count(*) from public.punches where photo_status = 'pending') as pending_now;
