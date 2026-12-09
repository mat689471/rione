-- Test delle migrazioni 003-005: locali e QR, privacy del locale, Aperto a conoscere, saluti, Blocca/Segnala, quiz, Re del locale.
-- Eseguire dopo 10_rls_test.sql (riusa t.ok / t.expect_error). Utenti: M e G (stesso gruppo), S estraneo, X lontano, O proprietario locale, A admin.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
\set M '11111111-1111-1111-1111-111111111111'
\set G '22222222-2222-2222-2222-222222222222'
\set S '33333333-3333-3333-3333-333333333333'
\set X '44444444-4444-4444-4444-444444444444'
\set O '77777777-7777-7777-7777-777777777777'
\set A '88888888-8888-8888-8888-888888888888'
reset role;
insert into auth.users (id, email) values (:'O','bar@test'), (:'A','admin@test') on conflict do nothing;
insert into public.admins (user_id) values (:'A') on conflict do nothing;
\set as_M 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''11111111-1111-1111-1111-111111111111'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_G 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''22222222-2222-2222-2222-222222222222'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_S 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''33333333-3333-3333-3333-333333333333'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_X 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''44444444-4444-4444-4444-444444444444'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_O 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''77777777-7777-7777-7777-777777777777'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_A 'reset role; set role authenticated; select set_config(''request.jwt.claims'', json_build_object(''sub'', ''88888888-8888-8888-8888-888888888888'', ''role'', ''authenticated'')::text, false) \\g /dev/null'
\set as_anon 'reset role; set role anon; select set_config(''request.jwt.claims'', json_build_object(''role'', ''anon'')::text, false) \\g /dev/null'

-- pulizia di eventuali presenze lasciate dal test 10
truncate public.place_presence, public.locations, public.completions cascade;
:as_X
select public.save_profile('Lontano', '🐙') \g /dev/null

\echo '--- 1. adesione del locale e approvazione manuale ---'
:as_O
select public.register_venue('Bar Test', 'bar', 'Via Roma 1', 'Massa', 44.0350, 10.1400, 'Mario', '333000', null) as vid \gset
select t.ok((select status from public.venues where id = :'vid') = 'in_attesa', 'il proprietario vede il suo locale «in attesa»');
select t.ok((select qr_token from public.venues where id = :'vid') is null, 'nessun QR prima dell''approvazione');
select t.expect_error($$select public.rotate_venue_token('$$ || :'vid' || $$')$$, 'approvato');
:as_anon
select t.ok(jsonb_array_length(public.venues_public(10, 44, 10.3, 44.1)) = 0, 'anonimo: locale non approvato invisibile');
:as_M
select t.expect_error($$select public.admin_set_venue_status('$$ || :'vid' || $$', 'approvato')$$, 'Solo admin');
select t.ok((select count(*) from public.venues) = 0, 'un giocatore non legge la tabella dei locali (contatti privati)');
:as_A
select (public.admin_set_venue_status(:'vid', 'approvato'))->>'qr_token' as tok \gset
select t.ok(length(:'tok') = 24, 'admin approva: generato il token QR');
:as_anon
select public.venues_public(10, 44, 10.3, 44.1)->0 as pub \gset
select t.ok(:'pub'::jsonb->>'name' = 'Bar Test' and not (:'pub'::jsonb ? 'qr_token') and not (:'pub'::jsonb ? 'contact_phone') and not (:'pub'::jsonb ? 'owner_id'),
  'anonimo: locale approvato visibile SENZA token, contatti e proprietario');

\echo '--- 2. check-in col QR ---'
:as_M
select t.expect_error($$select public.qr_checkin('sbagliato', 44.0350, 10.1400)$$, 'non valido');
select t.expect_error($$select public.qr_checkin('$$ || :'tok' || $$', 44.0500, 10.1400)$$, 'Sei a');
select public.qr_checkin(:'tok', 44.0352, 10.1401) as q1 \gset
select t.ok((:'q1'::jsonb->>'credits')::int = 40, 'QR + GPS: crediti PIENI (bar = 40)');
select t.ok((select verified from public.place_presence where user_id = auth.uid()), 'presenza marcata come verificata');
select t.ok((public.qr_checkin(:'tok', 44.0352, 10.1401)->>'credits')::int = 0, 'secondo QR entro 20 h: 0 crediti (cooldown)');
select t.expect_error($$select public.award_credits('v:$$ || :'vid' || $$', 44.0352, 10.1401)$$, 'Già fatta');
:as_G
select t.ok((public.qr_checkin(:'tok', 44.0349, 10.1399)->>'credits')::int = 80, 'Giulia col QR insieme a Mattia: 40 × 2 gruppo = 80');

