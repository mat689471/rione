-- =====================================================================
-- RIONE (ex Missioni) — schema multigiocatore (fase 2) per Supabase
-- Da incollare tutto nel SQL Editor di Supabase. Si può rieseguire senza danni.
-- Regole di privacy:
--  * posizioni live (locations): le vede solo chi è nello stesso gruppo, e mai chi è in modalità Fantasma
--  * presenza nei posti (place_presence): i membri del gruppo la vedono; gli estranei
--    solo se sono anch'essi "dentro" lo stesso posto adesso, e solo nickname + avatar (funzione who_is_here)
--  * crediti: si assegnano solo lato server (award_credits / complete_group_mission)
-- =====================================================================

-- ---------- utilità ----------
create or replace function public.distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable parallel safe as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- ---------- tabelle ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(btrim(nickname)) between 2 and 24),
  avatar text not null default '🙂' check (char_length(avatar) between 1 and 32),
  credits integer not null default 0,
  xp integer not null default 0,
  ghost boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  invite_code text not null unique check (invite_code ~ '^[A-Z0-9]{6}$'),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_admin boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on public.group_members(user_id);

-- Ruolo di un membro VISTO DA CHI LO ASSEGNA (owner): Mattia vede Giulia come "moglie",
-- Giulia vede Mattia come "marito", il figlio vede Mattia come "padre".
create table if not exists public.member_roles (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('amico','amica','fidanzata','fidanzato','moglie','marito','padre','madre','fratello','sorella','figlio','figlia','altro')),
  custom_label text check (custom_label is null or char_length(custom_label) <= 24),
  updated_at timestamptz not null default now(),
  primary key (owner_id, member_id),
  check (owner_id <> member_id)
);

-- Ultima posizione live (una riga per utente). Si scrive solo con update_location().
create table if not exists public.locations (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy real,
  heading real,
  updated_at timestamptz not null default now()
);

-- "Dentro" un posto (una riga per utente). lat/lng sono quelle del POSTO, non dell'utente.
create table if not exists public.place_presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  place_id text not null check (char_length(place_id) between 1 and 120),
  place_name text check (char_length(place_name) <= 120),
  cat text not null default 'monumento' check (cat in ('ristorante','caffe','bar','negozio','palestra','parco','monumento')),
  lat double precision not null,
  lng double precision not null,
  manual boolean not null default false,
  checked_in_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists place_presence_place_idx on public.place_presence(place_id, last_seen_at);

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 80),
  details text check (details is null or char_length(details) <= 200),
  place_id text, place_name text,
  lat double precision, lng double precision,
  reward_credits integer not null default 30 check (reward_credits between 5 and 100),
  needs_together integer not null default 1 check (needs_together between 1 and 10),
  status text not null default 'attiva' check (status in ('attiva','chiusa')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  check ((lat is null) = (lng is null))
);
create index if not exists missions_group_idx on public.missions(group_id, status);

create table if not exists public.completions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('luogo','gruppo')),
  place_id text,
  mission_id uuid references public.missions(id) on delete set null,
  base_credits integer not null,
  mult_sponsor numeric(4,2) not null default 1,
  mult_group integer not null default 1,
  credits integer not null,
  lat double precision, lng double precision,
  created_at timestamptz not null default now()
);
create index if not exists completions_user_place_idx on public.completions(user_id, place_id, created_at desc);
create index if not exists completions_user_time_idx on public.completions(user_id, created_at desc);

create table if not exists public.sponsored_places (
  id uuid primary key default gen_random_uuid(),
  place_id text not null unique,
  name text not null,
  cat text not null default 'caffe',
  lat double precision not null,
  lng double precision not null,
  multiplier numeric(4,2) not null default 2 check (multiplier between 1 and 5),
  offer text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null default now() + interval '30 days',
  active boolean not null default false,
  demo boolean not null default false,
  budget_eur numeric(10,2)
);
insert into public.sponsored_places (place_id, name, cat, lat, lng, multiplier, offer, starts_at, ends_at, active, demo)
values ('demo-sponsor-1', 'Caffè Neon (DEMO)', 'caffe', 44.03535, 10.14045, 3,
        'Esempio finto di missione sponsorizzata: il locale paga per comparire in oro e i crediti valgono il triplo. Non è un locale reale.',
        '2026-12-01', '2027-12-31', true, true)
on conflict (place_id) do nothing;

-- ---------- funzioni di supporto per le policy (security definer: niente ricorsione RLS) ----------
create or replace function public.is_member(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = g and user_id = auth.uid())
$$;

