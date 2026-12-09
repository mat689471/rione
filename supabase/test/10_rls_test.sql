-- Test RLS / RPC con utenti simulati. Eseguire come postgres dopo 00_supabase_stub.sql + schema.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
\set M '11111111-1111-1111-1111-111111111111'
\set G '22222222-2222-2222-2222-222222222222'
\set S '33333333-3333-3333-3333-333333333333'
\set X '44444444-4444-4444-4444-444444444444'
reset role;
truncate public.completions, public.missions, public.place_presence, public.locations, public.member_roles, public.group_members, public.groups, public.profiles cascade;
delete from auth.users;
insert into auth.users (id, email) values (:'M','mattia@test'), (:'G','giulia@test'), (:'S','luca@test'), (:'X','lontano@test');
create schema if not exists t;
grant usage on schema t to authenticated, anon;
create or replace function t.expect_error(q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm !~* pat then raise exception 'errore inatteso per [%]: %', q, sqlerrm; end if;
    raise notice 'OK (bloccato come previsto): % -> %', left(q, 70), sqlerrm; return;
  end;
  raise exception 'DOVEVA FALLIRE: %', q;
end $$;
grant execute on function t.expect_error(text, text) to authenticated, anon;
create or replace function t.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not c then raise exception 'FALLITO: %', msg; end if; raise notice 'OK: %', msg; end $$;
grant execute on function t.ok(boolean, text) to authenticated, anon;

-- helper per "diventare" un utente
\set as_M 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''11111111-1111-1111-1111-111111111111'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_G 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''22222222-2222-2222-2222-222222222222'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_S 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''33333333-3333-3333-3333-333333333333'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_X 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''44444444-4444-4444-4444-444444444444'', ''role'', ''authenticated'')::text, false) \\g /dev/null'

-- Caffè di prova a Massa
\set PL '''omt:caffe-gambrinus'''

:as_M
select public.save_profile('Mattia', '🦊') \g /dev/null
select invite_code as code from public.create_group('Famiglia Ricci') \gset
:as_G
select public.save_profile('Giulia', '🌸') \g /dev/null
select public.join_group_by_code(lower(:'code')) \g /dev/null
:as_S
select public.save_profile('Luca', '🐺') \g /dev/null
select t.expect_error($$select public.join_group_by_code('ZZZZZZ')$$, 'Codice non valido');
:as_X
select public.save_profile('Lontano', '🛸') \g /dev/null

-- posizioni
:as_M
select public.update_location(44.03445, 10.14075) \g /dev/null
:as_G
select public.update_location(44.03520, 10.13980) \g /dev/null
:as_S
select public.update_location(44.03442, 10.14080) \g /dev/null
:as_X
select public.update_location(45.46420, 9.19000) \g /dev/null

\echo '--- 1. posizioni live: solo il gruppo ---'
:as_M
select t.ok((select count(*) from public.locations where user_id = :'G') = 1, 'Mattia vede la posizione di Giulia (stesso gruppo)');
select t.ok((select count(*) from public.locations where user_id = :'S') = 0, 'Mattia NON vede la posizione di Luca (estraneo)');
select set_member_role(:'G', 'moglie') \g /dev/null
:as_G
select set_member_role(:'M', 'marito') \g /dev/null
:as_S
select t.ok((select count(*) from public.locations) = 1, 'Luca vede solo la propria posizione');
select t.ok((select count(*) from public.profiles) = 1, 'Luca vede solo il proprio profilo');
select t.ok((select count(*) from public.groups) = 0, 'Luca non vede il gruppo');
select t.ok(public.group_overview() = '[]'::jsonb, 'group_overview di Luca è vuoto');
select t.expect_error($$insert into public.locations (user_id, lat, lng) values ('33333333-3333-3333-3333-333333333333', 1, 1)$$, 'permission denied');
select t.expect_error($$update public.profiles set credits = 99999 where id = auth.uid()$$, 'permission denied');
select t.expect_error($$select public.set_member_role('11111111-1111-1111-1111-111111111111', 'amico')$$, 'Non è nel tuo gruppo');
select t.expect_error($$insert into public.member_roles (owner_id, member_id, role) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 'amico')$$, 'row-level security');
:as_M
select t.ok((select (m->>'role') from jsonb_array_elements(public.group_overview()->0->'members') m where m->>'nickname' = 'Giulia') = 'moglie', 'Mattia vede Giulia come "moglie"');
:as_G
select t.ok((select (m->>'role') from jsonb_array_elements(public.group_overview()->0->'members') m where m->>'nickname' = 'Mattia') = 'marito', 'Giulia vede Mattia come "marito"');

