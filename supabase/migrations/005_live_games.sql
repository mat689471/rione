-- =====================================================================
-- 005 — Giochi al locale tra i presenti (check-in lì nelle ultime ~2 ore):
--   quiz a squadre, sfida tra gruppi, sfida 1 contro 1 (da «ti sfido al quiz»), Re del locale settimanale.
-- Le risposte giuste stanno solo sul server (quiz_questions non è leggibile dai client).
-- Le domande (seed) sono in 005b_quiz_seed.sql, generato da supabase/data/quiz_it.txt.
-- =====================================================================

create table if not exists public.quiz_questions (
  id integer primary key,
  cat text not null,
  q text not null,
  options text[] not null check (cardinality(options) = 4),
  correct smallint not null check (correct between 0 and 3)
);

create table if not exists public.quiz_sessions (
  id uuid primary key default gen_random_uuid(),
  place_id text not null,
  place_name text,
  mode text not null check (mode in ('squadre','gruppi','sfida')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  starts_at timestamptz not null,
  n integer not null default 8 check (n between 3 and 15),
  q_secs integer not null default 20 check (q_secs between 8 and 40),
  q_ids integer[] not null
);
create index if not exists quiz_sessions_place_idx on public.quiz_sessions(place_id, starts_at desc);

create table if not exists public.quiz_players (
  session_id uuid not null references public.quiz_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  team text not null,
  team_label text not null,
  score integer not null default 0,
  claimed boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index if not exists quiz_players_user_idx on public.quiz_players(user_id);

create table if not exists public.quiz_answers (
  session_id uuid not null references public.quiz_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  idx smallint not null,
  choice smallint not null check (choice between 0 and 3),
  correct boolean not null,
  points integer not null default 0,
  at timestamptz not null default now(),
  primary key (session_id, user_id, idx)
);

alter table public.quiz_questions enable row level security;
alter table public.quiz_sessions enable row level security;
alter table public.quiz_players enable row level security;
alter table public.quiz_answers enable row level security;
revoke all on public.quiz_questions, public.quiz_sessions, public.quiz_players, public.quiz_answers from anon, authenticated;

create or replace function public.quiz_slot(s quiz_sessions) returns integer language sql immutable as $$ select s.q_secs + 5 $$;
create or replace function public.quiz_ends(s quiz_sessions) returns timestamptz language sql immutable as
$$ select s.starts_at + make_interval(secs => s.n * (s.q_secs + 5)) $$;

-- "presente" = dentro adesso, oppure check-in lì nelle ultime 2 ore
create or replace function public.is_present_recent(p_place text, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from place_presence where user_id = u and place_id = p_place and last_seen_at > now() - presence_ttl())
      or exists (select 1 from place_checkins where user_id = u and place_id = p_place and at > now() - interval '2 hours')
$$;

create or replace function public.quiz_new_session(p_place text, p_name text, p_mode text, p_n integer, p_delay integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; ids integer[];
begin
  select array_agg(id) into ids from (select id from quiz_questions order by random() limit p_n) x;
  if ids is null or cardinality(ids) < 3 then raise exception 'Domande del quiz non installate'; end if;
  insert into quiz_sessions (place_id, place_name, mode, created_by, starts_at, n, q_ids)
  values (p_place, p_name, p_mode, auth.uid(), now() + make_interval(secs => p_delay), cardinality(ids), ids) returning id into sid;
  return sid;
end $$;

create or replace function public.quiz_create(p_mode text default 'squadre') returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pl text := my_active_place(); pn text; sid uuid; s quiz_sessions;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if p_mode not in ('squadre','gruppi') then raise exception 'Modalità non valida'; end if;
  if pl is null then raise exception 'Entra prima nel locale (check-in)'; end if;
  if p_mode = 'gruppi' and not exists (select 1 from group_members where user_id = me) then raise exception 'Per la sfida tra gruppi devi essere in un gruppo'; end if;
  select * into s from quiz_sessions where place_id = pl and mode = p_mode and quiz_ends(quiz_sessions) > now() + interval '30 seconds'
    order by created_at desc limit 1;
  if s.id is not null then sid := s.id;
  else
    if (select count(*) from quiz_sessions where created_by = me and created_at > now() - interval '1 hour') >= 6 then raise exception 'Troppi quiz creati: riprova più tardi'; end if;
    select place_name into pn from place_presence where user_id = me;
    sid := quiz_new_session(pl, pn, p_mode, 8, 45);
  end if;
  perform quiz_join(sid, null);
  return sid;
end $$;

create or replace function public.quiz_join(p_session uuid, p_team text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s quiz_sessions; t text; lbl text; g record; cur quiz_players;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  select * into s from quiz_sessions where id = p_session;
  if s.id is null then raise exception 'Quiz non trovato'; end if;
  if quiz_ends(s) < now() then raise exception 'Quiz finito'; end if;
  select * into cur from quiz_players where session_id = s.id and user_id = me;
  if cur.user_id is not null and (p_team is null or now() >= s.starts_at) then
    return jsonb_build_object('team', cur.team, 'label', cur.team_label);
  end if;
  if s.mode = 'sfida' then raise exception 'Sfida privata: non puoi entrare'; end if;
  if not is_present_recent(s.place_id, me) then raise exception 'Solo chi ha fatto check-in qui nelle ultime 2 ore'; end if;
  if s.mode = 'squadre' then
    if p_team in ('rossa','blu','verde','gialla') then t := p_team;
    else
      select x.tm into t from (values ('rossa', 1), ('blu', 2)) x(tm, o)
        order by (select count(*) from quiz_players qp where qp.session_id = s.id and qp.team = x.tm), x.o limit 1;
    end if;
    lbl := 'Squadra ' || t;
  else
    select gr.id, gr.name into g from groups gr join group_members gm on gm.group_id = gr.id and gm.user_id = me
      where p_team is null or gr.id::text = p_team order by gm.joined_at limit 1;
    if g.id is null then raise exception 'Scegli uno dei tuoi gruppi'; end if;
    t := 'g:' || g.id; lbl := g.name;
  end if;
  insert into quiz_players (session_id, user_id, team, team_label) values (s.id, me, t, lbl)
  on conflict (session_id, user_id) do update set team = excluded.team, team_label = excluded.team_label;
  return jsonb_build_object('team', t, 'label', lbl);
end $$;

create or replace function public.quiz_answer(p_session uuid, p_idx integer, p_choice integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s quiz_sessions; el double precision; cur int; inslot double precision; q quiz_questions; ok boolean; pts int := 0;
begin
  select * into s from quiz_sessions where id = p_session;
  if s.id is null then raise exception 'Quiz non trovato'; end if;
  if not exists (select 1 from quiz_players where session_id = s.id and user_id = me) then raise exception 'Non partecipi a questo quiz'; end if;
  el := extract(epoch from now() - s.starts_at);
  if el < 0 then raise exception 'Il quiz non è ancora iniziato'; end if;
  cur := floor(el / quiz_slot(s));
  inslot := el - cur * quiz_slot(s);
  if cur <> p_idx or cur >= s.n or inslot > s.q_secs + 1 then raise exception 'Tempo scaduto'; end if;
  if p_choice not between 0 and 3 then raise exception 'Risposta non valida'; end if;
  select * into q from quiz_questions where id = s.q_ids[cur + 1];
  ok := q.correct = p_choice;
  if ok then pts := 100 + round(50 * greatest(0, s.q_secs - inslot) / s.q_secs); end if;
  insert into quiz_answers (session_id, user_id, idx, choice, correct, points) values (s.id, me, cur, p_choice, ok, pts)
  on conflict do nothing;
  if not found then raise exception 'Hai già risposto'; end if;
  update quiz_players set score = score + pts where session_id = s.id and user_id = me;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.quiz_state(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); s quiz_sessions; el double precision; cur int; inslot double precision; phase text; q quiz_questions;
        mine quiz_answers; prevq quiz_questions; r jsonb; left_s int;
begin
  select * into s from quiz_sessions where id = p_session;
  if s.id is null then raise exception 'Quiz non trovato'; end if;
  if not exists (select 1 from quiz_players where session_id = s.id and user_id = me) and not is_present_recent(s.place_id, me) then
    raise exception 'Solo per chi è nel locale'; end if;
  el := extract(epoch from now() - s.starts_at);
  if el < 0 then phase := 'lobby'; cur := -1; left_s := ceil(-el);
  else
    cur := floor(el / quiz_slot(s));
    if cur >= s.n then phase := 'finito'; cur := s.n - 1; left_s := 0;
    else
      inslot := el - cur * quiz_slot(s);
      if inslot < s.q_secs then phase := 'domanda'; left_s := ceil(s.q_secs - inslot); else phase := 'risposta'; left_s := ceil(quiz_slot(s) - inslot); end if;
    end if;
  end if;
  if cur >= 0 then
    select * into q from quiz_questions where id = s.q_ids[cur + 1];
    select * into mine from quiz_answers where session_id = s.id and user_id = me and idx = cur;
  end if;
  r := jsonb_build_object('id', s.id, 'mode', s.mode, 'place_id', s.place_id, 'place_name', s.place_name, 'phase', phase, 'idx', cur, 'n', s.n,
    'left', left_s, 'q_secs', s.q_secs, 'starts_at', s.starts_at,
    'question', case when cur >= 0 then jsonb_build_object('q', q.q, 'options', to_jsonb(q.options), 'cat', q.cat) end,
    'correct', case when phase in ('risposta','finito') and cur >= 0 then q.correct end,
    'my_choice', mine.choice, 'my_points', mine.points,
    'me', (select jsonb_build_object('team', team, 'label', team_label, 'score', score, 'claimed', claimed) from quiz_players where session_id = s.id and user_id = me),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('team', team, 'label', label, 'score', sc, 'players', np) order by sc desc), '[]'::jsonb)
              from (select team, min(team_label) as label, sum(score) as sc, count(*) as np from quiz_players where session_id = s.id group by team) t),
    'players', (select coalesce(jsonb_agg(jsonb_build_object('nickname', p.nickname, 'avatar', p.avatar, 'team', qp.team, 'score', qp.score,
                 'is_me', qp.user_id = me, 'handle', case when qp.user_id <> me then peer_handle(qp.user_id, s.place_id) end) order by qp.score desc), '[]'::jsonb)
                from quiz_players qp join profiles p on p.id = qp.user_id
                where qp.session_id = s.id and (qp.user_id = me or not hidden_for_me(qp.user_id))));
  return r;
end $$;

create or replace function public.quiz_active() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'mode', s.mode, 'starts_at', s.starts_at, 'ends_at', quiz_ends(s),
      'players', (select count(*) from quiz_players qp where qp.session_id = s.id),
      'joined', exists (select 1 from quiz_players qp where qp.session_id = s.id and qp.user_id = auth.uid())) order by s.starts_at), '[]'::jsonb)
  from quiz_sessions s
  where s.place_id = my_active_place() and quiz_ends(s) > now()
    and (s.mode <> 'sfida' or exists (select 1 from quiz_players qp where qp.session_id = s.id and qp.user_id = auth.uid()))
