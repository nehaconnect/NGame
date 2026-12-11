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