\echo '--- 2. presenza nei posti ---'
:as_M
select (public.checkin(:PL, 'Caffè Gambrinus', 'caffe', 44.0344, 10.14078, 44.03445, 10.14075))->>'here' as here \gset
select t.ok(:here = 1, 'Mattia entra nel caffè (1 presente)');
:as_S
select t.ok((select count(*) from public.who_is_here()) = 0, 'Luca, non ancora dentro, non vede nessuno');
select t.ok((select count(*) from public.place_presence) = 0, 'Luca, non dentro, non legge la tabella presenze');
select t.expect_error($$select public.checkin('omt:caffe-gambrinus', 'x', 'caffe', 44.0344, 10.14078, 44.0400, 10.1500)$$, 'Troppo lontano');
select public.checkin(:PL, 'Caffè Gambrinus', 'caffe', 44.0344, 10.14078, 44.03442, 10.14080) \g /dev/null
select t.ok((select count(*) from public.who_is_here()) = 2, 'Luca dentro: who_is_here mostra 2 persone (lui + Mattia)');
select t.ok((select user_id is null and nickname = 'Mattia' and avatar = '🦊' and not is_group and role is null from public.who_is_here() where not is_me), 'Mattia appare a Luca solo come nickname+avatar (niente id, niente ruolo)');
select t.ok((select count(*) from public.place_presence) = 1, 'Luca legge dalla tabella solo la propria riga presenza');
select t.ok((select count(*) from public.locations where user_id <> auth.uid()) = 0, 'Luca, anche se co-presente, non legge coordinate di nessuno');
select t.ok((select count(*) from public.profiles where id <> auth.uid()) = 0, 'Luca non legge il profilo di Mattia');
:as_X
select t.ok((select count(*) from public.who_is_here()) = 0, 'Utente lontano (Milano) non vede chi c''è nel caffè');
:as_M
select t.ok((select count(*) from public.who_is_here()) = 2, 'Mattia vede 2 presenti');
select t.ok((select user_id is null and not is_group from public.who_is_here() where nickname = 'Luca'), 'Mattia vede Luca come estraneo (solo nickname)');
select t.ok((select count(*) from public.place_presence where user_id = :'S') = 0, 'Mattia non legge la riga presenza di Luca');

\echo '--- 3. bonus di gruppo e crediti lato server ---'
:as_M
select (public.award_credits(:PL, 44.03445, 10.14075))->>'mult_group' as mg \gset
select t.ok(:mg = 1, 'Mattia da solo (Luca è estraneo): moltiplicatore gruppo ×1');
select t.expect_error($$select public.award_credits('omt:caffe-gambrinus', 44.03445, 10.14075)$$, 'Già fatta');
:as_G
select public.update_location(44.03447, 10.14070) \g /dev/null
select public.checkin(:PL, 'Caffè Gambrinus', 'caffe', 44.0344, 10.14078, 44.03447, 10.14070) \g /dev/null
select (public.award_credits(:PL, 44.03447, 10.14070)) as aw \gset
select t.ok((:'aw'::jsonb->>'mult_group')::int = 2 and (:'aw'::jsonb->>'credits')::int = 30, 'Giulia con Mattia nel caffè, solo GPS: 30 × ½ × 2 gruppo = 30 crediti');
select t.ok((select role = 'marito' and is_group from public.who_is_here() where nickname = 'Mattia'), 'Giulia vede Mattia nel posto come "marito"');
select t.expect_error($$select public.award_credits('omt:altro-posto', 44.03447, 10.14070)$$, 'check-in');
select t.expect_error($$select public.award_credits('omt:caffe-gambrinus', 44.0500, 10.1600)$$, 'Troppo lontano');
:as_S
select t.ok((public.award_credits(:PL, 44.03442, 10.14080)->>'mult_group')::int = 1, 'Luca (estraneo) non prende il bonus del gruppo Ricci');
select t.ok((select credits from public.profiles where id = auth.uid()) = 15, 'Crediti di Luca aggiornati dal server: 15 (solo GPS = metà)');

