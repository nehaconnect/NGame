-- Draft: not enabled until gameplay, seat recovery and cleanup are available.
create table ngame_private.matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references ngame_private.rooms(id),
  host_id uuid not null references auth.users(id),
  word_count integer not null check (word_count between 1 and 50),
  start_level integer not null check (start_level between 2 and 10),
  screen_count integer not null check (screen_count between 2 and 10),
  screen_seconds integer not null check (screen_seconds between 1 and 10),
  answer_seconds integer not null check (answer_seconds between 5 and 30),
  language text not null check (language in ('en', 'es', 'hi', 'ko')),
  countdown_until timestamptz not null,
  phase text not null default 'countdown' check (phase in ('countdown', 'playing', 'ended')),
  created_at timestamptz not null default now()
);
create unique index one_live_match_per_room on ngame_private.matches(room_id) where phase <> 'ended';
create table ngame_private.match_seats (
  match_id uuid not null references ngame_private.matches(id),
  user_id uuid not null references auth.users(id),
  active boolean not null default true,
  score integer not null default 0,
  primary key (match_id, user_id)
);
create unique index one_active_seat_per_user on ngame_private.match_seats(user_id) where active;
alter table ngame_private.matches enable row level security;
alter table ngame_private.match_seats enable row level security;
revoke all on ngame_private.matches, ngame_private.match_seats from public, anon, authenticated;

create function public.start_game_match(room_id uuid, settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); room ngame_private.rooms; match_id uuid; total integer;
  wc integer; lvl integer; sc integer; sd integer; ad integer; lang text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into room from ngame_private.rooms r where r.id = start_game_match.room_id and r.expires_at > now() for update;
  if not found or room.host_id <> actor or not exists (select 1 from ngame_private.room_members where room_members.room_id = room.id and user_id = actor) then raise exception 'Forbidden' using errcode='42501'; end if;
  if settings is null or jsonb_typeof(settings) <> 'object' then raise exception 'Invalid settings'; end if;
  begin
    wc := coalesce((settings->>'word_count')::integer, 10); lvl := coalesce((settings->>'level')::integer, 2);
    sc := coalesce((settings->>'screen_count')::integer, 5); sd := coalesce((settings->>'screen_seconds')::integer, 2);
    ad := coalesce((settings->>'answer_seconds')::integer, 15); lang := coalesce(settings->>'language', 'en');
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'Invalid settings'; end;
  if wc not between 1 and 50 or lvl not between 2 and 10 or sc not between 2 and 10 or sd not between 1 and 10 or ad not between 5 and 30 or lang not in ('en','es','hi','ko') then raise exception 'Invalid settings'; end if;
  select count(*) into total from ngame_private.room_members m where m.room_id = room.id;
  if total < 2 then raise exception 'At least two players are required'; end if;
  insert into ngame_private.matches(room_id,host_id,word_count,start_level,screen_count,screen_seconds,answer_seconds,language,countdown_until)
    values(room.id,actor,wc,lvl,sc,sd,ad,lang,clock_timestamp() + interval '3 seconds') returning id into match_id;
  insert into ngame_private.match_seats(match_id,user_id) select match_id,m.user_id from ngame_private.room_members m where m.room_id=room.id order by m.user_id;
  return jsonb_build_object('match_id',match_id,'countdown_until',(select countdown_until from ngame_private.matches where id=match_id));
end $$;
revoke all on function public.start_game_match(uuid,jsonb) from public, anon, authenticated;

create function public.get_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not exists
    (select 1 from ngame_private.match_seats s where s.match_id = get_game_match.match_id and s.user_id = actor) then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  select jsonb_build_object('match_id',m.id,'room_id',m.room_id,'phase',m.phase,'countdown_until',m.countdown_until,'server_time',clock_timestamp(),
    'settings',jsonb_build_object('word_count',m.word_count,'level',m.start_level,'screen_count',m.screen_count,'screen_seconds',m.screen_seconds,'answer_seconds',m.answer_seconds,'language',m.language))
    into result from ngame_private.matches m where m.id = get_game_match.match_id;
  return result;
end $$;

create function public.end_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); game ngame_private.matches;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into game from ngame_private.matches m where m.id = end_game_match.match_id for update;
  if not found or game.host_id <> actor or not exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor) then raise exception 'Forbidden' using errcode='42501'; end if;
  update ngame_private.matches set phase='ended' where id=game.id;
  update ngame_private.match_seats set active=false where match_seats.match_id=game.id;
  return jsonb_build_object('match_id',game.id,'phase','ended');
end $$;
revoke all on function public.get_game_match(uuid) from public, anon, authenticated;
revoke all on function public.end_game_match(uuid) from public, anon, authenticated;

-- Active answers and fragment data are never readable directly by clients.
create table ngame_private.match_rounds (
  match_id uuid primary key references ngame_private.matches(id),
  answer text not null,
  word_level integer not null check (word_level between 2 and 10),
  fragments jsonb not null check (jsonb_typeof(fragments) = 'array' and jsonb_array_length(fragments) between 2 and 10),
  started_at timestamptz not null,
  phase text not null default 'playing' check (phase in ('playing','revealed')),
  version integer not null default 0,
  answer_deadline timestamptz
);
create table ngame_private.answer_queue (
  sequence_id bigint generated always as identity primary key,
  match_id uuid not null references ngame_private.matches(id),
  user_id uuid not null references auth.users(id),
  unique (match_id,user_id)
);
alter table ngame_private.match_seats add column cooldown_until timestamptz;
alter table ngame_private.match_rounds enable row level security;
alter table ngame_private.answer_queue enable row level security;
revoke all on ngame_private.match_rounds, ngame_private.answer_queue from public, anon, authenticated;

