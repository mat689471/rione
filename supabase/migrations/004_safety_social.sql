-- =====================================================================
-- 004 — Sicurezza e incontri: Blocca / Segnala, maggiore età, modalità «Aperto a conoscere», saluti.
-- Idempotente. Regola d'oro: un utente bloccato (in un verso o nell'altro) SPARISCE da tutte le viste.
-- =====================================================================

alter table public.profiles add column if not exists adult_at timestamptz;      -- maggiore età autodichiarata
alter table public.profiles add column if not exists banned boolean not null default false;

-- segreto server per gli "handle" anonimi degli sconosciuti (nessun accesso dai client)
create table if not exists public.app_secret (k text primary key, v text not null);
alter table public.app_secret enable row level security;
revoke all on public.app_secret from anon, authenticated;
insert into public.app_secret (k, v) values ('handle', make_token() || make_token()) on conflict (k) do nothing;

create table if not exists public.blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists blocks_blocked_idx on public.blocks(blocked);

create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid references public.profiles(id) on delete set null,
  reported uuid references public.profiles(id) on delete set null,
  context text not null default 'altro' check (context in ('presenza','aperto','gruppo','quiz','classifica','saluto','altro')),
  place_id text,
  reason text not null check (reason in ('spam','molestie','contenuti_inappropriati','profilo_falso','minorenne','altro')),
  details text check (details is null or char_length(details) <= 500),
  snapshot jsonb,
  status text not null default 'aperta' check (status in ('aperta','chiusa','azione')),
  admin_note text check (admin_note is null or char_length(admin_note) <= 300),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists reports_status_idx on public.reports(status, created_at desc);

create table if not exists public.open_mode (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  place_id text not null,
  bio text check (bio is null or char_length(bio) <= 80),
  tags text[] not null default '{}' check (cardinality(tags) <= 5),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 hours'
);

create table if not exists public.pokes (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('saluto','sfida')),
  place_id text not null,
  status text not null default 'in_attesa' check (status in ('in_attesa','accettato','ignorato')),
  quiz_id uuid,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  check (from_user <> to_user)
);
create index if not exists pokes_to_idx on public.pokes(to_user, created_at desc);
create index if not exists pokes_from_idx on public.pokes(from_user, created_at desc);

alter table public.blocks enable row level security;
alter table public.reports enable row level security;
alter table public.open_mode enable row level security;
alter table public.pokes enable row level security;
drop policy if exists blocks_own on public.blocks;
create policy blocks_own on public.blocks for select to authenticated using (blocker = auth.uid());
drop policy if exists open_own on public.open_mode;
create policy open_own on public.open_mode for select to authenticated using (user_id = auth.uid());
revoke all on public.blocks, public.reports, public.open_mode, public.pokes from anon, authenticated;
grant select on public.blocks, public.open_mode to authenticated;

-- ---------- funzioni di supporto ----------
create or replace function public.is_blocked_pair(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select other is not null and other <> auth.uid() and exists (select 1 from blocks
    where (blocker = auth.uid() and blocked = other) or (blocker = other and blocked = auth.uid()))
$$;
-- nascosto per me: bloccato (in qualsiasi verso) o bannato dagli admin
create or replace function public.hidden_for_me(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select other <> auth.uid() and (is_blocked_pair(other) or coalesce((select banned from profiles where id = other), false))
$$;
create or replace function public.peer_handle(u uuid, place text) returns text
language sql stable security definer set search_path = public as $$
  select substr(md5((select v from app_secret where k = 'handle') || u::text || coalesce(place, '') || rome_today()::text), 1, 16)
$$;
-- risolve un handle tra chi è (o è stato nelle ultime 2 ore) nel MIO posto attuale
create or replace function public.resolve_handle(p_handle text) returns uuid
language sql stable security definer set search_path = public as $$
  with pl as (select my_active_place() as p)
  select u from (
    select pp.user_id as u from place_presence pp, pl where pp.place_id = pl.p
    union select c.user_id from place_checkins c, pl where c.place_id = pl.p and c.at > now() - interval '2 hours'
    union select c.user_id from completions c, pl where c.place_id = pl.p and c.created_at > now() - interval '8 days'   -- classifica del locale
  ) x, pl where x.u <> auth.uid() and peer_handle(x.u, pl.p) = p_handle limit 1
$$;

-- ---------- RLS: i bloccati spariscono ----------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or (is_group_peer(id) and not hidden_for_me(id)));
drop policy if exists loc_select on public.locations;
create policy loc_select on public.locations for select to authenticated
  using (user_id = auth.uid() or (is_group_peer(user_id) and not is_ghost(user_id) and not hidden_for_me(user_id)));
drop policy if exists pp_select on public.place_presence;
create policy pp_select on public.place_presence for select to authenticated using (
  user_id = auth.uid()
  or (is_group_peer(user_id) and not is_ghost(user_id) and not hidden_for_me(user_id) and last_seen_at > now() - presence_ttl()));
drop policy if exists missions_select on public.missions;
create policy missions_select on public.missions for select to authenticated using (is_member(group_id) and not hidden_for_me(created_by));
drop policy if exists compl_select on public.completions;
create policy compl_select on public.completions for select to authenticated using (is_group_peer(user_id) and not hidden_for_me(user_id));

-- chi c'è nel mio posto: con handle anonimo per Segnala/Blocca, senza bloccati e bannati
drop function if exists public.who_is_here();
create function public.who_is_here()
returns table (user_id uuid, nickname text, avatar text, is_me boolean, is_group boolean, role text, custom_label text, since timestamptz,
               handle text, verified boolean, open boolean)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); pl text := my_active_place();
