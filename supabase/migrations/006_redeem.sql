-- 006 — Riscatto premi: le offerte dei locali costano crediti; il giocatore ottiene un codice monouso valido 15 minuti,
-- il gestore lo convalida con un tap (o scansionandolo). Rimborso automatico se scade. Storico per il locale SENZA identità.
-- Idempotente. I premi sono SOLO offerte dei locali: l'app non mette in palio premi propri.

alter table public.venue_offers add column if not exists cost integer not null default 0;
alter table public.venue_offers drop constraint if exists venue_offers_cost_check;
alter table public.venue_offers add constraint venue_offers_cost_check check (cost between 0 and 5000);

alter table public.offer_claims add column if not exists expires_at timestamptz;
alter table public.offer_claims add column if not exists cost integer not null default 0;
alter table public.offer_claims add column if not exists refunded_at timestamptz;
alter table public.offer_claims add column if not exists redeemed_by uuid;
update public.offer_claims set expires_at = created_at + interval '15 minutes' where expires_at is null;
alter table public.offer_claims alter column expires_at set not null;
alter table public.offer_claims alter column expires_at set default now() + interval '15 minutes';
alter table public.offer_claims drop constraint if exists offer_claims_offer_id_user_id_day_key;
create unique index if not exists offer_claims_one_active on public.offer_claims(offer_id, user_id) where redeemed_at is null and refunded_at is null;
create index if not exists offer_claims_venue_idx on public.offer_claims(venue_id, created_at desc);

-- il locale può scrivere anche il costo
grant insert (venue_id, title, reward, needs_people, credits, cost, valid_from, valid_to, active),
      update (title, reward, needs_people, credits, cost, valid_from, valid_to, active) on public.venue_offers to authenticated;

-- stato leggibile di un buono
create or replace function public.claim_state(c public.offer_claims) returns text language sql stable as $$
  select case when c.redeemed_at is not null then 'usato'
              when c.refunded_at is not null then 'scaduto'
              when c.expires_at <= now() then 'scaduto'
              else 'attivo' end
$$;

-- buoni scaduti: marcati e crediti restituiti (si richiama da sola quando serve; nessun cron)
create or replace function public.expire_claims(p_user uuid default null, p_venue uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  with r as (
    update offer_claims set refunded_at = now()
     where redeemed_at is null and refunded_at is null and expires_at <= now()
       and (p_user is null or user_id = p_user) and (p_venue is null or venue_id = p_venue)
    returning user_id, cost)
  update profiles p set credits = p.credits + s.c, updated_at = now()
    from (select user_id, sum(cost) as c from r where cost > 0 group by user_id) s where p.id = s.user_id;
end $$;

-- riscatto: costa X crediti (X = 0: solo codice). Serve il check-in col QR e la posizione nel locale
create or replace function public.claim_offer(p_offer uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); o venue_offers; v venues; pr place_presence; together int; c text; alphabet text := 'ACDEFHJKLMNPRTUVWXY3479'; i int; tot int := 0; today int;
        ex offer_claims; n int; cr int;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  perform expire_claims(me, null);
  select * into o from venue_offers where id = p_offer;
  if o.id is null or not o.active or now() not between o.valid_from and o.valid_to then raise exception 'Offerta non attiva'; end if;
  select * into v from venues where id = o.venue_id and status = 'approvato';
  if v.id is null then raise exception 'Locale non attivo'; end if;
  select * into pr from place_presence where user_id = me and venue_id = v.id and verified and last_seen_at > now() - presence_ttl();
  if pr.user_id is null then raise exception 'Prima fai il check-in col QR del locale'; end if;
  if p_lat is null or distance_m(p_lat, p_lng, v.lat, v.lng) > 150 then raise exception 'Devi essere nel locale'; end if;
  -- buono già attivo: lo restituisco
  select * into ex from offer_claims where offer_id = p_offer and user_id = me and redeemed_at is null and refunded_at is null and expires_at > now();
  if ex.id is not null then
    return jsonb_build_object('code', ex.code, 'title', o.title, 'reward', o.reward, 'cost', ex.cost, 'credits', 0, 'again', true,
      'expires_at', ex.expires_at, 'claim_id', ex.id, 'venue_name', v.name, 'total', (select credits from profiles where id = me));
  end if;
  if exists (select 1 from offer_claims where offer_id = p_offer and user_id = me and day = rome_today() and redeemed_at is not null) then
    raise exception 'Hai già riscattato questa offerta oggi';
  end if;
  select count(*) into n from offer_claims where user_id = me and created_at > now() - interval '1 hour';
  if n >= 12 then raise exception 'Troppi riscatti in poco tempo: riprova più tardi'; end if;
  if o.needs_people > 1 then
    select count(*) into together from place_presence p where p.venue_id = v.id and p.verified and p.last_seen_at > now() - presence_ttl()
      and (p.user_id = me or is_group_peer(p.user_id));
    if together < o.needs_people then raise exception 'Servono % persone del tuo gruppo con check-in col QR (ora %)', o.needs_people, together; end if;
  end if;
  if o.cost > 0 then
    update profiles set credits = credits - o.cost, updated_at = now() where id = me and credits >= o.cost returning credits into cr;
    if cr is null then raise exception 'Crediti insufficienti: servono % crediti', o.cost; end if;
  end if;
  loop
    c := '';
    for i in 1..5 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from offer_claims where venue_id = v.id and day = rome_today() and code = c);
  end loop;
  -- vecchie offerte "a bonus" (costo 0): resta il bonus crediti di prima
  if o.cost = 0 and o.credits > 0 then
    select coalesce(sum(credits), 0) into today from completions where user_id = me and created_at > now() - interval '24 hours';
    tot := case when today >= 1500 then 0 else o.credits end;
  end if;
  insert into offer_claims (offer_id, venue_id, user_id, day, code, credits, cost, expires_at)
  values (o.id, v.id, me, rome_today(), c, tot, o.cost, now() + interval '15 minutes') returning * into ex;
  if tot > 0 then
    insert into completions (user_id, kind, place_id, base_credits, credits, lat, lng, verified, venue_id) values (me, 'offerta', 'v:' || v.id, tot, tot, p_lat, p_lng, true, v.id);
    update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  end if;
  return jsonb_build_object('code', c, 'title', o.title, 'reward', o.reward, 'cost', o.cost, 'credits', tot, 'again', false,
    'expires_at', ex.expires_at, 'claim_id', ex.id, 'venue_name', v.name, 'total', (select credits from profiles where id = me));