$$;

-- premio a fine quiz: squadra vincente 40 crediti a testa, gli altri 10 (se hanno risposto)
create or replace function public.quiz_claim(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s quiz_sessions; mp quiz_players; best int; won boolean; tot int; today int; answered int;
begin
  select * into s from quiz_sessions where id = p_session;
  if s.id is null then raise exception 'Quiz non trovato'; end if;
  if quiz_ends(s) > now() then raise exception 'Il quiz non è ancora finito'; end if;
  select * into mp from quiz_players where session_id = s.id and user_id = me;
  if mp.user_id is null then raise exception 'Non hai partecipato'; end if;
  if mp.claimed then return jsonb_build_object('credits', 0, 'already', true); end if;
  select max(sc) into best from (select sum(score) as sc from quiz_players where session_id = s.id group by team) x;
  won := (select sum(score) from quiz_players where session_id = s.id and team = mp.team) = best and best > 0;
  select count(*) into answered from quiz_answers where session_id = s.id and user_id = me;
  tot := case when won then 40 when answered > 0 then 10 else 0 end;
  select coalesce(sum(credits), 0) into today from completions where user_id = me and created_at > now() - interval '24 hours';
  if today >= 1500 then tot := 0; end if;
  update quiz_players set claimed = true where session_id = s.id and user_id = me;
  if tot > 0 then
    insert into completions (user_id, kind, place_id, base_credits, credits) values (me, 'quiz', s.place_id, tot, tot);
    update profiles set credits = credits + tot, xp = xp + tot, updated_at = now() where id = me;
  end if;
  return jsonb_build_object('credits', tot, 'won', won, 'total', (select credits from profiles where id = me), 'xp', (select xp from profiles where id = me));
end $$;

-- «ti sfido al quiz» accettato => sfida privata 1 contro 1
create or replace function public.answer_poke(p_id uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); k pokes; sid uuid; n1 text; n2 text; pn text;
begin
  select * into k from pokes where id = p_id and to_user = me;
  if k.id is null or k.status <> 'in_attesa' then raise exception 'Richiesta non più valida'; end if;
  if not p_accept then update pokes set status = 'ignorato', answered_at = now() where id = k.id; return jsonb_build_object('status', 'ignorato'); end if;
  if hidden_for_me(k.from_user) then raise exception 'Richiesta non più valida'; end if;
  if k.kind = 'sfida' then
    if not (is_present_recent(k.place_id, me) and is_present_recent(k.place_id, k.from_user)) then raise exception 'Uno dei due non è più nel locale'; end if;
    select place_name into pn from place_presence where user_id = me;
    sid := quiz_new_session(k.place_id, pn, 'sfida', 5, 20);
    select nickname into n1 from profiles where id = k.from_user;
    select nickname into n2 from profiles where id = me;
    insert into quiz_players (session_id, user_id, team, team_label) values (sid, k.from_user, 'rossa', n1), (sid, me, 'blu', n2);
  end if;
  update pokes set status = 'accettato', answered_at = now(), quiz_id = sid where id = k.id;
  return jsonb_build_object('status', 'accettato', 'quiz_id', sid);
end $$;

-- ---------- Re del locale (classifica settimanale, da lunedì, ora italiana) ----------
create or replace function public.place_king(p_place text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); wk timestamptz := (date_trunc('week', now() at time zone 'Europe/Rome')) at time zone 'Europe/Rome'; r jsonb;
begin
  if me is null then raise exception 'Non autenticato'; end if;
  if not (is_present_recent(p_place, me) or exists (select 1 from place_checkins where user_id = me and place_id = p_place and at >= wk)) then
    raise exception 'La classifica la vede chi è passato di qui questa settimana'; end if;
  with pts as (
    select user_id, sum(credits)::int as p from completions where place_id = p_place and created_at >= wk group by user_id
    union all
    select qp.user_id, (sum(qp.score) / 10)::int from quiz_players qp join quiz_sessions s on s.id = qp.session_id
      where s.place_id = p_place and s.starts_at >= wk group by qp.user_id
  ), tot as (
    select pts.user_id, sum(pts.p)::int as points from pts join profiles pr on pr.id = pts.user_id
    where pts.user_id = me or (not pr.ghost and not pr.banned and not hidden_for_me(pts.user_id))
    group by pts.user_id having sum(pts.p) > 0
  ), ranked as (select tot.*, rank() over (order by points desc) as rk from tot)
  select jsonb_build_object('week_start', wk,
    'top', (select coalesce(jsonb_agg(jsonb_build_object('rank', rk, 'nickname', pr.nickname, 'avatar', pr.avatar, 'points', points, 'is_me', ranked.user_id = me,
              'handle', case when ranked.user_id <> me then peer_handle(ranked.user_id, p_place) end) order by rk, pr.nickname), '[]'::jsonb)
            from ranked join profiles pr on pr.id = ranked.user_id where rk <= 10),
    'me', (select jsonb_build_object('rank', rk, 'points', points) from ranked where user_id = me)) into r;
  return r;
end $$;

-- versione delle funzioni installate: il frontend accende le novità solo se c'è
create or replace function public.app_features() returns jsonb language sql immutable as
$$ select jsonb_build_object('v', 5, 'venues', true, 'qr', true, 'safety', true, 'open', true, 'quiz', true, 'king', true) $$;

do $$
declare f text;
begin
  foreach f in array array['quiz_slot(quiz_sessions)', 'quiz_ends(quiz_sessions)', 'is_present_recent(text,uuid)', 'quiz_new_session(text,text,text,integer,integer)',
    'quiz_create(text)', 'quiz_join(uuid,text)', 'quiz_answer(uuid,integer,integer)', 'quiz_state(uuid)', 'quiz_active()', 'quiz_claim(uuid)',
    'answer_poke(uuid,boolean)', 'place_king(text)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.quiz_new_session(text,text,text,integer,integer) from authenticated';
  execute 'grant execute on function public.app_features() to anon, authenticated';
end $$;