begin
  if me is null or pl is null then return; end if;
  return query
    select case when p.user_id = me or is_group_peer(p.user_id) then p.user_id end,
           pr.nickname, pr.avatar, p.user_id = me, (p.user_id <> me and is_group_peer(p.user_id)),
           case when is_group_peer(p.user_id) then mr.role end,
           case when is_group_peer(p.user_id) then mr.custom_label end,
           p.checked_in_at,
           case when p.user_id <> me then peer_handle(p.user_id, pl) end,
           p.verified,
           exists (select 1 from open_mode o where o.user_id = p.user_id and o.place_id = pl and o.expires_at > now())
    from place_presence p
    join profiles pr on pr.id = p.user_id
    left join member_roles mr on mr.owner_id = me and mr.member_id = p.user_id
    where p.place_id = pl and p.last_seen_at > now() - presence_ttl() and (p.user_id = me or (not pr.ghost and not hidden_for_me(p.user_id)))
    order by (p.user_id = me) desc, is_group_peer(p.user_id) desc, p.checked_in_at;
end $$;

-- ---------- Blocca / Segnala ----------
create or replace function public.block_user(p_user uuid default null, p_handle text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); t uuid;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if p_user is not null and is_group_peer(p_user) then t := p_user; end if;
  if t is null and p_handle is not null then t := resolve_handle(p_handle); end if;
  if t is null or t = me then raise exception 'Utente non trovato'; end if;
  insert into blocks (blocker, blocked) values (me, t) on conflict do nothing;
  delete from pokes where (from_user = me and to_user = t) or (from_user = t and to_user = me);
  return true;
end $$;

create or replace function public.unblock_user(p_user uuid) returns void
language sql security definer set search_path = public as $$ delete from blocks where blocker = auth.uid() and blocked = p_user $$;