end $$;

-- i miei buoni (ultime 24 h): codice, stato, scadenza
create or replace function public.my_claims() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Non autenticato'; end if;
  perform expire_claims(me, null);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'state', claim_state(c), 'cost', c.cost, 'created_at', c.created_at,
      'expires_at', c.expires_at, 'redeemed_at', c.redeemed_at, 'refunded', c.refunded_at is not null and c.cost > 0, 'title', o.title, 'reward', o.reward,
      'venue_id', c.venue_id, 'venue_name', v.name) order by c.created_at desc), '[]'::jsonb)
    from offer_claims c join venue_offers o on o.id = c.offer_id join venues v on v.id = c.venue_id
    where c.user_id = me and c.created_at > now() - interval '24 hours');
end $$;

-- annullo un buono attivo: crediti indietro
create or replace function public.cancel_claim(p_claim uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c offer_claims;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  select * into c from offer_claims where id = p_claim and user_id = me for update;
  if c.id is null then raise exception 'Buono non trovato'; end if;
  if c.redeemed_at is not null then raise exception 'Buono già usato'; end if;
  if c.refunded_at is null then
    update offer_claims set refunded_at = now(), expires_at = least(expires_at, now()) where id = c.id;
    if c.cost > 0 then update profiles set credits = credits + c.cost, updated_at = now() where id = me; end if;
  end if;
  return jsonb_build_object('ok', true, 'total', (select credits from profiles where id = me));
end $$;

-- il gestore guarda un codice PRIMA di convalidarlo (nessuna identità)
create or replace function public.check_claim(p_venue uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl offer_claims; o venue_offers;
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  perform expire_claims(null, p_venue);
  select * into cl from offer_claims where venue_id = p_venue and code = upper(btrim(p_code)) and created_at > now() - interval '2 days' order by created_at desc limit 1;
  if cl.id is null then return jsonb_build_object('state', 'sconosciuto', 'msg', 'Codice non trovato'); end if;
  select * into o from venue_offers where id = cl.offer_id;
  return jsonb_build_object('state', claim_state(cl), 'title', o.title, 'reward', o.reward, 'cost', cl.cost, 'created_at', cl.created_at,
    'expires_at', cl.expires_at, 'redeemed_at', cl.redeemed_at, 'seconds_left', greatest(0, floor(extract(epoch from cl.expires_at - now()))::int));
end $$;

-- convalida (monouso, atomica)
create or replace function public.redeem_claim(p_venue uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl offer_claims; o venue_offers; n int;
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  perform expire_claims(null, p_venue);
  select * into cl from offer_claims where venue_id = p_venue and code = upper(btrim(p_code)) and created_at > now() - interval '2 days' order by created_at desc limit 1;
  if cl.id is null then raise exception 'Codice non trovato'; end if;
  select * into o from venue_offers where id = cl.offer_id;
  update offer_claims set redeemed_at = now(), redeemed_by = auth.uid()
   where id = cl.id and redeemed_at is null and refunded_at is null and expires_at > now();
  get diagnostics n = row_count;
  if n = 0 then
    select * into cl from offer_claims where id = cl.id;
    return jsonb_build_object('ok', false, 'state', claim_state(cl), 'msg', case claim_state(cl) when 'usato' then 'Codice già usato' else 'Codice scaduto' end,
      'title', o.title, 'reward', o.reward, 'redeemed_at', cl.redeemed_at);
  end if;
  return jsonb_build_object('ok', true, 'state', 'usato', 'msg', 'Codice valido: premio da consegnare', 'title', o.title, 'reward', o.reward, 'created_at', cl.created_at);
end $$;

-- storico dei riscatti del locale: solo codice, offerta, orari, stato. Mai chi li ha fatti
create or replace function public.venue_redemptions(p_venue uuid, p_days integer default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  perform expire_claims(null, p_venue);
  return jsonb_build_object(
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'title', o.title, 'cost', c.cost, 'state', claim_state(c), 'created_at', c.created_at,
        'expires_at', c.expires_at, 'redeemed_at', c.redeemed_at) order by c.created_at desc), '[]'::jsonb)
      from (select * from offer_claims where venue_id = p_venue and created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90))) order by created_at desc limit 300) c
      join venue_offers o on o.id = c.offer_id),
    'used', (select count(*) from offer_claims where venue_id = p_venue and redeemed_at is not null and created_at > now() - interval '30 days'),
    'pending', (select count(*) from offer_claims where venue_id = p_venue and redeemed_at is null and refunded_at is null and expires_at > now()));
