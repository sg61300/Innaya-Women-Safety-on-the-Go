-- 0041_pwa_presence.sql (Task 51): the 5 and 20 minute rule for PWA journeys.
--
-- A journey is a PWA journey when it has a row in pwa_journeys (the "mark"). An app
-- journey has no row and the alarm timer treats it exactly as before. The PWA page
-- tells the server when it leaves the screen ("hidden") and comes back ("visible");
-- each time away is one row in pwa_hidden_periods.
--
-- Only the server writes these tables: no right for browser or app logins (anon,
-- authenticated). Both functions are callable by service_role only.
--
-- This migration creates new objects only. It changes no existing table, function
-- or policy. It can run twice without harm.

create table if not exists public.pwa_journeys (
  journey_id uuid primary key references public.journeys(id) on delete cascade,
  marked_at timestamptz not null default now(),
  -- The page that sent the last accepted message, and its counter: a late or repeated
  -- message (same page, counter not higher) is ignored.
  page_id text,
  page_counter bigint,
  -- The last "visible" message: a sign of life, like a heartbeat.
  last_visible_at timestamptz
);

create table if not exists public.pwa_hidden_periods (
  id bigserial primary key,
  journey_id uuid not null references public.pwa_journeys(journey_id) on delete cascade,
  -- Server clock at receipt, never the phone's.
  hidden_at timestamptz not null,
  -- Calm when hidden: SAFE or RESOLVED_MONITORING (or not started yet), no open check
  -- on the server, and the page reported nothing wrong.
  calm boolean not null,
  page_wrong boolean not null default false,
  visible_at timestamptz,
  closed_by text check (closed_by in ('visible', 'heartbeat', 'alarm_end')),
  -- The quiet notice at 5 min and the "she is back" message: claimed by one tick,
  -- tried at most 3 times, and "sent" once every guardian asked was reached.
  notice_claimed_at timestamptz,
  notice_tries int not null default 0,
  notice_sent_at timestamptz,
  notice_reached uuid[] not null default '{}',
  back_claimed_at timestamptz,
  back_tries int not null default 0,
  back_sent_at timestamptz,
  back_reached uuid[] not null default '{}'
);

-- At most one open period per journey, so two messages at once cannot open two.
create unique index if not exists pwa_hidden_periods_one_open
  on public.pwa_hidden_periods (journey_id) where visible_at is null;
create index if not exists pwa_hidden_periods_journey
  on public.pwa_hidden_periods (journey_id, hidden_at desc);

alter table public.pwa_journeys enable row level security;
alter table public.pwa_hidden_periods enable row level security;
-- No policy on purpose: with RLS on and no policy, anon and authenticated see nothing.
revoke all on table public.pwa_journeys from public, anon, authenticated;
revoke all on table public.pwa_hidden_periods from public, anon, authenticated;
revoke all on sequence public.pwa_hidden_periods_id_seq from public, anon, authenticated;
grant select, insert, update, delete on table public.pwa_journeys to service_role;
grant select, insert, update, delete on table public.pwa_hidden_periods to service_role;
grant usage, select on sequence public.pwa_hidden_periods_id_seq to service_role;

