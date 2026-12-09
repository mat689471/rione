-- =====================================================================
-- 003 — Locali aderenti, check-in verificato col QR, missioni sponsorizzate ed eventi dei locali.
-- Idempotente: si può rieseguire. Richiede schema.sql (fase 2) già applicato.
-- Privacy: il proprietario di un locale vede SOLO numeri aggregati (visite, giocatori unici), mai chi.
-- =====================================================================

create or replace function public.rome_today() returns date language sql stable as
$$ select (now() at time zone 'Europe/Rome')::date $$;

create or replace function public.make_token() returns text language sql volatile as
$$ select substr(encode(sha256((gen_random_uuid()::text || clock_timestamp()::text)::bytea), 'hex'), 1, 24) $$;

-- ---------- amministratori (si aggiungono a mano: insert into public.admins(user_id) values ('<uuid>')) ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid())
$$;

-- ---------- locali ----------
create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  cat text not null default 'bar' check (cat in ('ristorante','caffe','bar','negozio','palestra','parco','monumento')),
  address text check (address is null or char_length(address) <= 160),
  city text check (city is null or char_length(city) <= 80),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  osm_id text check (osm_id is null or char_length(osm_id) <= 60),
  contact_name text check (contact_name is null or char_length(contact_name) <= 80),
  contact_phone text check (contact_phone is null or char_length(contact_phone) <= 40),
  contact_email text check (contact_email is null or char_length(contact_email) <= 120),
  status text not null default 'in_attesa' check (status in ('in_attesa','approvato','rifiutato','sospeso')),
  qr_token text unique,
  token_rotated_at timestamptz,
  admin_note text check (admin_note is null or char_length(admin_note) <= 300),
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create index if not exists venues_geo_idx on public.venues(lat, lng) where status = 'approvato';
create index if not exists venues_owner_idx on public.venues(owner_id);

create or replace function public.venue_approved(v uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from venues where id = v and status = 'approvato')
$$;
create or replace function public.is_venue_owner(v uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from venues where id = v and owner_id = auth.uid())
$$;

-- missioni sponsorizzate dal locale ("vieni con 3 amici: dessert gratis")
create table if not exists public.venue_offers (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  reward text check (reward is null or char_length(reward) <= 120),
  needs_people integer not null default 1 check (needs_people between 1 and 10),
  credits integer not null default 50 check (credits between 0 and 200),
  valid_from timestamptz not null default now(),
  valid_to timestamptz not null default now() + interval '30 days',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (valid_to > valid_from)
);
create index if not exists venue_offers_venue_idx on public.venue_offers(venue_id);