create or replace function public.my_blocks() returns table (user_id uuid, nickname text, avatar text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.blocked, p.nickname, p.avatar, b.created_at from blocks b join profiles p on p.id = b.blocked where b.blocker = auth.uid() order by b.created_at desc
$$;

create or replace function public.report_user(p_user uuid default null, p_handle text default null, p_context text default 'altro',
  p_reason text default 'altro', p_details text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); t uuid; rid bigint; snap jsonb;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if p_user is not null and is_group_peer(p_user) then t := p_user; end if;
  if t is null and p_handle is not null then t := resolve_handle(p_handle); end if;
  if t is null or t = me then raise exception 'Utente non trovato'; end if;
  if (select count(*) from reports where reporter = me and created_at > now() - interval '24 hours') >= 20 then raise exception 'Troppe segnalazioni oggi'; end if;
  select jsonb_build_object('nickname', p.nickname, 'avatar', p.avatar, 'bio', o.bio, 'tags', o.tags) into snap
    from profiles p left join open_mode o on o.user_id = p.id where p.id = t;
  insert into reports (reporter, reported, context, place_id, reason, details, snapshot)
  values (me, t, case when p_context in ('presenza','aperto','gruppo','quiz','classifica','saluto','altro') then p_context else 'altro' end,
          my_active_place(), case when p_reason in ('spam','molestie','contenuti_inappropriati','profilo_falso','minorenne','altro') then p_reason else 'altro' end,
          left(nullif(btrim(p_details), ''), 500), snap)
  returning id into rid;
  return rid;
end $$;

-- ---------- Aperto a conoscere ----------
create or replace function public.confirm_adult(p_confirm boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
begin
  if not p_confirm then raise exception 'Serve la conferma'; end if;
  update profiles set adult_at = coalesce(adult_at, now()), updated_at = now() where id = auth.uid();
  return (select adult_at from profiles where id = auth.uid());
end $$;

create or replace function public.open_tags() returns text[] language sql immutable as $$
  select array['Calcio','Musica','Viaggi','Cinema','Serie TV','Videogiochi','Cucina','Vino','Sport','Palestra','Arte','Libri',
               'Tecnologia','Moda','Animali','Fotografia','Ballo','Montagna','Mare','Giochi da tavolo']
$$;

create or replace function public.set_open_mode(p_on boolean, p_bio text default null, p_tags text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pr profiles; pl text; tg text[];
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not p_on then delete from open_mode where user_id = me; return jsonb_build_object('on', false); end if;
  select * into pr from profiles where id = me;
  if pr.id is null then raise exception 'Crea prima il profilo'; end if;
  if pr.banned then raise exception 'Account sospeso'; end if;
  if pr.adult_at is null then raise exception 'Devi confermare di avere almeno 18 anni'; end if;
  if pr.ghost then raise exception 'Disattiva prima la Modalità Fantasma'; end if;
  pl := my_active_place();
  if pl is null then raise exception 'Entra prima in un locale: la modalità vale solo lì'; end if;
  select coalesce(array_agg(distinct t), '{}') into tg from unnest(coalesce(p_tags, '{}')) t where t = any(open_tags());
  if cardinality(tg) > 5 then tg := tg[1:5]; end if;
  insert into open_mode (user_id, place_id, bio, tags, started_at, expires_at)
  values (me, pl, left(nullif(btrim(p_bio), ''), 80), tg, now(), now() + interval '3 hours')
  on conflict (user_id) do update set place_id = excluded.place_id, bio = excluded.bio, tags = excluded.tags,
    started_at = case when open_mode.place_id = excluded.place_id and open_mode.expires_at > now() then open_mode.started_at else now() end,
    expires_at = case when open_mode.place_id = excluded.place_id and open_mode.expires_at > now() then open_mode.expires_at else now() + interval '3 hours' end;
  return (select jsonb_build_object('on', true, 'place_id', place_id, 'bio', bio, 'tags', tags, 'expires_at', expires_at) from open_mode where user_id = me);
end $$;

create or replace function public.my_open() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', true, 'place_id', place_id, 'bio', bio, 'tags', tags, 'expires_at', expires_at)
  from open_mode where user_id = auth.uid() and expires_at > now() and place_id = my_active_place()
$$;

-- visibili SOLO a chi è nello stesso locale con la modalità attiva, mai posizione né foto
create or replace function public.open_people_here()
returns table (handle text, nickname text, avatar text, bio text, tags text[], since timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); pl text := my_active_place();
begin
  if me is null or pl is null then return; end if;
  if not exists (select 1 from open_mode where user_id = me and place_id = pl and expires_at > now()) then return; end if;
  return query
    select peer_handle(o.user_id, pl), p.nickname, p.avatar, o.bio, o.tags, o.started_at
    from open_mode o join profiles p on p.id = o.user_id
    join place_presence pp on pp.user_id = o.user_id and pp.place_id = pl and pp.last_seen_at > now() - presence_ttl()
    where o.place_id = pl and o.expires_at > now() and o.user_id <> me and not p.ghost and not hidden_for_me(o.user_id)
    order by o.started_at;
end $$;

-- si spegne da sola all'uscita dal locale (presenza cancellata o cambio posto)
create or replace function public.trg_open_off() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or new.place_id is distinct from old.place_id then
    delete from open_mode where user_id = old.user_id;
  end if;
  return null;
end $$;
drop trigger if exists open_off on public.place_presence;
create trigger open_off after delete or update of place_id on public.place_presence for each row execute function public.trg_open_off();

create or replace function public.trg_ghost_off() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ghost or new.banned then delete from open_mode where user_id = new.id; end if;
  return null;
end $$;
drop trigger if exists ghost_off on public.profiles;
create trigger ghost_off after update of ghost, banned on public.profiles for each row execute function public.trg_ghost_off();

-- saluto / sfida: l'altro accetta o ignora (niente chat libera)
create or replace function public.send_poke(p_handle text, p_kind text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pl text := my_active_place(); t uuid; pid uuid;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if p_kind not in ('saluto','sfida') then raise exception 'Tipo non valido'; end if;
  if pl is null or not exists (select 1 from open_mode where user_id = me and place_id = pl and expires_at > now()) then
    raise exception 'Attiva «Aperto a conoscere» in questo locale'; end if;
  select x.u into t from (select o.user_id as u from open_mode o
      join place_presence pp on pp.user_id = o.user_id and pp.place_id = pl and pp.last_seen_at > now() - presence_ttl()
      where o.place_id = pl and o.expires_at > now() and o.user_id <> me) x
    where peer_handle(x.u, pl) = p_handle limit 1;
  if t is null or hidden_for_me(t) or is_ghost(t) then raise exception 'Questa persona non è più disponibile'; end if;
  if exists (select 1 from pokes where from_user = me and to_user = t and kind = p_kind and created_at > now() - interval '3 hours') then
    raise exception 'Gliel''hai già mandato: aspetta la risposta'; end if;
  if (select count(*) from pokes where from_user = me and created_at > now() - interval '24 hours') >= 30 then raise exception 'Hai mandato troppi saluti oggi'; end if;
  insert into pokes (from_user, to_user, kind, place_id) values (me, t, p_kind, pl) returning id into pid;
  return pid;
end $$;

create or replace function public.my_pokes() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'incoming', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'nickname', p.nickname, 'avatar', p.avatar,
                   'handle', peer_handle(k.from_user, k.place_id), 'created_at', k.created_at) order by k.created_at desc), '[]'::jsonb)
                 from pokes k join profiles p on p.id = k.from_user
                 where k.to_user = auth.uid() and k.status = 'in_attesa' and k.created_at > now() - interval '3 hours'
                   and k.place_id = my_active_place() and not hidden_for_me(k.from_user)),
    'outgoing', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'nickname', p.nickname, 'avatar', p.avatar,
                   'status', k.status, 'quiz_id', k.quiz_id, 'answered_at', k.answered_at) order by k.created_at desc), '[]'::jsonb)
                 from pokes k join profiles p on p.id = k.to_user
                 where k.from_user = auth.uid() and k.created_at > now() - interval '3 hours' and not hidden_for_me(k.to_user)))