end $$;

-- elenco pubblico: le offerte ora mostrano anche il costo in crediti
create or replace function public.venues_public(p_w double precision, p_s double precision, p_e double precision, p_n double precision)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'place_id', 'v:' || v.id, 'name', v.name, 'cat', v.cat, 'lat', v.lat, 'lng', v.lng, 'city', v.city, 'address', v.address,
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'reward', o.reward, 'needs_people', o.needs_people,
                 'credits', o.credits, 'cost', o.cost, 'valid_to', o.valid_to) order by o.created_at desc), '[]'::jsonb)
               from venue_offers o where o.venue_id = v.id and o.active and now() between o.valid_from and o.valid_to),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'details', e.details, 'kind', e.kind,
                 'starts_at', e.starts_at, 'ends_at', e.ends_at) order by e.starts_at), '[]'::jsonb)
               from venue_events e where e.venue_id = v.id and coalesce(e.ends_at, e.starts_at + interval '3 hours') > now()
                 and e.starts_at < now() + interval '7 days'))), '[]'::jsonb)
  from (select * from venues where status = 'approvato' and lat between p_s and p_n and lng between p_w and p_e limit 300) v
$$;

create or replace function public.app_features() returns jsonb language sql immutable as
$$ select jsonb_build_object('v', 6, 'venues', true, 'qr', true, 'safety', true, 'open', true, 'quiz', true, 'king', true, 'redeem', true) $$;

do $$
declare f text;
begin
  foreach f in array array['expire_claims(uuid,uuid)', 'my_claims()', 'cancel_claim(uuid)', 'check_claim(uuid,text)', 'venue_redemptions(uuid,integer)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.expire_claims(uuid, uuid) from authenticated;   -- interna
  execute 'grant execute on function public.app_features() to anon, authenticated';
  execute 'grant execute on function public.claim_state(public.offer_claims) to authenticated';
end $$;