\echo '--- 4. modalità Fantasma ---'
:as_G
select public.set_ghost(true) \g /dev/null
:as_M
select t.ok((select count(*) from public.locations where user_id = :'G') = 0, 'Giulia Fantasma: Mattia non vede più la sua posizione');
select t.ok((select count(*) from public.who_is_here() where nickname = 'Giulia') = 0, 'Giulia Fantasma: non compare in "chi c''è"');
:as_S
select t.ok((select count(*) from public.who_is_here() where nickname = 'Giulia') = 0, 'Giulia Fantasma: invisibile anche agli estranei');
:as_G
select public.set_ghost(false) \g /dev/null
select public.update_location(44.03447, 10.14070) \g /dev/null

\echo '--- 5. missioni di gruppo ---'
:as_G
insert into public.missions (group_id, created_by, title, place_id, place_name, lat, lng, reward_credits, needs_together)
  select id, auth.uid(), 'Colazione insieme al Gambrinus', 'omt:caffe-gambrinus', 'Caffè Gambrinus', 44.0344, 10.14078, 40, 2 from public.groups limit 1 returning id as mid \gset
select t.expect_error($$select public.complete_group_mission('$$ || :'mid' || $$', 44.03447, 10.14070)$$, 'creata da te');
:as_S
select t.ok((select count(*) from public.missions) = 0, 'Luca non vede le missioni del gruppo');
select t.expect_error($$insert into public.missions (group_id, created_by, title) select gen_random_uuid(), auth.uid(), 'hack'$$, 'row-level security|foreign key');
:as_M
select t.ok((public.complete_group_mission(:'mid', 44.03445, 10.14075)->>'credits')::int = 40, 'Mattia completa la missione di gruppo (2 membri nel posto): +40');
select t.expect_error($$select public.complete_group_mission('$$ || :'mid' || $$', 44.03445, 10.14075)$$, 'Già completata');

\echo '--- 6. uscita e scadenza della presenza ---'
:as_M
select public.update_location(44.0400, 10.1500) \g /dev/null
select t.ok((select count(*) from public.place_presence where user_id = auth.uid()) = 0, 'Mattia si allontana di ~1 km: esce automaticamente dal posto');
reset role;
update public.place_presence set last_seen_at = now() - interval '31 minutes' where user_id = :'G';
:as_S
select t.ok((select count(*) from public.who_is_here() where nickname in ('Mattia','Giulia')) = 0, 'Dopo l''uscita/scadenza (30 min) Luca non vede più nessuno del gruppo');
select public.checkout() \g /dev/null
select t.ok((select count(*) from public.who_is_here()) = 0, 'Dopo checkout who_is_here è vuoto');

\echo '--- 7. utente anonimo (non loggato) ---'
reset role; set role anon; select set_config('request.jwt.claims', '{"role":"anon"}', false) \g /dev/null
select t.expect_error($$select * from public.locations$$, 'permission denied');
select t.expect_error($$select * from public.place_presence$$, 'permission denied');
select t.expect_error($$select public.who_is_here()$$, 'permission denied');
select t.ok((select count(*) from public.sponsored_places) = 1, 'Anonimo legge solo gli sponsorizzati attivi (1 demo)');
reset role;
\echo '=== TUTTI I TEST RLS SUPERATI ==='