create function public.game_action(match_id uuid, expected_version integer, action_type text, submitted_answer text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); game ngame_private.matches; round ngame_private.match_rounds;
  front uuid; instant timestamptz := clock_timestamp(); next_player uuid;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into game from ngame_private.matches m where m.id = game_action.match_id for update;
  if not found or game.phase = 'ended' or not exists (select 1 from ngame_private.match_seats s where s.match_id=game.id and s.user_id=actor and s.active) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into round from ngame_private.match_rounds r where r.match_id=game.id for update;
  if not found or round.phase <> 'playing' or instant < game.countdown_until then raise exception 'Round unavailable'; end if;
  if round.version is distinct from expected_version then return jsonb_build_object('error','stale'); end if;
  select q.user_id into front from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
  -- Expiry is committed before further actions; callers refresh and retry.
  if front is not null and round.answer_deadline <= instant then
    delete from ngame_private.answer_queue q where q.match_id=game.id and q.user_id=front;
    update ngame_private.match_seats set cooldown_until=instant + interval '30 seconds' where match_seats.match_id=game.id and user_id=front;
    select q.user_id into next_player from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
    update ngame_private.match_rounds set answer_deadline=case when next_player is null then null else instant + make_interval(secs=>game.answer_seconds) end, version=version+1 where match_rounds.match_id=game.id;
    return jsonb_build_object('error','expired');
  end if;
  if action_type = 'raise' then
    if exists (select 1 from ngame_private.match_seats s where s.match_id=game.id and s.user_id=actor and s.cooldown_until > instant) then return jsonb_build_object('error','cooldown'); end if;
    insert into ngame_private.answer_queue(match_id,user_id) values (game.id,actor) on conflict do nothing;
    if not found then return jsonb_build_object('error','queued'); end if;
    if front is null then update ngame_private.match_rounds set answer_deadline=instant + make_interval(secs=>game.answer_seconds) where match_rounds.match_id=game.id; end if;
  elsif action_type = 'withdraw' then
    delete from ngame_private.answer_queue q where q.match_id=game.id and q.user_id=actor;
    if not found then return jsonb_build_object('error','not_queued'); end if;
    if front = actor then
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set answer_deadline=case when next_player is null then null else instant + make_interval(secs=>game.answer_seconds) end where match_rounds.match_id=game.id;
    end if;
  elsif action_type = 'answer' then
    if front is distinct from actor or submitted_answer is null or char_length(submitted_answer)>100 then raise exception 'Forbidden' using errcode='42501'; end if;
    delete from ngame_private.answer_queue q where q.match_id=game.id and q.user_id=actor;
    if upper(normalize(trim(submitted_answer), NFC)) = upper(normalize(round.answer, NFC)) then
      update ngame_private.match_seats set score=score+round.word_level where match_seats.match_id=game.id and user_id=actor;
      delete from ngame_private.answer_queue q where q.match_id=game.id;
      update ngame_private.match_rounds set phase='revealed',answer_deadline=null where match_rounds.match_id=game.id;
    else
      update ngame_private.match_seats set score=score-1,cooldown_until=instant + interval '30 seconds' where match_seats.match_id=game.id and user_id=actor;
      select q.user_id into next_player from ngame_private.answer_queue q where q.match_id=game.id order by q.sequence_id limit 1;
      update ngame_private.match_rounds set answer_deadline=case when next_player is null then null else instant + make_interval(secs=>game.answer_seconds) end where match_rounds.match_id=game.id;
    end if;
  elsif action_type = 'skip' and actor=game.host_id then
    delete from ngame_private.answer_queue q where q.match_id=game.id;
    update ngame_private.match_rounds set phase='revealed',answer_deadline=null where match_rounds.match_id=game.id;
  else raise exception 'Forbidden' using errcode='42501'; end if;
  update ngame_private.match_rounds set version=version+1 where match_rounds.match_id=game.id returning version into expected_version;
  return jsonb_build_object('version',expected_version);
end $$;
revoke all on function public.game_action(uuid,integer,text,text) from public, anon, authenticated;

create function public.get_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); game ngame_private.matches; round ngame_private.match_rounds;
  instant timestamptz := clock_timestamp(); slide integer; players jsonb; queue jsonb;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into game from ngame_private.matches m where m.id=get_game_round.match_id;
  if not found or not exists (select 1 from ngame_private.match_seats s where s.match_id=game.id and s.user_id=actor and s.active) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into round from ngame_private.match_rounds r where r.match_id=game.id;
  if not found then raise exception 'Round unavailable'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('username',n.username,'score',s.score,'is_you',s.user_id=actor,'cooldown_until',s.cooldown_until) order by n.username),'[]'::jsonb)
    into players from ngame_private.match_seats s join ngame_private.player_names n on n.user_id=s.user_id where s.match_id=game.id;
  select coalesce(jsonb_agg(n.username order by q.sequence_id),'[]'::jsonb) into queue
    from ngame_private.answer_queue q join ngame_private.player_names n on n.user_id=q.user_id where q.match_id=game.id;
  if instant >= game.countdown_until and round.phase='playing' then
    slide := mod(floor(greatest(0,extract(epoch from (instant-round.started_at))) / game.screen_seconds)::integer,jsonb_array_length(round.fragments));
  end if;
  return jsonb_build_object('phase',case when instant < game.countdown_until then 'countdown' else round.phase end,
    'server_time',instant,'countdown_until',game.countdown_until,'version',round.version,'level',round.word_level,
    'slide',slide,'fragment',case when slide is null then null else round.fragments->slide end,
    'answer',case when round.phase='revealed' then round.answer else null end,'players',players,'queue',queue,'answer_deadline',round.answer_deadline);
end $$;
revoke all on function public.get_game_round(uuid) from public, anon, authenticated;