-- The route /api/pwa-presence calls this with the signed-in user's id. One function,
-- one transaction, the mark row locked: two messages at the same moment cannot open
-- two periods. Returns one word the route turns into a status code.
--   start   = the mark. Only the owner, only while the journey has no state row yet.
--   hidden  = opens a period (the first one stays; repeats change nothing).
--   visible = closes the open period and counts as a sign of life.
create or replace function public.pwa_presence(
  p_journey_id uuid,
  p_user_id uuid,
  p_kind text,
  p_page_id text,
  p_counter bigint,
  p_page_wrong boolean default false
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_mark public.pwa_journeys%rowtype;
  v_state text;
  v_challenge text;
  v_calm boolean;
  v_rows int;
begin
  if p_kind is null or p_kind not in ('start', 'hidden', 'visible') then
    return 'bad_request';
  end if;
  select j.owner_id into v_owner from public.journeys j where j.id = p_journey_id;
  if v_owner is null or p_user_id is null or v_owner <> p_user_id then
    return 'forbidden';
  end if;

  if p_kind = 'start' then
    if exists (select 1 from public.pwa_journeys m where m.journey_id = p_journey_id) then
      return 'unchanged';
    end if;
    -- A journey that has a state row is armed or running: never turned into a PWA journey.
    if exists (select 1 from public.journey_state s where s.journey_id = p_journey_id) then
      return 'refused';
    end if;
    insert into public.pwa_journeys (journey_id, page_id, page_counter)
      values (p_journey_id, p_page_id, p_counter)
      on conflict (journey_id) do nothing;
    get diagnostics v_rows = row_count;
    return case when v_rows = 1 then 'ok' else 'unchanged' end;
  end if;

  select * into v_mark from public.pwa_journeys m where m.journey_id = p_journey_id for update;
  if not found then
    return 'not_marked';
  end if;
  if v_mark.page_id is not distinct from p_page_id and v_mark.page_counter is not null
     and p_counter is not null and p_counter <= v_mark.page_counter then
    return 'stale';
  end if;
  update public.pwa_journeys set page_id = p_page_id, page_counter = p_counter
    where journey_id = p_journey_id;

  if p_kind = 'hidden' then
    if exists (select 1 from public.pwa_hidden_periods h where h.journey_id = p_journey_id and h.visible_at is null) then
      return 'unchanged';
    end if;
    select s.state::text into v_state from public.journey_state s
      where s.journey_id = p_journey_id order by s.changed_at desc, s.id desc limit 1;
    select j.challenge_kind into v_challenge from public.journeys j where j.id = p_journey_id;
    v_calm := (v_state is null or v_state in ('IDLE', 'ARMED', 'SAFE', 'RESOLVED_MONITORING'))
      and v_challenge is null
      and not coalesce(p_page_wrong, false);
    insert into public.pwa_hidden_periods (journey_id, hidden_at, calm, page_wrong)
      values (p_journey_id, now(), v_calm, coalesce(p_page_wrong, false))
      on conflict do nothing;
    return 'ok';
  end if;

  -- visible
  update public.pwa_hidden_periods set visible_at = now(), closed_by = 'visible'
    where journey_id = p_journey_id and visible_at is null;
  update public.pwa_journeys set last_visible_at = now() where journey_id = p_journey_id;
  return 'ok';
end;
$$;

-- The alarm timer reads this once per tick. One row per marked journey that is in
-- `monitoring` (period columns null when nothing is open), plus one row per period
-- whose "she is back" message may still be due (also when the journey has ended).
create or replace function public.pwa_watch_rows()
returns table (
  journey_id uuid,
  journey_status text,
  owner_name text,
  marked_at timestamptz,
  last_visible_at timestamptz,
  monitoring_started_at timestamptz,
  alarm_ended_at timestamptz,
  cur_state text,
  cur_state_at timestamptz,
  period_id bigint,
  hidden_at timestamptz,
  calm boolean,
  visible_at timestamptz,
  closed_by text,
  notice_claimed_at timestamptz,
  notice_tries int,
  notice_sent_at timestamptz,
  notice_reached uuid[],
  back_claimed_at timestamptz,
  back_tries int,
  back_sent_at timestamptz,
  back_reached uuid[],
  alarm_during boolean
)
language sql stable security definer set search_path = public as $$
  with m as (
    select pj.journey_id, pj.marked_at, pj.last_visible_at, j.status as journey_status, p.name as owner_name
    from public.pwa_journeys pj
    join public.journeys j on j.id = pj.journey_id
    left join public.profiles p on p.id = j.owner_id
  ),
  per as (
    select h.*
    from public.pwa_hidden_periods h
    join m on m.journey_id = h.journey_id
    where (h.visible_at is null and m.journey_status = 'monitoring')
       or (h.notice_sent_at is not null and h.back_sent_at is null and h.back_tries < 3
           and coalesce(h.closed_by, '') <> 'alarm_end'
           and h.hidden_at > now() - interval '24 hours')
  ),
  keep as (
    select m.journey_id from m where m.journey_status = 'monitoring'
    union
    select per.journey_id from per
  )
  select
    m.journey_id,
    m.journey_status,
    m.owner_name,
    m.marked_at,
    m.last_visible_at,
    (select min(s.changed_at) from public.journey_state s
       where s.journey_id = m.journey_id and s.state::text not in ('IDLE', 'ARMED')),
    (select max(x.changed_at) from (
       select s.changed_at, s.state::text as state,
              lag(s.state::text) over (order by s.changed_at, s.id) as prev
       from public.journey_state s where s.journey_id = m.journey_id) x
     where x.prev in ('CRITICAL', 'CANCEL_HOLD') and x.state not in ('CRITICAL', 'CANCEL_HOLD')),
    cs.state,
    cs.changed_at,
    per.id,
    per.hidden_at,
    per.calm,
    per.visible_at,
    per.closed_by,
    per.notice_claimed_at,
    per.notice_tries,
    per.notice_sent_at,
    per.notice_reached,
    per.back_claimed_at,
    per.back_tries,
    per.back_sent_at,
    per.back_reached,
    case when per.id is null then null else exists (
      select 1 from public.journey_state s
      where s.journey_id = m.journey_id and s.state::text in ('CRITICAL', 'CANCEL_HOLD')
        and s.changed_at >= per.hidden_at and s.changed_at <= coalesce(per.visible_at, now())
    ) end
  from m
  left join lateral (
    select s.state::text as state, s.changed_at from public.journey_state s
    where s.journey_id = m.journey_id order by s.changed_at desc, s.id desc limit 1
  ) cs on true
  left join per on per.journey_id = m.journey_id
  where m.journey_id in (select keep.journey_id from keep)
    and (per.id is not null or m.journey_status = 'monitoring');
$$;

revoke all on function public.pwa_presence(uuid, uuid, text, text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.pwa_presence(uuid, uuid, text, text, bigint, boolean) to service_role;
revoke all on function public.pwa_watch_rows() from public, anon, authenticated;
grant execute on function public.pwa_watch_rows() to service_role;