create or replace function public.is_group_peer(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select other = auth.uid() or exists (
    select 1 from group_members a join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = other)
$$;

create or replace function public.is_ghost(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select ghost from profiles where id = u), false)
$$;

create or replace function public.presence_ttl() returns interval language sql immutable as $$ select interval '30 minutes' $$;

create or replace function public.my_active_place() returns text
language sql stable security definer set search_path = public as $$
  select place_id from place_presence where user_id = auth.uid() and last_seen_at > now() - presence_ttl()
$$;

create or replace function public.expire_presence() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from place_presence where last_seen_at < now() - presence_ttl();
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.member_roles enable row level security;
alter table public.locations enable row level security;
alter table public.place_presence enable row level security;
alter table public.missions enable row level security;
alter table public.completions enable row level security;
alter table public.sponsored_places enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (is_group_peer(id));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated using (is_member(id));

drop policy if exists gm_select on public.group_members;
create policy gm_select on public.group_members for select to authenticated using (is_member(group_id));
drop policy if exists gm_leave on public.group_members;
create policy gm_leave on public.group_members for delete to authenticated using (user_id = auth.uid());

drop policy if exists mr_all on public.member_roles;
create policy mr_all on public.member_roles for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid() and is_group_peer(member_id));

drop policy if exists loc_select on public.locations;
create policy loc_select on public.locations for select to authenticated
  using (user_id = auth.uid() or (is_group_peer(user_id) and not is_ghost(user_id)));

-- Righe complete: solo le mie e quelle del mio gruppo. Gli estranei NON leggono mai la tabella:
-- vedono chi c'è solo con who_is_here() (nickname + avatar), e solo se sono dentro lo stesso posto.
drop policy if exists pp_select on public.place_presence;
create policy pp_select on public.place_presence for select to authenticated using (
  user_id = auth.uid()
  or (is_group_peer(user_id) and not is_ghost(user_id) and last_seen_at > now() - presence_ttl()));

drop policy if exists missions_select on public.missions;
create policy missions_select on public.missions for select to authenticated using (is_member(group_id));
drop policy if exists missions_insert on public.missions;
create policy missions_insert on public.missions for insert to authenticated
  with check (created_by = auth.uid() and is_member(group_id) and status = 'attiva');
drop policy if exists missions_update on public.missions;
create policy missions_update on public.missions for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid() and is_member(group_id));
drop policy if exists missions_delete on public.missions;
create policy missions_delete on public.missions for delete to authenticated using (created_by = auth.uid());

drop policy if exists compl_select on public.completions;
create policy compl_select on public.completions for select to authenticated using (is_group_peer(user_id));

drop policy if exists sp_select on public.sponsored_places;
create policy sp_select on public.sponsored_places for select to anon, authenticated
  using (active and now() between starts_at and ends_at);

-- ---------- privilegi (colonne) ----------
revoke all on public.profiles, public.groups, public.group_members, public.member_roles, public.locations,
  public.place_presence, public.missions, public.completions, public.sponsored_places from anon, authenticated;
grant select on public.profiles, public.groups, public.group_members, public.member_roles, public.locations,
  public.place_presence, public.missions, public.completions to authenticated;
grant update (nickname, avatar, updated_at) on public.profiles to authenticated;   -- crediti/xp/ghost NO
grant delete on public.group_members to authenticated;
grant insert, update, delete on public.member_roles to authenticated;
grant insert (group_id, created_by, title, details, place_id, place_name, lat, lng, reward_credits, needs_together, expires_at),
      update (status, title, details), delete on public.missions to authenticated;
grant select on public.sponsored_places to anon, authenticated;

-- ---------- RPC ----------
create or replace function public.save_profile(p_nickname text, p_avatar text) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare r profiles;
begin
  if auth.uid() is null then raise exception 'Non autenticato'; end if;
  insert into profiles (id, nickname, avatar) values (auth.uid(), btrim(p_nickname), coalesce(nullif(btrim(p_avatar), ''), '🙂'))
  on conflict (id) do update set nickname = excluded.nickname, avatar = excluded.avatar, updated_at = now()
  returning * into r;
  return r;
end $$;