\echo '--- 3. il locale vede solo numeri aggregati ---'
:as_O
select t.ok((select count(*) from public.venue_visits) = 0, 'proprietario: 0 righe da venue_visits');
select t.ok((select count(*) from public.place_checkins) = 0, 'proprietario: 0 righe da place_checkins');
select t.ok((select count(*) from public.completions) = 0, 'proprietario: 0 righe da completions');
select t.ok((select count(*) from public.profiles) = 0, 'proprietario: non legge profili altrui');
select t.ok((select count(*) from public.place_presence) = 0, 'proprietario: non legge le presenze');
select t.ok((select count(*) from public.who_is_here()) = 0, 'proprietario fuori dal locale: who_is_here vuoto');
select t.ok((select visits = 2 and players = 2 and new_players = 2 from public.venue_stats(:'vid', 7) where day = public.rome_today()), 'statistiche di oggi: 2 visite verificate, 2 giocatori unici, 2 nuovi');
select t.ok(not exists (select 1 from jsonb_object_keys(public.venue_summary(:'vid')) k where k ~ 'user|nick|avatar'), 'riepilogo senza campi identificativi');
select t.ok((public.venue_summary(:'vid')->>'here_now')::int = 2, 'riepilogo: 2 giocatori dentro adesso');
insert into public.venue_offers (venue_id, title, reward, needs_people, credits) values (:'vid', 'Vieni in 2', 'Dessert gratis', 2, 50) returning id as oid \gset
insert into public.venue_events (venue_id, title, kind, starts_at) values (:'vid', 'Quiz stasera', 'quiz', now() + interval '3 hours');
:as_X
select t.expect_error($$select public.venue_stats('$$ || :'vid' || $$')$$, 'Non è il tuo');
select t.expect_error($$insert into public.venue_offers (venue_id, title) values ('$$ || :'vid' || $$', 'Offerta pirata')$$, 'row-level security');
:as_anon
select t.ok(jsonb_array_length(public.venues_public(10, 44, 10.3, 44.1)->0->'offers') = 1 and jsonb_array_length(public.venues_public(10, 44, 10.3, 44.1)->0->'events') = 1, 'offerta ed evento pubblici sul locale');
:as_M
select public.claim_offer(:'oid', 44.0352, 10.1401) as cl \gset
select t.ok(length(:'cl'::jsonb->>'code') = 5 and (:'cl'::jsonb->>'credits')::int = 50, 'offerta «vieni in 2» riscattata (2 del gruppo col QR): codice + 50 crediti');
:as_S
select t.expect_error($$select public.claim_offer('$$ || :'oid' || $$', 44.0352, 10.1401)$$, 'check-in col QR');
:as_O
select public.redeem_claim(:'vid', :'cl'::jsonb->>'code') as rd \gset
select t.ok((:'rd'::jsonb->>'ok')::boolean and not (:'rd'::jsonb ? 'user_id') and not (:'rd'::jsonb ? 'nickname'), 'il locale convalida il codice senza sapere chi è');
select t.ok(not (public.redeem_claim(:'vid', :'cl'::jsonb->>'code')->>'ok')::boolean, 'codice già usato');

\echo '--- 4. Aperto a conoscere: solo opt-in, solo nello stesso locale ---'
:as_S
select public.save_profile('Luca', '🎧') \g /dev/null
select public.checkin('v:' || :'vid', 'Bar Test', 'bar', 44.0350, 10.1400, 44.0351, 10.1400, false) \g /dev/null
select t.ok((select count(*) from public.who_is_here()) = 3, 'Luca (GPS) vede 3 presenti col solo nickname');
select t.ok((select count(*) from public.who_is_here() where user_id is not null and not is_me) = 0, 'agli estranei nessun user_id');
select t.expect_error($$select public.set_open_mode(true, 'ciao', array['Calcio'])$$, '18 anni');
select public.confirm_adult(true) \g /dev/null
select t.ok((public.set_open_mode(true, 'Amo il calcio', array['Calcio','Musica','TagFinto'])->'tags') = '["Calcio", "Musica"]'::jsonb, 'Luca attiva la modalità (tag non ammessi scartati)');
select t.ok((select count(*) from public.open_people_here()) = 0, 'Luca NON vede Mattia, che non ha attivato la modalità');
:as_M
select t.ok((select count(*) from public.open_people_here()) = 0, 'Mattia (non opt-in) non vede nessuno');
select public.confirm_adult(true) \g /dev/null
select public.set_open_mode(true, 'Quiz?', array['Videogiochi']) \g /dev/null
select handle as h_luca from public.open_people_here() where nickname = 'Luca' \gset
select t.ok(:'h_luca' is not null, 'Mattia ora vede Luca (entrambi opt-in, stesso locale)');
:as_S
select t.ok((select nickname from public.open_people_here()) = 'Mattia', 'Luca vede Mattia: nickname, frase, tag (niente posizione)');
select handle as h_m from public.open_people_here() \gset
:as_X
select t.ok((select count(*) from public.open_people_here()) = 0, 'chi non è nel locale non vede nessuno');
select t.expect_error($$select public.send_poke('$$ || :'h_m' || $$', 'saluto')$$, 'Attiva');