$$;

-- ---------- admin: segnalazioni ----------
create or replace function public.admin_reports(p_status text default 'aperta') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Solo admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'context', r.context, 'reason', r.reason,
      'details', r.details, 'place_id', r.place_id, 'status', r.status, 'admin_note', r.admin_note, 'snapshot', r.snapshot,
      'reported', r.reported, 'reported_nick', pd.nickname, 'reported_banned', pd.banned,
      'reported_total', (select count(*) from reports x where x.reported = r.reported),
      'reporter', r.reporter, 'reporter_nick', pr.nickname) order by r.created_at desc), '[]'::jsonb)
    from reports r left join profiles pd on pd.id = r.reported left join profiles pr on pr.id = r.reporter
    where p_status is null or r.status = p_status);
end $$;

create or replace function public.admin_resolve_report(p_id bigint, p_status text, p_note text default null, p_ban boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare r reports;
begin
  if not is_admin() then raise exception 'Solo admin'; end if;
  if p_status not in ('aperta','chiusa','azione') then raise exception 'Stato non valido'; end if;
  update reports set status = p_status, admin_note = left(nullif(btrim(p_note), ''), 300), resolved_at = now() where id = p_id returning * into r;
  if r.id is null then raise exception 'Segnalazione non trovata'; end if;
  if p_ban and r.reported is not null then
    update profiles set banned = true, updated_at = now() where id = r.reported;
    delete from place_presence where user_id = r.reported;
  end if;
end $$;

create or replace function public.admin_set_ban(p_user uuid, p_ban boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Solo admin'; end if;
  update profiles set banned = p_ban, updated_at = now() where id = p_user;
end $$;

do $$
declare f text;
begin
  foreach f in array array['is_blocked_pair(uuid)', 'hidden_for_me(uuid)', 'peer_handle(uuid,text)', 'resolve_handle(text)', 'who_is_here()',
    'block_user(uuid,text)', 'unblock_user(uuid)', 'my_blocks()', 'report_user(uuid,text,text,text,text)', 'confirm_adult(boolean)',
    'open_tags()', 'set_open_mode(boolean,text,text[])', 'my_open()', 'open_people_here()', 'send_poke(text,text)', 'my_pokes()',
    'admin_reports(text)', 'admin_resolve_report(bigint,text,text,boolean)', 'admin_set_ban(uuid,boolean)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.trg_open_off(), public.trg_ghost_off() from public, anon, authenticated';
end $$;