-- eventi a orario creati dal locale ("stasera alle 21: quiz")
create table if not exists public.venue_events (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  details text check (details is null or char_length(details) <= 200),
  kind text not null default 'evento' check (kind in ('evento','quiz','sfida','musica','sport')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index if not exists venue_events_venue_idx on public.venue_events(venue_id, starts_at);

-- registro dei check-in (serve a statistiche, limiti giornalieri, "presenti nelle ultime 2 ore")
create table if not exists public.place_checkins (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  place_id text not null,
  venue_id uuid references public.venues(id) on delete set null,
  verified boolean not null default false,
  at timestamptz not null default now()
);
create index if not exists place_checkins_user_idx on public.place_checkins(user_id, at desc);
create index if not exists place_checkins_place_idx on public.place_checkins(place_id, at desc);
create index if not exists place_checkins_venue_idx on public.place_checkins(venue_id, at desc) where venue_id is not null;

-- una riga per giocatore per locale per giorno (giocatori unici)
create table if not exists public.venue_visits (
  venue_id uuid not null references public.venues(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  first_at timestamptz not null default now(),
  primary key (venue_id, user_id, day)
);

create table if not exists public.offer_claims (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.venue_offers(id) on delete cascade,
  venue_id uuid not null references public.venues(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  code text not null,
  credits integer not null default 0,
  created_at timestamptz not null default now(),
  redeemed_at timestamptz,
  unique (offer_id, user_id, day),
  unique (venue_id, day, code)
);

alter table public.place_presence add column if not exists verified boolean not null default false;
alter table public.place_presence add column if not exists venue_id uuid references public.venues(id) on delete set null;
alter table public.completions add column if not exists verified boolean not null default false;
alter table public.completions add column if not exists venue_id uuid references public.venues(id) on delete set null;
alter table public.completions drop constraint if exists completions_kind_check;
alter table public.completions add constraint completions_kind_check check (kind in ('luogo','gruppo','offerta','quiz'));

-- ---------- RLS ----------
alter table public.admins enable row level security;
alter table public.venues enable row level security;
alter table public.venue_offers enable row level security;
alter table public.venue_events enable row level security;
alter table public.place_checkins enable row level security;
alter table public.venue_visits enable row level security;
alter table public.offer_claims enable row level security;

drop policy if exists venues_owner on public.venues;
create policy venues_owner on public.venues for select to authenticated using (owner_id = auth.uid() or is_admin());

drop policy if exists vo_select on public.venue_offers;
create policy vo_select on public.venue_offers for select to anon, authenticated using (
  (active and now() between valid_from and valid_to and venue_approved(venue_id))
  or is_venue_owner(venue_id) or is_admin());
drop policy if exists vo_write on public.venue_offers;
create policy vo_write on public.venue_offers for insert to authenticated with check (is_venue_owner(venue_id));
drop policy if exists vo_update on public.venue_offers;
create policy vo_update on public.venue_offers for update to authenticated using (is_venue_owner(venue_id)) with check (is_venue_owner(venue_id));
drop policy if exists vo_delete on public.venue_offers;
create policy vo_delete on public.venue_offers for delete to authenticated using (is_venue_owner(venue_id));

drop policy if exists ve_select on public.venue_events;
create policy ve_select on public.venue_events for select to anon, authenticated using (
  (coalesce(ends_at, starts_at + interval '3 hours') > now() - interval '1 hour' and venue_approved(venue_id))
  or is_venue_owner(venue_id) or is_admin());
drop policy if exists ve_write on public.venue_events;
create policy ve_write on public.venue_events for insert to authenticated with check (is_venue_owner(venue_id));
drop policy if exists ve_update on public.venue_events;
create policy ve_update on public.venue_events for update to authenticated using (is_venue_owner(venue_id)) with check (is_venue_owner(venue_id));
drop policy if exists ve_delete on public.venue_events;
create policy ve_delete on public.venue_events for delete to authenticated using (is_venue_owner(venue_id));

-- i propri check-in, visite e buoni: solo il diretto interessato (il locale NO: usa le RPC aggregate)
drop policy if exists pc_own on public.place_checkins;
create policy pc_own on public.place_checkins for select to authenticated using (user_id = auth.uid());
drop policy if exists vv_own on public.venue_visits;
create policy vv_own on public.venue_visits for select to authenticated using (user_id = auth.uid());
drop policy if exists oc_own on public.offer_claims;
create policy oc_own on public.offer_claims for select to authenticated using (user_id = auth.uid());

revoke all on public.admins, public.venues, public.venue_offers, public.venue_events, public.place_checkins, public.venue_visits, public.offer_claims from anon, authenticated;
grant select on public.venues, public.place_checkins, public.venue_visits, public.offer_claims to authenticated;
grant select on public.venue_offers, public.venue_events to anon, authenticated;
grant insert (venue_id, title, reward, needs_people, credits, valid_from, valid_to, active),
      update (title, reward, needs_people, credits, valid_from, valid_to, active), delete on public.venue_offers to authenticated;
grant insert (venue_id, title, details, kind, starts_at, ends_at),
      update (title, details, kind, starts_at, ends_at), delete on public.venue_events to authenticated;

-- ---------- check-in: ora registra anche il log (e la presenza GPS non è "verificata") ----------
create or replace function public.checkin(p_place_id text, p_place_name text, p_cat text, p_place_lat double precision, p_place_lng double precision,
  p_lat double precision, p_lng double precision, p_manual boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d double precision; n_here int; n_group int; lim double precision := 60; same boolean;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not exists (select 1 from profiles where id = me) then raise exception 'Crea prima il profilo'; end if;
  d := distance_m(p_lat, p_lng, p_place_lat, p_place_lng);
  if p_manual then lim := 150; end if;
  if d > lim then raise exception 'Troppo lontano dal posto (% m)', round(d); end if;
  perform expire_presence();
  same := exists (select 1 from place_presence where user_id = me and place_id = p_place_id);
  insert into place_presence (user_id, place_id, place_name, cat, lat, lng, manual, checked_in_at, last_seen_at, verified, venue_id)
  values (me, p_place_id, left(p_place_name, 120),
          case when p_cat in ('ristorante','caffe','bar','negozio','palestra','parco','monumento') then p_cat else 'monumento' end,
          p_place_lat, p_place_lng, p_manual, now(), now(), false, null)
  on conflict (user_id) do update set
    checked_in_at = case when place_presence.place_id = excluded.place_id then place_presence.checked_in_at else now() end,
    verified = case when place_presence.place_id = excluded.place_id then place_presence.verified else false end,
    venue_id = case when place_presence.place_id = excluded.place_id then place_presence.venue_id else null end,
    lat = case when place_presence.place_id = excluded.place_id and place_presence.verified then place_presence.lat else excluded.lat end,
    lng = case when place_presence.place_id = excluded.place_id and place_presence.verified then place_presence.lng else excluded.lng end,
    place_id = excluded.place_id, place_name = excluded.place_name, cat = excluded.cat,
    manual = place_presence.manual or excluded.manual, last_seen_at = now();
  if not same or not exists (select 1 from place_checkins where user_id = me and place_id = p_place_id and at > now() - interval '10 minutes') then
    insert into place_checkins (user_id, place_id, verified) values (me, p_place_id, false);
  end if;
  if not is_ghost(me) then
    insert into locations (user_id, lat, lng, updated_at) values (me, p_lat, p_lng, now())
    on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();
  end if;
  select count(*) into n_here from place_presence p where p.place_id = p_place_id and p.last_seen_at > now() - presence_ttl() and (p.user_id = me or not is_ghost(p.user_id));
  select count(*) into n_group from place_presence p where p.place_id = p_place_id and p.user_id <> me and p.last_seen_at > now() - presence_ttl()
    and not is_ghost(p.user_id) and is_group_peer(p.user_id);
  return jsonb_build_object('place_id', p_place_id, 'here', n_here, 'group_here', n_group, 'distance', round(d),
    'verified', (select verified from place_presence where user_id = me));
end $$;

-- ---------- check-in VERIFICATO: QR del locale + GPS entro 150 m ----------
-- Crediti pieni (base × gruppo) una volta ogni 20 ore per locale, max 8 locali verificati diversi al giorno, tetto crediti 1500/24 h.
create or replace function public.qr_checkin(p_token text, p_lat double precision, p_lng double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v venues; d double precision; pid text; n_venues int; base int := 0; mg int := 1; peers int := 0; tot int := 0;
        today_cr int; cool boolean; n_here int; loc locations; dt double precision; capped boolean := false;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not exists (select 1 from profiles where id = me) then raise exception 'Crea prima il profilo'; end if;
  if p_token is null or char_length(p_token) > 64 then raise exception 'QR non valido'; end if;
  select * into v from venues where qr_token = btrim(p_token) and status = 'approvato';
  if v.id is null then raise exception 'QR non valido o scaduto'; end if;
  if p_lat is null or p_lng is null then raise exception 'Serve il GPS per il check-in'; end if;
  d := distance_m(p_lat, p_lng, v.lat, v.lng);
  if d > 150 then raise exception 'Sei a % m dal locale: il QR vale solo sul posto', round(d); end if;
  select * into loc from locations where user_id = me;
  if loc.user_id is not null and loc.updated_at > now() - interval '10 minutes' then
    dt := greatest(extract(epoch from now() - loc.updated_at), 1);
    if distance_m(p_lat, p_lng, loc.lat, loc.lng) > 100 + 60 * dt then raise exception 'Spostamento non plausibile'; end if;
  end if;
  pid := 'v:' || v.id;
  select count(distinct place_id) into n_venues from place_checkins
    where user_id = me and verified and at > now() - interval '24 hours' and place_id <> pid;
  if n_venues >= 8 then raise exception 'Limite giornaliero: massimo 8 locali verificati in 24 ore'; end if;
  perform expire_presence();
  insert into place_presence (user_id, place_id, place_name, cat, lat, lng, manual, checked_in_at, last_seen_at, verified, venue_id)
  values (me, pid, v.name, v.cat, v.lat, v.lng, d > 60, now(), now(), true, v.id)
  on conflict (user_id) do update set
    checked_in_at = case when place_presence.place_id = excluded.place_id then place_presence.checked_in_at else now() end,
    place_id = excluded.place_id, place_name = excluded.place_name, cat = excluded.cat, lat = excluded.lat, lng = excluded.lng,
    manual = excluded.manual, last_seen_at = now(), verified = true, venue_id = excluded.venue_id;
  if not exists (select 1 from place_checkins where user_id = me and place_id = pid and verified and at > now() - interval '10 minutes') then
    insert into place_checkins (user_id, place_id, venue_id, verified) values (me, pid, v.id, true);
  end if;
  insert into venue_visits (venue_id, user_id, day) values (v.id, me, rome_today()) on conflict do nothing;
  if not is_ghost(me) then
    insert into locations (user_id, lat, lng, updated_at) values (me, p_lat, p_lng, now())
    on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();
  end if;
  cool := exists (select 1 from completions where user_id = me and kind = 'luogo' and place_id = pid and created_at > now() - interval '20 hours');
  if not cool then
    select coalesce(sum(credits), 0) into today_cr from completions where user_id = me and created_at > now() - interval '24 hours';
    if today_cr >= 1500 then capped := true;
    else
      base := base_credits(v.cat);
      select count(*) into peers from place_presence p where p.place_id = pid and p.user_id <> me
        and p.last_seen_at > now() - presence_ttl() and not is_ghost(p.user_id) and is_group_peer(p.user_id);
      if peers >= 1 then mg := 2; end if;
      tot := base * mg;
      insert into completions (user_id, kind, place_id, base_credits, mult_sponsor, mult_group, credits, lat, lng, verified, venue_id)
      values (me, 'luogo', pid, base, 1, mg, tot, p_lat, p_lng, true, v.id);
      update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
    end if;
  end if;
  select count(*) into n_here from place_presence p where p.place_id = pid and p.last_seen_at > now() - presence_ttl() and (p.user_id = me or not is_ghost(p.user_id));
  return jsonb_build_object('place_id', pid, 'venue_id', v.id, 'name', v.name, 'cat', v.cat, 'lat', v.lat, 'lng', v.lng,
    'credits', tot, 'base', base, 'mult_group', mg, 'group_peers_here', peers, 'cooldown', cool, 'capped', capped, 'here', n_here, 'distance', round(d),
    'total', (select credits from profiles where id = me), 'xp', (select xp from profiles where id = me));
end $$;

-- ---------- crediti col solo GPS: METÀ (il GPS si falsifica; il QR è il "vero" check-in) ----------
create or replace function public.award_credits(p_place_id text, p_lat double precision, p_lng double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pr place_presence; loc locations; d double precision; base int; ms numeric := 1; mq numeric := 0.5; peers int; mg int := 1;
        tot int; today int; n_places int; dt double precision;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  select * into pr from place_presence where user_id = me and place_id = p_place_id and last_seen_at > now() - presence_ttl();
  if pr.user_id is null then raise exception 'Prima entra nel posto (check-in)'; end if;
  d := distance_m(p_lat, p_lng, pr.lat, pr.lng);
  if d > (case when pr.verified then 150 else 60 end) then raise exception 'Troppo lontano dal posto (% m)', round(d); end if;
  select * into loc from locations where user_id = me;
  if loc.user_id is not null and loc.updated_at > now() - interval '10 minutes' then
    dt := greatest(extract(epoch from now() - loc.updated_at), 1);
    if distance_m(p_lat, p_lng, loc.lat, loc.lng) > 100 + 60 * dt then raise exception 'Spostamento non plausibile'; end if;
  end if;
  if exists (select 1 from completions where user_id = me and kind = 'luogo' and place_id = p_place_id and created_at > now() - interval '20 hours') then
    raise exception 'Già fatta: riprova fra 20 ore';
  end if;
  select coalesce(sum(credits), 0), count(*) filter (where kind = 'luogo') into today, n_places
    from completions where user_id = me and created_at > now() - interval '24 hours';
  if today >= 1500 then raise exception 'Limite giornaliero di crediti raggiunto'; end if;
  if n_places >= 15 then raise exception 'Limite giornaliero: massimo 15 posti in 24 ore'; end if;
  base := base_credits(pr.cat);
  if pr.verified then
    mq := 1;
    select coalesce(max(multiplier), 1) into ms from sponsored_places where place_id = p_place_id and active and not demo and now() between starts_at and ends_at;
  end if;
  select count(*) into peers from place_presence p where p.place_id = p_place_id and p.user_id <> me
    and p.last_seen_at > now() - presence_ttl() and not is_ghost(p.user_id) and is_group_peer(p.user_id);
  if peers >= 1 then mg := 2; end if;
  tot := greatest(1, round(base * mq * ms * mg));
  insert into completions (user_id, kind, place_id, base_credits, mult_sponsor, mult_group, credits, lat, lng, verified, venue_id)
  values (me, 'luogo', p_place_id, base, ms, mg, tot, p_lat, p_lng, pr.verified, pr.venue_id);
  update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  return jsonb_build_object('credits', tot, 'base', base, 'mult_sponsor', ms, 'mult_group', mg, 'mult_qr', mq, 'verified', pr.verified, 'group_peers_here', peers,
    'total', (select credits from profiles where id = me), 'xp', (select xp from profiles where id = me));
end $$;

-- ---------- elenco pubblico dei locali aderenti in un riquadro (anche senza account) ----------
create or replace function public.venues_public(p_w double precision, p_s double precision, p_e double precision, p_n double precision)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'place_id', 'v:' || v.id, 'name', v.name, 'cat', v.cat, 'lat', v.lat, 'lng', v.lng, 'city', v.city, 'address', v.address,
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'reward', o.reward, 'needs_people', o.needs_people,
                 'credits', o.credits, 'valid_to', o.valid_to) order by o.created_at desc), '[]'::jsonb)
               from venue_offers o where o.venue_id = v.id and o.active and now() between o.valid_from and o.valid_to),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'details', e.details, 'kind', e.kind,
                 'starts_at', e.starts_at, 'ends_at', e.ends_at) order by e.starts_at), '[]'::jsonb)
               from venue_events e where e.venue_id = v.id and coalesce(e.ends_at, e.starts_at + interval '3 hours') > now()
                 and e.starts_at < now() + interval '7 days'))), '[]'::jsonb)
  from (select * from venues where status = 'approvato' and lat between p_s and p_n and lng between p_w and p_e limit 300) v