create or replace function public.set_ghost(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set ghost = p_on, updated_at = now() where id = auth.uid();
  if p_on then delete from locations where user_id = auth.uid(); end if;
end $$;

create or replace function public.update_location(p_lat double precision, p_lng double precision, p_accuracy real default null, p_heading real default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pr place_presence; d double precision; kept boolean := null; prev locations; lim double precision;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Coordinate non valide'; end if;
  select * into prev from locations where user_id = me;
  if not is_ghost(me) then
    if prev.user_id is null or prev.updated_at < now() - interval '4 seconds' then   -- anti-spam
      insert into locations (user_id, lat, lng, accuracy, heading, updated_at) values (me, p_lat, p_lng, p_accuracy, p_heading, now())
      on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, heading = excluded.heading, updated_at = now();
    end if;
  else
    delete from locations where user_id = me;
  end if;
  -- presenza: se mi allontano esco dal posto, altrimenti la rinnovo
  select * into pr from place_presence where user_id = me;
  if pr.user_id is not null then
    d := distance_m(p_lat, p_lng, pr.lat, pr.lng);
    lim := 120; if pr.manual then lim := 250; end if;   -- uscita con isteresi
    if d > lim or pr.last_seen_at < now() - presence_ttl() then
      delete from place_presence where user_id = me; kept := false;
    else
      update place_presence set last_seen_at = now() where user_id = me; kept := true;
    end if;
  end if;
  return jsonb_build_object('presence', kept);
end $$;

create or replace function public.create_group(p_name text)
returns table (id uuid, invite_code text)
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c text; g uuid; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i int;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not exists (select 1 from profiles where profiles.id = me) then raise exception 'Crea prima il profilo'; end if;
  if (select count(*) from group_members where user_id = me) >= 10 then raise exception 'Massimo 10 gruppi'; end if;
  loop
    c := '';
    for i in 1..6 loop c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from groups where groups.invite_code = c);
  end loop;
  insert into groups (name, invite_code, created_by) values (btrim(p_name), c, me) returning groups.id into g;
  insert into group_members (group_id, user_id, is_admin) values (g, me, true);
  return query select g, c;
end $$;

create or replace function public.join_group_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g uuid;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not exists (select 1 from profiles where id = me) then raise exception 'Crea prima il profilo'; end if;
  select id into g from groups where invite_code = upper(btrim(p_code));
  if g is null then raise exception 'Codice non valido'; end if;
  if exists (select 1 from group_members where group_id = g and user_id = me) then return g; end if;
  if (select count(*) from group_members where group_id = g) >= 30 then raise exception 'Gruppo pieno (max 30)'; end if;
  if (select count(*) from group_members where user_id = me) >= 10 then raise exception 'Massimo 10 gruppi'; end if;
  insert into group_members (group_id, user_id) values (g, me);
  return g;
end $$;

create or replace function public.leave_group(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from group_members where group_id = p_group and user_id = auth.uid();
  delete from groups where id = p_group and not exists (select 1 from group_members where group_id = p_group);
end $$;

create or replace function public.set_member_role(p_member uuid, p_role text, p_custom text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_member = auth.uid() or not is_group_peer(p_member) then raise exception 'Non è nel tuo gruppo'; end if;
  insert into member_roles (owner_id, member_id, role, custom_label) values (auth.uid(), p_member, p_role, case when p_role = 'altro' then nullif(btrim(p_custom), '') end)
  on conflict (owner_id, member_id) do update set role = excluded.role, custom_label = excluded.custom_label, updated_at = now();
end $$;

create or replace function public.checkin(p_place_id text, p_place_name text, p_cat text, p_place_lat double precision, p_place_lng double precision,
  p_lat double precision, p_lng double precision, p_manual boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d double precision; n_here int; n_group int; lim double precision := 60;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not exists (select 1 from profiles where id = me) then raise exception 'Crea prima il profilo'; end if;
  d := distance_m(p_lat, p_lng, p_place_lat, p_place_lng);
  if p_manual then lim := 150; end if;   -- check-in manuale: GPS impreciso al chiuso
  if d > lim then raise exception 'Troppo lontano dal posto (% m)', round(d); end if;
  perform expire_presence();
  insert into place_presence (user_id, place_id, place_name, cat, lat, lng, manual, checked_in_at, last_seen_at)
  values (me, p_place_id, left(p_place_name, 120),
          case when p_cat in ('ristorante','caffe','bar','negozio','palestra','parco','monumento') then p_cat else 'monumento' end,
          p_place_lat, p_place_lng, p_manual, now(), now())
  on conflict (user_id) do update set
    checked_in_at = case when place_presence.place_id = excluded.place_id then place_presence.checked_in_at else now() end,
    place_id = excluded.place_id, place_name = excluded.place_name, cat = excluded.cat, lat = excluded.lat, lng = excluded.lng,
    manual = excluded.manual, last_seen_at = now();
  if not is_ghost(me) then
    insert into locations (user_id, lat, lng, updated_at) values (me, p_lat, p_lng, now())
    on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();
  end if;
  select count(*) into n_here from place_presence p where p.place_id = p_place_id and p.last_seen_at > now() - presence_ttl() and (p.user_id = me or not is_ghost(p.user_id));
  select count(*) into n_group from place_presence p where p.place_id = p_place_id and p.user_id <> me and p.last_seen_at > now() - presence_ttl()
    and not is_ghost(p.user_id) and is_group_peer(p.user_id);
  return jsonb_build_object('place_id', p_place_id, 'here', n_here, 'group_here', n_group, 'distance', round(d));
end $$;

create or replace function public.checkout() returns void
language sql security definer set search_path = public as $$ delete from place_presence where user_id = auth.uid() $$;

-- Chi c'è nel MIO posto attuale. Gli estranei: solo nickname e avatar (niente user_id, niente coordinate).
create or replace function public.who_is_here()
returns table (user_id uuid, nickname text, avatar text, is_me boolean, is_group boolean, role text, custom_label text, since timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); pl text := my_active_place();
begin
  if me is null or pl is null then return; end if;
  return query
    select case when p.user_id = me or is_group_peer(p.user_id) then p.user_id end,
           pr.nickname, pr.avatar, p.user_id = me, (p.user_id <> me and is_group_peer(p.user_id)),
           case when is_group_peer(p.user_id) then mr.role end,
           case when is_group_peer(p.user_id) then mr.custom_label end,
           p.checked_in_at
    from place_presence p
    join profiles pr on pr.id = p.user_id
    left join member_roles mr on mr.owner_id = me and mr.member_id = p.user_id
    where p.place_id = pl and p.last_seen_at > now() - presence_ttl() and (p.user_id = me or not pr.ghost)
    order by (p.user_id = me) desc, is_group_peer(p.user_id) desc, p.checked_in_at;
end $$;

create or replace function public.base_credits(p_cat text) returns integer language sql immutable as $$
  select case p_cat when 'ristorante' then 50 when 'caffe' then 30 when 'bar' then 40 when 'negozio' then 20
                    when 'palestra' then 60 when 'parco' then 30 else 50 end
$$;

-- Crediti per una "missione nel posto". Controlli lato server: presenza attiva, distanza ≤ 60 m,
-- spostamento plausibile, una volta ogni 20 ore per posto, tetto giornaliero. Bonus ×2 se c'è almeno un membro del gruppo.
create or replace function public.award_credits(p_place_id text, p_lat double precision, p_lng double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pr place_presence; loc locations; d double precision; base int; ms numeric := 1; peers int; mg int := 1; tot int; today int; dt double precision;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  select * into pr from place_presence where user_id = me and place_id = p_place_id and last_seen_at > now() - presence_ttl();
  if pr.user_id is null then raise exception 'Prima entra nel posto (check-in)'; end if;
  d := distance_m(p_lat, p_lng, pr.lat, pr.lng);
  if d > 60 then raise exception 'Troppo lontano dal posto (% m)', round(d); end if;
  select * into loc from locations where user_id = me;
  if loc.user_id is not null and loc.updated_at > now() - interval '10 minutes' then
    dt := greatest(extract(epoch from now() - loc.updated_at), 1);
    if distance_m(p_lat, p_lng, loc.lat, loc.lng) > 100 + 60 * dt then raise exception 'Spostamento non plausibile'; end if;
  end if;
  if exists (select 1 from completions where user_id = me and kind = 'luogo' and place_id = p_place_id and created_at > now() - interval '20 hours') then
    raise exception 'Già fatta: riprova fra 20 ore';
  end if;
  select coalesce(sum(credits), 0) into today from completions where user_id = me and created_at > now() - interval '24 hours';
  if today >= 1500 then raise exception 'Limite giornaliero di crediti raggiunto'; end if;
  base := base_credits(pr.cat);
  select coalesce(max(multiplier), 1) into ms from sponsored_places where place_id = p_place_id and active and now() between starts_at and ends_at;
  select count(*) into peers from place_presence p where p.place_id = p_place_id and p.user_id <> me
    and p.last_seen_at > now() - presence_ttl() and not is_ghost(p.user_id) and is_group_peer(p.user_id);
  if peers >= 1 then mg := 2; end if;
  tot := round(base * ms * mg);
  insert into completions (user_id, kind, place_id, base_credits, mult_sponsor, mult_group, credits, lat, lng)
  values (me, 'luogo', p_place_id, base, ms, mg, tot, p_lat, p_lng);
  update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  return jsonb_build_object('credits', tot, 'base', base, 'mult_sponsor', ms, 'mult_group', mg, 'group_peers_here', peers,
    'total', (select credits from profiles where id = me), 'xp', (select xp from profiles where id = me));
end $$;

create or replace function public.complete_group_mission(p_mission uuid, p_lat double precision default null, p_lng double precision default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m missions; together int; tot int;
begin
  select * into m from missions where id = p_mission;
  if m.id is null or not is_member(m.group_id) then raise exception 'Missione non trovata'; end if;
  if m.status <> 'attiva' or m.expires_at < now() then raise exception 'Missione chiusa o scaduta'; end if;
  if m.created_by = me then raise exception 'Non puoi completare una missione creata da te'; end if;
  if exists (select 1 from completions where user_id = me and mission_id = p_mission) then raise exception 'Già completata'; end if;
  if m.lat is not null then
    if p_lat is null or distance_m(p_lat, p_lng, m.lat, m.lng) > 60 then raise exception 'Devi essere sul posto (≤ 60 m)'; end if;
  end if;
  if m.needs_together > 1 then
    select count(*) into together from place_presence p join group_members gm on gm.user_id = p.user_id and gm.group_id = m.group_id
      where p.place_id = m.place_id and p.last_seen_at > now() - presence_ttl();
    if together < m.needs_together then raise exception 'Servono % membri del gruppo nel posto (ora %)', m.needs_together, together; end if;
  end if;
  tot := m.reward_credits;
  insert into completions (user_id, kind, mission_id, place_id, base_credits, credits, lat, lng)
  values (me, 'gruppo', p_mission, m.place_id, tot, tot, p_lat, p_lng);
  update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  return jsonb_build_object('credits', tot, 'total', (select credits from profiles where id = me), 'xp', (select xp from profiles where id = me));
end $$;

-- Panoramica dei miei gruppi (SECURITY INVOKER: valgono le stesse RLS del chiamante)
create or replace function public.group_overview() returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'name', g.name, 'invite_code', g.invite_code, 'created_by', g.created_by,
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', gm.user_id, 'is_admin', gm.is_admin, 'nickname', p.nickname, 'avatar', p.avatar, 'xp', p.xp,
        'role', mr.role, 'custom_label', mr.custom_label,
        'lat', l.lat, 'lng', l.lng, 'heading', l.heading, 'loc_at', l.updated_at,
        'place_id', pp.place_id, 'place_name', pp.place_name) order by gm.joined_at), '[]'::jsonb)
      from group_members gm
      join profiles p on p.id = gm.user_id
      left join member_roles mr on mr.owner_id = auth.uid() and mr.member_id = gm.user_id
      left join locations l on l.user_id = gm.user_id
      left join place_presence pp on pp.user_id = gm.user_id
      where gm.group_id = g.id)
  ) order by g.created_at), '[]'::jsonb)
  from groups g where is_member(g.id)
