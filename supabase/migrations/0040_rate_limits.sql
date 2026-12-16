-- Task 34 F2/F3/Places: a shared, cross-instance rate-limit store (founder
-- "for now supabase"). The in-memory per-instance counters on /api/metrics,
-- /api/waitlist and the Places proxy reset on every redeploy and are not shared
-- across serverless instances, so an abuser can refill the DB / run up Resend and
-- Google cost by spreading calls. This table + atomic function give one shared
-- fixed-window counter for all three.
--
-- FILE ONLY, never applied by a lane (R16: no database access in the lane); the
-- founder / orchestrator applies it (SQL editor or scripts/db/apply-migration.mjs)
-- after 0039. Never edit an existing migration; this lands as a new file, ordered
-- after 0038 (0039 lives on the unmerged fix/db-hardening branch; this must not
-- clash with it — different table and functions).
--
-- Written and read ONLY by the server under the service role, which bypasses RLS.
-- RLS is on with no policies and the client roles (anon, authenticated) hold no
-- privileges, so there is no public read or write. The key is opaque to the DB
-- (the server hashes the IP before it ever leaves the process); no PII is stored.

create table if not exists public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
grant select, insert, update, delete on public.rate_limits to service_role;

-- Atomic fixed-window hit. Buckets now() into a window of p_window_seconds, bumps
-- the counter for (key, window) in ONE statement (INSERT ... ON CONFLICT DO UPDATE
-- takes a row lock, so two concurrent callers are serialised and get distinct
-- counts — exactly one can be the call that crosses the limit), and returns the
-- new count. The caller compares the count to its own per-endpoint limit, so the
-- limit lives in code and one function serves every endpoint. Stale windows for
-- the same key are deleted first so the table holds at most one row per active key.
create or replace function public.rate_limit_hit(
  p_key text,
  p_window_seconds integer
) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_bucket timestamptz;
  v_count integer;
begin
  if p_window_seconds is null or p_window_seconds <= 0 then
    raise exception 'p_window_seconds must be a positive integer';
  end if;
  v_bucket := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds
  );
  delete from public.rate_limits where key = p_key and window_start < v_bucket;
  insert into public.rate_limits (key, window_start, count)
    values (p_key, v_bucket, 1)
    on conflict (key, window_start)
    do update set count = public.rate_limits.count + 1
    returning count into v_count;
  return v_count;
end;
$$;

revoke all on function public.rate_limit_hit(text, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer) to service_role;

-- Global sweep for abandoned windows (keys that stopped hitting mid-window). The
-- hit function already prunes the active key, so the table stays small without
-- this; it is here for a scheduled purge (pg_cron) the founder may add later. Not
-- wired to any cron by this lane.
create or replace function public.rate_limit_cleanup(
  p_older_than interval default interval '1 day'
) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_deleted integer;
begin
  delete from public.rate_limits where window_start < now() - p_older_than;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.rate_limit_cleanup(interval) from public, anon, authenticated;
grant execute on function public.rate_limit_cleanup(interval) to service_role;
