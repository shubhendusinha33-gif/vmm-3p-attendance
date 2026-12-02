-- v5.7.1 hotfix (2 Dec 2026) — run in Supabase SQL Editor. One transaction; the last row must show every column true.
-- 1  change_requests.kind did not allow break_shift / week_off / punch_delete / phone_reset, so every direct
--    Break shift, Week off, Delete punch and Change phone link failed ("violates check constraint change_requests_kind_check").
-- 2  Selfie "TOKEN_EXPIRED": a missed audit selfie was re-asked on the next punch with its OLD token, but the photo
--    upload only accepts a selfie within 15 min of its punch → stuck. Now: if the pending selfie is older than 12 min,
--    it is closed as 'missing' and the audit selfie moves to THIS punch with a fresh token (audit still happens).
begin;

alter table public.change_requests drop constraint if exists change_requests_kind_check;
alter table public.change_requests add constraint change_requests_kind_check check (kind = any (array[
  'compoff','staff','missed_out','missed_in','sg_mispunch','sg_edit','cross_store',
  'break_shift','week_off','punch_delete','phone_reset']));

do $do$
declare d text := replace(pg_get_functiondef('public.punch_submit(text,text,text,text,text,double precision,double precision,text,uuid,boolean,text)'::regprocedure), E'\r', '');
  a1 text := 'v_pend punches;';
  a2 text := E'  if found then\n    return json_build_object(''ok'', false, ''error'', ''SELFIE_DUE''';
  a3 text := E'  insert into punches(associate_id, store_code, category_id, brand, vendor, work_date, kind, shift, lat, lng, dist_m,';
begin
  if position('v_carry' in d) > 0 then raise notice 'punch_submit already patched'; return; end if;
  if position(a1 in d) = 0 or position(a2 in d) = 0 or position(a3 in d) = 0 then raise exception 'punch_submit: patch text not found'; end if;
  d := replace(d, a1, 'v_pend punches; v_carry boolean := false;');
  d := replace(d, a2, E'  if found and v_pend.ts < now() - interval ''12 minutes'' then\n'
    || E'    -- v5.7.1: too old to upload (photo window 15 min) -> close as missing, take the audit selfie on THIS punch\n'
    || E'    update punches set photo_status = ''missing'', photo_token = null where id = v_pend.id;\n'
    || E'    v_carry := true;\n'
    || E'  elsif found then\n    return json_build_object(''ok'', false, ''error'', ''SELFIE_DUE''');
  d := replace(d, a3, E'  if v_carry and not v_photo then v_photo := true; v_token := gen_random_uuid(); end if;\n' || a3);
  execute d;
end $do$;

commit;

select pg_get_constraintdef(oid) like '%break_shift%phone_reset%' kinds_ok,
       position('v_carry' in pg_get_functiondef('public.punch_submit(text,text,text,text,text,double precision,double precision,text,uuid,boolean,text)'::regprocedure)) > 0 selfie_ok
from pg_constraint where conname = 'change_requests_kind_check';