\echo '--- 5. saluto e sfida ---'
:as_S
select public.send_poke(:'h_m', 'saluto') \g /dev/null
select t.expect_error($$select public.send_poke('$$ || :'h_m' || $$', 'saluto')$$, 'già mandato');
:as_M
select (public.my_pokes()->'incoming'->0->>'id') as pk1 \gset
select t.ok((public.my_pokes()->'incoming'->0->>'nickname') = 'Luca', 'Mattia riceve il saluto di Luca');
select t.ok((public.answer_poke(:'pk1', true)->>'status') = 'accettato', 'Mattia ricambia il saluto');
:as_S
select public.send_poke(:'h_m', 'sfida') \g /dev/null
:as_M
select (public.my_pokes()->'incoming'->0->>'id') as pk2 \gset
select (public.answer_poke(:'pk2', true)->>'quiz_id') as sfida \gset
select t.ok(:'sfida' is not null, 'sfida accettata: creata la sfida 1 contro 1');
:as_S
select t.ok((public.quiz_state(:'sfida')->'me'->>'team') = 'rossa' and jsonb_array_length(public.quiz_state(:'sfida')->'players') = 2, 'Luca è nella sfida (rossa contro blu)');
:as_G
select t.expect_error($$select public.quiz_join('$$ || :'sfida' || $$', null)$$, 'privata');

\echo '--- 6. quiz a squadre ---'
:as_M
select public.quiz_create('squadre') as qz \gset
:as_S
select (public.quiz_join(:'qz', null)->>'team') as team_s \gset
select t.ok(:'team_s' = 'blu', 'Luca entra e va nella squadra con meno giocatori (blu)');
:as_X
select t.expect_error($$select public.quiz_join('$$ || :'qz' || $$', null)$$, 'check-in qui');
select t.expect_error($$select * from public.quiz_questions$$, 'permission denied');
:as_M
select t.expect_error($$select * from public.quiz_questions$$, 'permission denied');
select t.expect_error($$select public.quiz_answer('$$ || :'qz' || $$', 0, 1)$$, 'non è ancora iniziato');
select t.ok(public.quiz_state(:'qz')->>'phase' = 'lobby' and public.quiz_state(:'qz')->'question' = 'null'::jsonb, 'in attesa: nessuna domanda ancora');
reset role;
update public.quiz_sessions set starts_at = now() - interval '1 second' where id = :'qz';
select q.correct as ok0 from public.quiz_sessions s join public.quiz_questions q on q.id = s.q_ids[1] where s.id = :'qz' \gset
:as_M
select t.ok(public.quiz_state(:'qz')->>'phase' = 'domanda' and public.quiz_state(:'qz')->'correct' = 'null'::jsonb, 'durante la domanda la risposta giusta NON viene inviata');
select public.quiz_answer(:'qz', 0, :ok0) \g /dev/null
select t.expect_error($$select public.quiz_answer('$$ || :'qz' || $$', 0, 0)$$, 'già risposto');
:as_S
select public.quiz_answer(:'qz', 0, (:ok0 + 1) % 4) \g /dev/null
:as_M
select t.ok((public.quiz_state(:'qz')->'teams'->0->>'label') = 'Squadra rossa' and (public.quiz_state(:'qz')->'teams'->0->>'score')::int > 100, 'punteggio della squadra rossa aggiornato');
reset role;
update public.quiz_sessions set starts_at = now() - interval '1 hour' where id in (:'qz', :'sfida');
:as_M
select t.ok(public.quiz_state(:'qz')->>'phase' = 'finito', 'quiz finito');
select t.ok((public.quiz_claim(:'qz')->>'credits')::int = 40, 'squadra vincente: +40 crediti');
select t.ok((public.quiz_claim(:'qz')->>'credits')::int = 0, 'premio una volta sola');
:as_S
select t.ok((public.quiz_claim(:'qz')->>'credits')::int = 10, 'squadra perdente che ha risposto: +10');