$$;

-- ---------- permessi di esecuzione ----------
do $$
declare f text;
begin
  foreach f in array array[
    'distance_m(double precision,double precision,double precision,double precision)', 'is_member(uuid)', 'is_group_peer(uuid)',
    'is_ghost(uuid)', 'presence_ttl()', 'my_active_place()', 'expire_presence()', 'save_profile(text,text)', 'set_ghost(boolean)',
    'update_location(double precision,double precision,real,real)', 'create_group(text)', 'join_group_by_code(text)', 'leave_group(uuid)',
    'set_member_role(uuid,text,text)', 'checkin(text,text,text,double precision,double precision,double precision,double precision,boolean)',
    'checkout()', 'who_is_here()', 'base_credits(text)', 'award_credits(text,double precision,double precision)',
    'complete_group_mission(uuid,double precision,double precision)', 'group_overview()']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- Realtime (solo se la pubblicazione di Supabase esiste) ----------
alter table public.locations replica identity full;
alter table public.place_presence replica identity full;
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['locations', 'place_presence', 'missions', 'group_members'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------- pulizia periodica (facoltativa, se l'estensione pg_cron è attiva) ----------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'missioni-expire-presence';
    perform cron.schedule('missioni-expire-presence', '*/10 * * * *', 'select public.expire_presence()');
  end if;
end $$;

-- ---------- Cancellazione account (Google Play) ----------
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Non autenticato'; end if;
  delete from auth.users where id = me;            -- cascade: profiles, locations, place_presence, group_members, member_roles, missions, completions
  delete from public.groups g where not exists (select 1 from public.group_members m where m.group_id = g.id);
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
