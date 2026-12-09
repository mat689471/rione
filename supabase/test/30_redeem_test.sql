-- Test 006: riscatto premi (costo in crediti, buono monouso 15 minuti, rimborso, storico senza identità).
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


\echo '--- 12. riscatto premi ---'
reset role;
insert into auth.users (id, email) values (:'O','bar@test') on conflict do nothing;
insert into public.admins (user_id) values (:'A') on conflict do nothing;
:as_G
select public.save_profile('Giulia', '🌸') \g /dev/null
:as_O
select public.register_venue('Bar Premi', 'bar', 'Via Roma 2', 'Massa', 44.0350, 10.1400, 'Mario', '333000', null) as vid \gset
:as_A
select public.admin_set_venue_status(:'vid', 'approvato', null) \g /dev/null
reset role;
select qr_token as tok from public.venues where id = :'vid' \gset
:as_O
insert into public.venue_offers (venue_id, title, reward, needs_people, credits, cost) values (:'vid', 'Caffè offerto', 'Un caffè', 1, 0, 40) returning id as o1 \gset
insert into public.venue_offers (venue_id, title, reward, needs_people, credits, cost) values (:'vid', 'Dolce', 'Un dolce', 1, 0, 30) returning id as o2 \gset
select t.expect_error($$insert into public.venue_offers (venue_id, title, cost) values ('$$ || :'vid' || $$', 'Costoso', 9000)$$, 'cost');
:as_M
select public.qr_checkin(:'tok', 44.0351, 10.1400) \g /dev/null
reset role;
update public.profiles set credits = 100 where id = :'M';
:as_M
select public.claim_offer(:'o1', 44.0351, 10.1400) as c1 \gset
select t.ok((:'c1'::jsonb->>'cost')::int = 40 and (:'c1'::jsonb->>'total')::int = 60 and length(:'c1'::jsonb->>'code') = 5, 'riscatto: costa 40 crediti (100 → 60), codice di 5 caratteri');
select t.ok((:'c1'::jsonb->>'expires_at')::timestamptz between now() + interval '14 minutes' and now() + interval '15 minutes 5 seconds', 'il buono scade tra 15 minuti');
select public.claim_offer(:'o1', 44.0351, 10.1400) as c1b \gset
select t.ok((:'c1b'::jsonb->>'again')::boolean and (:'c1b'::jsonb->>'code') = (:'c1'::jsonb->>'code') and (select credits from public.profiles where id = auth.uid()) = 60, 'secondo tap: stesso buono, nessun doppio addebito');
select t.ok(exists (select 1 from jsonb_array_elements(public.my_claims()) e where e->>'state' = 'attivo'), 'my_claims mostra il buono attivo');
:as_G
select public.qr_checkin(:'tok', 44.0351, 10.1400) \g /dev/null
reset role;
update public.profiles set credits = 10 where id = :'G';
:as_G
select t.expect_error($$select public.claim_offer('$$ || :'o1' || $$', 44.0351, 10.1400)$$, 'Crediti insufficienti');
select t.ok((select credits from public.profiles where id = auth.uid()) = 10, 'crediti insufficienti: nulla addebitato');
select t.expect_error($$select public.redeem_claim('$$ || :'vid' || $$', 'AAAAA')$$, 'Non è il tuo locale');
:as_O
select t.ok((select count(*) from public.offer_claims) = 0, 'il locale non legge le righe di offer_claims');
select public.check_claim(:'vid', :'c1'::jsonb->>'code') as ck \gset
select t.ok(:'ck'::jsonb->>'state' = 'attivo' and (:'ck'::jsonb->>'seconds_left')::int between 800 and 900 and not (:'ck'::jsonb ? 'user_id'), 'check_claim: attivo, secondi residui, nessuna identità');
select public.redeem_claim(:'vid', lower(:'c1'::jsonb->>'code')) as rd \gset
select t.ok((:'rd'::jsonb->>'ok')::boolean, 'convalida con un tap (anche in minuscolo)');
select t.ok(not (public.redeem_claim(:'vid', :'c1'::jsonb->>'code')->>'ok')::boolean and public.redeem_claim(:'vid', :'c1'::jsonb->>'code')->>'state' = 'usato', 'anti-doppio uso: secondo tentativo rifiutato (usato)');
select t.ok(public.check_claim(:'vid', :'c1'::jsonb->>'code')->>'state' = 'usato', 'check_claim dopo l''uso: usato');
:as_M
select t.expect_error($$select public.claim_offer('$$ || :'o1' || $$', 44.0351, 10.1400)$$, 'già riscattato questa offerta oggi|riscattato questa offerta oggi');
select public.claim_offer(:'o2', 44.0351, 10.1400) as c2 \gset
select t.ok((select credits from public.profiles where id = auth.uid()) = 30, 'secondo premio: 60 → 30');
-- scadenza: il buono non convalidabile, crediti restituiti
reset role;
update public.offer_claims set expires_at = now() - interval '1 minute' where code = :'c2'::jsonb->>'code' and venue_id = :'vid';
:as_O
select public.redeem_claim(:'vid', :'c2'::jsonb->>'code') as rd2 \gset
select t.ok(not (:'rd2'::jsonb->>'ok')::boolean and :'rd2'::jsonb->>'state' = 'scaduto', 'buono scaduto: non convalidabile');
:as_M
select t.ok((select credits from public.profiles where id = auth.uid()) = 60, 'buono scaduto: 30 crediti restituiti');
select t.ok(exists (select 1 from jsonb_array_elements(public.my_claims()) e where e->>'state' = 'scaduto' and (e->>'refunded')::boolean), 'my_claims: scaduto + rimborsato');
-- annullo da me
select public.claim_offer(:'o2', 44.0351, 10.1400) as c3 \gset
select t.ok((select credits from public.profiles where id = auth.uid()) = 30, 'nuovo buono dopo la scadenza: 60 → 30');
select public.cancel_claim((:'c3'::jsonb->>'claim_id')::uuid) as cc \gset
select t.ok((:'cc'::jsonb->>'total')::int = 60, 'annullo il buono: crediti indietro (60)');
select t.expect_error($$select public.cancel_claim('$$ || (:'c1'::jsonb->>'claim_id') || $$')$$, 'già usato');
:as_O
select t.ok(public.check_claim(:'vid', :'c3'::jsonb->>'code')->>'state' = 'scaduto', 'buono annullato: non valido per il locale');
select public.venue_redemptions(:'vid', 30) as h \gset
select t.ok(jsonb_array_length(:'h'::jsonb->'rows') = 3 and (:'h'::jsonb->>'used')::int = 1, 'storico del locale: 3 buoni, 1 usato');
select t.ok(not exists (select 1 from jsonb_array_elements(:'h'::jsonb->'rows') r, jsonb_object_keys(r) k where k ~* 'user|nick|avatar|id'), 'storico senza alcun campo identificativo');
:as_X
select t.expect_error($$select public.venue_redemptions('$$ || :'vid' || $$')$$, 'Non è il tuo locale');
select t.expect_error($$select public.check_claim('$$ || :'vid' || $$', 'AAAAA')$$, 'Non è il tuo locale');
select t.expect_error($$select public.expire_claims()$$, 'permission denied');
:as_anon
select t.expect_error($$select public.my_claims()$$, 'permission denied|Non autenticato');
reset role;
select t.ok((public.app_features()->>'v')::int = 6 and (public.app_features()->>'redeem')::boolean, 'app_features = 6 con redeem');
\echo '=== TUTTI I TEST 006 SUPERATI ==='
