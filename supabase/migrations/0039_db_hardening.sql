-- 0039_db_hardening.sql — airtight access + anti-junk hardening (Task 29, 2026-12-06)
-- Founder decision (2026-12-06): app users may write ONLY their own rows; only the
-- project team (service_role / dashboard) changes structure, rules, settings,
-- functions, or other users' data; junk/abusive data is blocked by DB checks.
--
-- SAFETY: service_role (the API's admin() client) is NEVER rate-limited and never
-- loses access here. SOS / dead-man paths (locations, heartbeats, events writes;
-- cancel/journey-state/monitoring RPCs) stay open. Per-user write limits on the
-- SOS/heartbeat tables are LEFT COMMENTED OUT below (stop condition) for the
-- founder to decide — see section (G) and REPORT.
--
-- IDEMPOTENT: safe to run more than once. CHECK constraints are added NOT VALID
-- (new writes enforced, existing rows NOT scanned) so the migration cannot abort
-- on unknown legacy rows; the founder may VALIDATE each later after a data sweep.
-- Lane has NO live DB access; repo migrations may differ from live.

begin;

-- =====================================================================
-- (A) Codify the three live revokes/grants the founder already applied
--     2026-12-06 (so repo == live and a re-apply is self-documenting).
-- =====================================================================
revoke execute on function monitoring_snapshot()                 from public, anon, authenticated;
grant  execute on function monitoring_snapshot()                 to service_role;
revoke execute on function is_active_guardian_for(uuid, uuid)    from public, anon, authenticated;
grant  execute on function is_active_guardian_for(uuid, uuid)    to service_role;
-- e2e_confirm: test-only (gated by Vault e2e_enabled). Founder revoked it from all
-- API roles. NOTE (see REPORT): mobile app/(auth) E2E confirm path now cannot call
-- it; it is a test harness path, left revoked by founder decision.
revoke execute on function e2e_confirm(text)                     from public, anon, authenticated;

-- =====================================================================
-- (B) unsafe_reports: hide reporter_id from other users, keep region
--     detail working. reporter identity readable only for own rows.
--   - base table SELECT limited to own rows (so reporter_id of others is
--     never returned by a direct read);
--   - a SECURITY DEFINER view exposes everyone's report detail WITHOUT
--     reporter_id for the region-detail screen.
--   regions.ts change (listed in REPORT): detail() reads the view.
-- =====================================================================
drop policy if exists reports_read on unsafe_reports;
create policy reports_read on unsafe_reports for select
  using (reporter_id = auth.uid());               -- own rows only (full columns incl. own reporter_id)

-- Region-detail feed: all reporters' reason/details/time per region, NO reporter_id.
-- security_invoker OFF (default) => runs as owner (postgres, bypasses RLS) => all rows.
create or replace view unsafe_reports_public
  with (security_invoker = off) as
  select id, region_id, reason, details, time_of_day, photo_url, ts
  from unsafe_reports;
revoke all on unsafe_reports_public from public, anon, authenticated;
grant select on unsafe_reports_public to authenticated, service_role;

-- =====================================================================
-- (C) hardware_interest: drop the anon INSERT policy (founder: "Remove it").
--     The public /api/waitlist route inserts via service_role, not anon.
-- =====================================================================
drop policy if exists hardware_interest_anon_insert on hardware_interest;

-- =====================================================================
-- (D) metrics_weekly* views: lock to server (founder: "Lock to server").
--     No app code reads them (verified). Revoke from anon/authenticated;
--     service_role keeps access. (Views bypass RLS as owner.)
-- =====================================================================
do $$
declare v text;
begin
  foreach v in array array[
    'metrics_weekly','metrics_weekly_north_star','metrics_weekly_m2','metrics_weekly_m3',
    'metrics_weekly_m4','metrics_weekly_m5','metrics_weekly_m6','metrics_weekly_m7',
    'metrics_weekly_m8','metrics_weekly_m9','metrics_weekly_m10'
  ] loop
    if to_regclass('public.'||v) is not null then
      execute format('revoke all on public.%I from anon, authenticated;', v);
      execute format('grant select on public.%I to service_role;', v);
    end if;
  end loop;
end $$;

-- =====================================================================
-- (E) Default-privilege hardening: no implicit PUBLIC execute on our
--     app functions. Grant only what the app calls.
--     NOTE: we do NOT blanket-revoke execute on ALL functions in schema
--     public, because PostGIS / pgcrypto / pg_net functions also live in
--     public and clients need them. We revoke per app-defined function.
-- =====================================================================
-- Future app functions created by postgres: no implicit PUBLIC execute.
-- (Extensions usually re-grant their own; see REPORT caveat.)
alter default privileges for role postgres in schema public revoke execute on functions from public;

-- regions_near: called by the mobile app as AUTHENTICATED only (home, city
-- picker, journey danger-zone check). It had only the implicit PUBLIC grant.
revoke execute on function regions_near(double precision, double precision, integer) from public, anon;
grant  execute on function regions_near(double precision, double precision, integer) to authenticated;

-- is_active_guardian(uuid): used INSIDE RLS policies, evaluated as the querying
-- user => authenticated MUST keep execute. Drop only the implicit PUBLIC/anon grant.
revoke execute on function is_active_guardian(uuid) from public, anon;
grant  execute on function is_active_guardian(uuid) to authenticated;

-- =====================================================================
-- (F) DATA CHECKS — block junk/abusive data on client-written tables.
--     All NOT VALID (enforced for new rows; legacy rows not scanned).
--     Length caps are anti-abuse ceilings set FAR above real input; the
--     founder may tighten. See REPORT for every value.
-- =====================================================================

-- locations: coordinate ranges (lat/lng are plain doubles, client-supplied).
alter table locations drop constraint if exists chk_locations_lat;
alter table locations add  constraint chk_locations_lat check (lat between -90 and 90) not valid;
alter table locations drop constraint if exists chk_locations_lng;
alter table locations add  constraint chk_locations_lng check (lng between -180 and 180) not valid;

-- heartbeats: battery is a FRACTION 0..1 (expo getBatteryLevelAsync, see
-- location.ts buildHeartbeat) — NOT 0..100. Null = read failed (allowed).
alter table heartbeats drop constraint if exists chk_heartbeats_battery;
alter table heartbeats add  constraint chk_heartbeats_battery
  check (battery is null or (battery >= 0 and battery <= 1)) not valid;

-- Text length ceilings (anti-abuse). char_length, null-tolerant.
alter table profiles drop constraint if exists chk_profiles_text;
alter table profiles add  constraint chk_profiles_text check (
  (name        is null or char_length(name)        <= 200) and
  (occupation  is null or char_length(occupation)  <= 200) and
  (company     is null or char_length(company)     <= 200) and
  (phone       is null or char_length(phone)       <= 40)  and
  (how_heard   is null or char_length(how_heard)   <= 500) and
  (photo_url   is null or char_length(photo_url)   <= 2048)
) not valid;

alter table contacts drop constraint if exists chk_contacts_text;
alter table contacts add  constraint chk_contacts_text check (
  char_length(name)  <= 200 and char_length(phone) <= 40 and
  (email is null or char_length(email) <= 320)
) not valid;

alter table journeys drop constraint if exists chk_journeys_text;
alter table journeys add  constraint chk_journeys_text check (
  char_length(from_label) <= 500 and char_length(to_label) <= 500
) not valid;

alter table unsafe_reports drop constraint if exists chk_unsafe_reports_text;
alter table unsafe_reports add  constraint chk_unsafe_reports_text check (
  char_length(reason) <= 100 and
  (details     is null or char_length(details)     <= 4000) and
  (time_of_day is null or char_length(time_of_day) <= 40)   and
  (photo_url   is null or char_length(photo_url)   <= 2048)
) not valid;

alter table unsafe_regions drop constraint if exists chk_unsafe_regions_text;
alter table unsafe_regions add  constraint chk_unsafe_regions_text check (
  (name is null or char_length(name) <= 200) and char_length(city) <= 120
) not valid;

alter table events drop constraint if exists chk_events_text;
alter table events add  constraint chk_events_text check (char_length(type) <= 120) not valid;

alter table safety_words drop constraint if exists chk_safety_words_hash;
alter table safety_words add  constraint chk_safety_words_hash check (char_length(word_hash) <= 256) not valid;

-- Timestamp sanity: guard FUTURE-dated client rows only (offline backlog may be
-- hours/days OLD and is legitimate; journeys.start_at may be future for scheduled
-- trips and is NOT capped). +1 day tolerates clock skew.
alter table events drop constraint if exists chk_events_ts_future;
alter table events add  constraint chk_events_ts_future check (ts <= now() + interval '1 day') not valid;
alter table unsafe_reports drop constraint if exists chk_unsafe_reports_ts_future;
alter table unsafe_reports add  constraint chk_unsafe_reports_ts_future check (ts <= now() + interval '1 day') not valid;

-- =====================================================================
-- (G) PER-USER WRITE LIMITS (PROPOSED — founder approves the numbers).
--     service_role / server writes (auth.uid() is null) are ALWAYS exempt.
--     Cross-user rows are left to RLS; these only count the caller's own rows.
--
--     CONSTANTS (founder-decided 2026-12-06):
--       unsafe_reports : <= 5 reports / 10 minutes per user (map abuse)
--       contacts       : <= 30 contacts TOTAL per user (no time column; count cap)
--     SOS/DEAD-MAN TABLES (locations, heartbeats, events) ARE NOT LIMITED HERE.
--     App cadence (location.ts): 1 location + 1 heartbeat per 15 s (=4/min, 2/min
--     in lite mode). events are flushed in BATCHES (offline backlog -> unbounded
--     burst) and carry SOS/runtime signals. A per-user limit on these touches the
--     SOS/dead-man path (stop condition) -> left commented for the founder.
-- =====================================================================

-- unsafe_reports: rate limit per user (ts-based window).
create or replace function unsafe_reports_rate_limit() returns trigger
  language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then return new; end if;                 -- server/service_role exempt
  if new.reporter_id is distinct from auth.uid() then return new; end if;
  select count(*) into v_count from unsafe_reports
    where reporter_id = auth.uid() and ts > now() - interval '10 minutes';  -- WINDOW
  if v_count >= 5 then                                           -- MAX
    raise exception 'rate_limit_reports: too many reports in the window'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function unsafe_reports_rate_limit() from public, anon, authenticated;
drop trigger if exists trg_unsafe_reports_rate_limit on unsafe_reports;
create trigger trg_unsafe_reports_rate_limit before insert on unsafe_reports
  for each row execute function unsafe_reports_rate_limit();

-- contacts: total-count cap per user (table has no timestamp column).
create or replace function contacts_count_cap() returns trigger
  language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then return new; end if;                 -- server/service_role exempt
  if new.owner_id is distinct from auth.uid() then return new; end if;
  select count(*) into v_count from contacts where owner_id = auth.uid();
  if v_count >= 30 then                                          -- MAX
    raise exception 'limit_contacts: too many contacts for this user'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function contacts_count_cap() from public, anon, authenticated;
drop trigger if exists trg_contacts_count_cap on contacts;
create trigger trg_contacts_count_cap before insert on contacts
  for each row execute function contacts_count_cap();

-- unsafe_regions: NO reporter/owner column -> a per-user limit is NOT possible
-- without a schema change (add created_by). Region creation is gated indirectly
-- by the unsafe_reports limit (regions.ts rolls back a region whose report fails).
-- LEFT FOR FOUNDER: add unsafe_regions.created_by uuid default auth.uid() + a limit.

-- ---- SOS / DEAD-MAN PATH LIMITS (founder decision 2026-12-06: "Per journey") ----
-- locations + heartbeats are capped PER JOURNEY at 10 inserts / rolling 60 s (11th
-- refused). The app (location.ts) sends ~4/min per active journey: 1 location + 1
-- heartbeat every 15 s, location halving to 2/min in lite mode. So 10/min is ~2.5x
-- headroom and never fires in normal use. The COUNT uses the existing PK
-- (journey_id, ts) -> no join, no new index. A refused insert is DROPPED by the app
-- (console.warn, no retry/queue: location.ts:84-91 locations, :112-113 heartbeats);
-- there is no offline backfill for these tables, so a cap cannot reject a reconnect
-- burst. ts is the server DEFAULT now() (the app omits ts), so the window is
-- server-time and a wrong phone clock cannot shift rows in/out of it.

-- locations: per-journey rate limit (10 / rolling 60 s).
create or replace function locations_rate_limit() returns trigger
  language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then return new; end if;                 -- server/service_role exempt
  select count(*) into v_count from locations
    where journey_id = new.journey_id and ts > now() - interval '60 seconds';  -- per-journey window
  if v_count >= 10 then                                          -- MAX 10 / 60 s
    raise exception 'rate_limit_locations: too many location rows in the window'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function locations_rate_limit() from public, anon, authenticated;
drop trigger if exists trg_locations_rate_limit on locations;
create trigger trg_locations_rate_limit before insert on locations
  for each row execute function locations_rate_limit();

-- heartbeats: per-journey rate limit (10 / rolling 60 s).
create or replace function heartbeats_rate_limit() returns trigger
  language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is null then return new; end if;                 -- server/service_role exempt
  select count(*) into v_count from heartbeats
    where journey_id = new.journey_id and ts > now() - interval '60 seconds';  -- per-journey window
  if v_count >= 10 then                                          -- MAX 10 / 60 s
    raise exception 'rate_limit_heartbeats: too many heartbeat rows in the window'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function heartbeats_rate_limit() from public, anon, authenticated;
drop trigger if exists trg_heartbeats_rate_limit on heartbeats;
create trigger trg_heartbeats_rate_limit before insert on heartbeats
  for each row execute function heartbeats_rate_limit();

-- events: INTENTIONALLY UNCAPPED (founder decision 2026-12-06). events batch-flush
-- from an offline queue (unbounded burst) and carry SOS/runtime signals; any cap
-- here could drop a safety event. Diary/events stays uncapped by design.

commit;