$$;

-- ---------- lato locale ----------
create or replace function public.register_venue(p_name text, p_cat text, p_address text, p_city text, p_lat double precision, p_lng double precision,
  p_contact_name text, p_phone text, p_email text, p_osm_id text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); vid uuid;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if (select count(*) from venues where owner_id = me) >= 3 then raise exception 'Massimo 3 locali per account'; end if;
  if p_lat is null or p_lng is null then raise exception 'Indica la posizione del locale sulla mappa'; end if;
  if coalesce(btrim(p_phone), '') = '' and coalesce(btrim(p_email), '') = '' then raise exception 'Serve un telefono o una email per contattarti'; end if;
  insert into venues (owner_id, name, cat, address, city, lat, lng, osm_id, contact_name, contact_phone, contact_email)
  values (me, btrim(p_name), case when p_cat in ('ristorante','caffe','bar','negozio','palestra','parco','monumento') then p_cat else 'bar' end,
          nullif(btrim(p_address), ''), nullif(btrim(p_city), ''), p_lat, p_lng, nullif(btrim(p_osm_id), ''),
          nullif(btrim(p_contact_name), ''), nullif(btrim(p_phone), ''), nullif(btrim(p_email), ''))
  returning id into vid;
  return vid;
end $$;

create or replace function public.rotate_venue_token(p_venue uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  if not exists (select 1 from venues where id = p_venue and status = 'approvato') then raise exception 'Il locale non è ancora approvato'; end if;
  t := make_token();
  update venues set qr_token = t, token_rotated_at = now() where id = p_venue;
  return t;
end $$;

-- statistiche aggregate per giorno: MAI identità
create or replace function public.venue_stats(p_venue uuid, p_days integer default 30)
returns table (day date, visits integer, players integer, new_players integer, claims integer, redeemed integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  return query
  with days as (select generate_series(rome_today() - (least(greatest(p_days, 1), 180) - 1), rome_today(), interval '1 day')::date as d),
  ck as (select (c.at at time zone 'Europe/Rome')::date as d, c.user_id from place_checkins c where c.venue_id = p_venue and c.verified
         and c.at > now() - make_interval(days => least(greatest(p_days, 1), 180) + 1)),
  firsts as (select vv.user_id, min(vv.day) as d from venue_visits vv where vv.venue_id = p_venue group by vv.user_id),
  cl as (select oc.day as d, count(*) as n, count(oc.redeemed_at) as r from offer_claims oc where oc.venue_id = p_venue group by oc.day)
  select days.d,
    (select count(*) from ck where ck.d = days.d)::int,
    (select count(distinct ck.user_id) from ck where ck.d = days.d)::int,
    (select count(*) from firsts where firsts.d = days.d)::int,
    coalesce((select cl.n from cl where cl.d = days.d), 0)::int,
    coalesce((select cl.r from cl where cl.d = days.d), 0)::int
  from days order by days.d;
end $$;

create or replace function public.venue_summary(p_venue uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  select jsonb_build_object(
    'players_30d', (select count(distinct user_id) from venue_visits where venue_id = p_venue and day > rome_today() - 30),
    'visits_30d', (select count(*) from place_checkins where venue_id = p_venue and verified and at > now() - interval '30 days'),
    'returning_30d', (select count(*) from (select user_id from venue_visits where venue_id = p_venue and day > rome_today() - 30 group by user_id having count(*) >= 2) x),
    'claims_30d', (select count(*) from offer_claims where venue_id = p_venue and day > rome_today() - 30),
    'redeemed_30d', (select count(redeemed_at) from offer_claims where venue_id = p_venue and day > rome_today() - 30),
    'here_now', (select count(*) from place_presence where venue_id = p_venue and verified and last_seen_at > now() - presence_ttl()),
    'players_all', (select count(distinct user_id) from venue_visits where venue_id = p_venue)) into r;
  return r;
end $$;

-- il cliente mostra il codice alla cassa; il locale lo convalida (vede solo l'offerta, non chi)
create or replace function public.claim_offer(p_offer uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); o venue_offers; v venues; pr place_presence; together int; c text; alphabet text := 'ACDEFHJKLMNPRTUVWXY3479'; i int; tot int; today int;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  select * into o from venue_offers where id = p_offer;
  if o.id is null or not o.active or now() not between o.valid_from and o.valid_to then raise exception 'Offerta non attiva'; end if;
  select * into v from venues where id = o.venue_id and status = 'approvato';
  if v.id is null then raise exception 'Locale non attivo'; end if;
  select * into pr from place_presence where user_id = me and venue_id = v.id and verified and last_seen_at > now() - presence_ttl();
  if pr.user_id is null then raise exception 'Prima fai il check-in col QR del locale'; end if;
  if p_lat is null or distance_m(p_lat, p_lng, v.lat, v.lng) > 150 then raise exception 'Devi essere nel locale'; end if;
  if exists (select 1 from offer_claims where offer_id = p_offer and user_id = me and day = rome_today()) then
    return (select jsonb_build_object('code', code, 'title', o.title, 'reward', o.reward, 'credits', 0, 'again', true) from offer_claims where offer_id = p_offer and user_id = me and day = rome_today());
  end if;
  if o.needs_people > 1 then
    select count(*) into together from place_presence p where p.venue_id = v.id and p.verified and p.last_seen_at > now() - presence_ttl()
      and (p.user_id = me or is_group_peer(p.user_id));
    if together < o.needs_people then raise exception 'Servono % persone del tuo gruppo con check-in col QR (ora %)', o.needs_people, together; end if;
  end if;
  loop
    c := '';
    for i in 1..5 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from offer_claims where venue_id = v.id and day = rome_today() and code = c);
  end loop;
  select coalesce(sum(credits), 0) into today from completions where user_id = me and created_at > now() - interval '24 hours';
  tot := case when today >= 1500 then 0 else o.credits end;
  insert into offer_claims (offer_id, venue_id, user_id, day, code, credits) values (o.id, v.id, me, rome_today(), c, tot);
  if tot > 0 then
    insert into completions (user_id, kind, place_id, base_credits, credits, lat, lng, verified, venue_id) values (me, 'offerta', 'v:' || v.id, tot, tot, p_lat, p_lng, true, v.id);
    update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  end if;
  return jsonb_build_object('code', c, 'title', o.title, 'reward', o.reward, 'credits', tot, 'again', false, 'total', (select credits from profiles where id = me));
end $$;

create or replace function public.redeem_claim(p_venue uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl offer_claims; o venue_offers;
begin
  if not (is_venue_owner(p_venue) or is_admin()) then raise exception 'Non è il tuo locale'; end if;
  select * into cl from offer_claims where venue_id = p_venue and code = upper(btrim(p_code)) and day >= rome_today() - 1 order by created_at desc limit 1;
  if cl.id is null then raise exception 'Codice non trovato (valido oggi e ieri)'; end if;
  select * into o from venue_offers where id = cl.offer_id;
  if cl.redeemed_at is not null then
    return jsonb_build_object('ok', false, 'msg', 'Codice già usato', 'title', o.title, 'reward', o.reward, 'redeemed_at', cl.redeemed_at);
  end if;
  update offer_claims set redeemed_at = now() where id = cl.id;
  return jsonb_build_object('ok', true, 'msg', 'Codice valido: premio da consegnare', 'title', o.title, 'reward', o.reward, 'created_at', cl.created_at);
end $$;

-- ---------- admin ----------
create or replace function public.admin_venues(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Solo admin'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(v) order by v.created_at desc), '[]'::jsonb) from venues v where p_status is null or v.status = p_status);
end $$;

create or replace function public.admin_set_venue_status(p_venue uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r venues;
begin
  if not is_admin() then raise exception 'Solo admin'; end if;
  if p_status not in ('in_attesa','approvato','rifiutato','sospeso') then raise exception 'Stato non valido'; end if;
  update venues set status = p_status, admin_note = coalesce(nullif(btrim(p_note), ''), admin_note),
    approved_at = case when p_status = 'approvato' then coalesce(approved_at, now()) else approved_at end,
    qr_token = case when p_status = 'approvato' and qr_token is null then make_token() else qr_token end,
    token_rotated_at = case when p_status = 'approvato' and qr_token is null then now() else token_rotated_at end
  where id = p_venue returning * into r;
  if r.id is null then raise exception 'Locale non trovato'; end if;
  return to_jsonb(r);
end $$;

-- ---------- permessi di esecuzione ----------
do $$
declare f text;
begin
  foreach f in array array['rome_today()', 'make_token()', 'is_admin()', 'is_venue_owner(uuid)',
    'checkin(text,text,text,double precision,double precision,double precision,double precision,boolean)',
    'qr_checkin(text,double precision,double precision)', 'award_credits(text,double precision,double precision)',
    'register_venue(text,text,text,text,double precision,double precision,text,text,text,text)', 'rotate_venue_token(uuid)',
    'venue_stats(uuid,integer)', 'venue_summary(uuid)', 'claim_offer(uuid,double precision,double precision)', 'redeem_claim(uuid,text)',
    'admin_venues(text)', 'admin_set_venue_status(uuid,text,text)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'grant execute on function public.venue_approved(uuid), public.is_admin(), public.is_venue_owner(uuid) to anon, authenticated';
  execute 'revoke all on function public.venues_public(double precision,double precision,double precision,double precision) from public';
  execute 'grant execute on function public.venues_public(double precision,double precision,double precision,double precision) to anon, authenticated';
end $$;
