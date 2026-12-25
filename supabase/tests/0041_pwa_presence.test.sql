-- 0041_pwa_presence.test.sql (Task 51): the database half of spec tests 8, 11, 23, 25, 27.
-- Runs inside one transaction that is rolled back: nothing stays. pgTAP lives in the
-- extensions schema on hosted, so plan/is/throws_ok/finish are called unqualified.
begin;
select plan(25);

insert into auth.users
  (id, instance_id, aud, role, encrypted_password, email_confirmed_at,
   raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-0000000051aa','00000000-0000-0000-0000-000000000000',
   'authenticated','authenticated','x', now(), '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-0000000051bb','00000000-0000-0000-0000-000000000000',
   'authenticated','authenticated','x', now(), '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now());
insert into profiles (id, name) values
  ('00000000-0000-0000-0000-0000000051aa','Owner Fiftyone'),
  ('00000000-0000-0000-0000-0000000051bb','Stranger Fiftyone');

-- j1: new PWA journey (no state yet). j2: a running app journey (has a state row).
-- j3: PWA journey for the calm checks.
insert into journeys (id, owner_id, from_label, to_label, from_geo, to_geo, start_at, mode, are_you_safe_word_hash, selfie_url, consent_version, status)
values
  ('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','A','B',
   st_setsrid(st_makepoint(70.0,15.0),4326)::geography, st_setsrid(st_makepoint(70.01,15.01),4326)::geography, now(), 'walk', 'h', 's', 'test', 'planned'),
  ('00000000-0000-0000-0000-0000000051f2','00000000-0000-0000-0000-0000000051aa','A','B',
   st_setsrid(st_makepoint(70.0,15.0),4326)::geography, st_setsrid(st_makepoint(70.01,15.01),4326)::geography, now(), 'walk', 'h', 's', 'test', 'monitoring'),
  ('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','A','B',
   st_setsrid(st_makepoint(70.0,15.0),4326)::geography, st_setsrid(st_makepoint(70.01,15.01),4326)::geography, now(), 'walk', 'h', 's', 'test', 'planned');
insert into journey_state (journey_id, state, changed_by) values ('00000000-0000-0000-0000-0000000051f2', 'SAFE', 'test');

-- ===== T23 the mark =====
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051bb','start','page-1',1,false),
  'forbidden', 'T22 a stranger cannot mark her journey');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','start','page-1',1,false),
  'ok', 'T23 mark before start: yes');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','start','page-1',2,false),
  'unchanged', 'T23 mark twice: no change');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f2','00000000-0000-0000-0000-0000000051aa','start','page-1',1,false),
  'refused', 'T23 a running app journey is never turned into a PWA journey');
select is((select count(*)::int from pwa_journeys where journey_id = '00000000-0000-0000-0000-0000000051f2'), 0, 'T23 no mark row on the app journey');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f2','00000000-0000-0000-0000-0000000051aa','hidden','page-1',2,false),
  'not_marked', 'T24 hidden on an unmarked journey is refused');
select is((select count(*)::int from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f2'), 0, 'T24 nothing written');

-- ===== T25 order =====
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','hidden','page-1',3,false), 'ok', 'T25 first hidden opens a period');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','hidden','page-1',4,false), 'unchanged', 'T25 hidden again: nothing');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','visible','page-1',3,false), 'stale', 'T25 a late copy (counter not higher) is ignored');
select is((select count(*)::int from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f1' and visible_at is null), 1, 'T25 still one open period');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','visible','page-1',5,false), 'ok', 'T25 visible closes it');
select ok((select last_visible_at is not null from pwa_journeys where journey_id = '00000000-0000-0000-0000-0000000051f1'), 'visible is a sign of life');
select is(pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','hidden','page-2',1,false), 'ok', 'T25 a reload (new page id) is accepted');
select throws_ok($$insert into pwa_hidden_periods (journey_id, hidden_at, calm) values ('00000000-0000-0000-0000-0000000051f1', now(), true)$$,
  '23505', null, 'T25 a second open period is impossible');

-- ===== T8 / T11 calm when hidden =====
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','start','page-3',1,false); end $do$;
insert into journey_state (journey_id, state, changed_by) values ('00000000-0000-0000-0000-0000000051f3', 'SAFE', 'test');
update journeys set ending = true, status = 'monitoring' where id = '00000000-0000-0000-0000-0000000051f3';
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','hidden','page-3',2,false); end $do$;
select is((select calm from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f3' and visible_at is null), true,
  'T11 hidden while the arrival question is open (SAFE, ending) is calm');
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','visible','page-3',3,false); end $do$;
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','hidden','page-3',4,true); end $do$;
select is((select calm from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f3' and visible_at is null), false,
  'T8 page says wrong, server says calm: not calm');
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','visible','page-3',5,false); end $do$;
update journeys set challenge_kind = 'check' where id = '00000000-0000-0000-0000-0000000051f3';
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','hidden','page-3',6,false); end $do$;
select is((select calm from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f3' and visible_at is null), false,
  'T8 open check on the server: not calm');
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','visible','page-3',7,false); end $do$;
update journeys set challenge_kind = null where id = '00000000-0000-0000-0000-0000000051f3';
insert into journey_state (journey_id, state, changed_by) values ('00000000-0000-0000-0000-0000000051f3', 'AMBER', 'test');
do $do$ begin perform pwa_presence('00000000-0000-0000-0000-0000000051f3','00000000-0000-0000-0000-0000000051aa','hidden','page-3',8,false); end $do$;
select is((select calm from pwa_hidden_periods where journey_id = '00000000-0000-0000-0000-0000000051f3' and visible_at is null), false,
  'T8 AMBER when hidden: not calm');

-- The timer's read sees the marked journey in monitoring with its open period.
select is((select count(*)::int from pwa_watch_rows() w where w.journey_id = '00000000-0000-0000-0000-0000000051f3' and w.period_id is not null and w.visible_at is null), 1,
  'pwa_watch_rows returns the open period of a marked journey in monitoring');
select is((select count(*)::int from pwa_watch_rows() w where w.journey_id = '00000000-0000-0000-0000-0000000051f2'), 0,
  'pwa_watch_rows never returns an app journey');

-- ===== T27 rights: app and browser logins can neither read, write nor call =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000051aa","role":"authenticated"}', true);
select throws_ok($$select * from pwa_journeys$$, '42501', null, 'T27 authenticated cannot read the marks');
select throws_ok($$insert into pwa_hidden_periods (journey_id, hidden_at, calm) values ('00000000-0000-0000-0000-0000000051f1', now(), true)$$, '42501', null, 'T27 authenticated cannot write');
select throws_ok($$select pwa_presence('00000000-0000-0000-0000-0000000051f1','00000000-0000-0000-0000-0000000051aa','hidden','page-9',99,false)$$, '42501', null, 'T27 authenticated cannot call pwa_presence');
reset role;
set local role anon;
select throws_ok($$select * from pwa_watch_rows()$$, '42501', null, 'T27 anon cannot call pwa_watch_rows');
reset role;

select * from finish();
rollback;