\echo '--- 7. Re del locale ---'
:as_M
select t.ok((public.place_king('v:' || :'vid')->'top'->0->>'nickname') in ('Mattia', 'Giulia'), 'classifica settimanale del locale');
:as_X
select t.expect_error($$select public.place_king('v:$$ || :'vid' || $$')$$, 'questa settimana');

\echo '--- 8. Blocca: il bloccato sparisce ovunque ---'
:as_M
select t.ok(public.block_user(null, :'h_luca'), 'Mattia blocca Luca (dall''handle anonimo)');
select t.ok(not exists (select 1 from public.who_is_here() where nickname = 'Luca'), 'Mattia non vede più Luca tra i presenti');
select t.ok(not exists (select 1 from public.open_people_here() where nickname = 'Luca'), 'né tra gli «aperti a conoscere»');
select t.ok(not exists (select 1 from jsonb_array_elements(public.place_king('v:' || :'vid')->'top') e where e->>'nickname' = 'Luca'), 'né in classifica');
select t.ok(not exists (select 1 from jsonb_array_elements(public.quiz_state(:'qz')->'players') e where e->>'nickname' = 'Luca'), 'né nei giocatori del quiz');
select t.ok((select nickname from public.my_blocks()) = 'Luca', 'Luca è nella lista dei bloccati di Mattia');
:as_S
select t.ok(not exists (select 1 from public.who_is_here() where nickname = 'Mattia'), 'e Luca non vede più Mattia (blocco nei due versi)');
select t.ok(not exists (select 1 from public.open_people_here() where nickname = 'Mattia'), 'Luca non vede Mattia tra gli aperti');
select t.expect_error($$select public.send_poke('$$ || :'h_m' || $$', 'saluto')$$, 'non è più disponibile');
-- blocco dentro il gruppo
:as_G
select t.ok(public.block_user(:'M', null), 'Giulia blocca Mattia (stesso gruppo)');
:as_M
select t.ok(not exists (select 1 from jsonb_array_elements(public.group_overview()->0->'members') m where m->>'nickname' = 'Giulia'), 'Giulia sparisce dai membri del gruppo di Mattia');
select t.ok((select count(*) from public.locations where user_id = :'G') = 0 and (select count(*) from public.profiles where id = :'G') = 0, 'e dalla sua mappa (posizioni e profili)');
select t.ok(not exists (select 1 from public.who_is_here() where nickname = 'Giulia'), 'e dai presenti nel locale');
:as_G
select public.unblock_user(:'M') \g /dev/null
:as_M
select t.ok(exists (select 1 from jsonb_array_elements(public.group_overview()->0->'members') m where m->>'nickname' = 'Giulia'), 'sbloccata: Giulia torna visibile');

\echo '--- 9. Segnala + pagina admin ---'
:as_G
select handle as h_luca_g from public.who_is_here() where nickname = 'Luca' \gset
select t.ok(public.report_user(null, :'h_luca_g', 'presenza', 'molestie', 'Messaggi insistenti') > 0, 'Giulia segnala Luca dai presenti');
select t.expect_error($$select public.admin_reports()$$, 'Solo admin');
:as_A
select (public.admin_reports()->0->>'id')::bigint as rid \gset
select t.ok((public.admin_reports()->0->>'reported_nick') = 'Luca', 'l''admin vede la segnalazione');
select public.admin_resolve_report(:rid, 'azione', 'bannato', true) \g /dev/null
:as_G
select t.ok(not exists (select 1 from public.who_is_here() where nickname = 'Luca'), 'Luca bannato: sparisce per tutti');
:as_S
select t.expect_error($$select public.set_open_mode(true, 'x', '{}')$$, 'sospeso');
select t.ok((select count(*) from public.profiles where id = auth.uid()) = 1, 'il bannato legge ancora il proprio profilo (per vedere l''avviso)');

\echo '--- 10. uscita: la modalità si spegne da sola ---'
:as_M
select public.checkout() \g /dev/null
select t.ok((select count(*) from public.open_mode) = 0, 'Mattia esce dal locale: «Aperto a conoscere» spento');
select t.ok(public.my_open() is null, 'my_open vuoto');

\echo '--- 11. cancellazione account del locale ---'
:as_O
select public.delete_my_account() \g /dev/null
reset role;
select t.ok((select count(*) from public.venues where id = :'vid') = 0 and (select count(*) from public.venue_offers where venue_id = :'vid') = 0, 'account del locale cancellato: locale, offerte ed eventi spariscono');
select t.ok((public.app_features()->>'v')::int >= 5, 'app_features >= 5');
\echo '=== TUTTI I TEST 003-005 SUPERATI ==='
