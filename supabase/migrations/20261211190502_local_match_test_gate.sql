-- Temporary development access: no gameplay access without an allowlisted UID.
create table ngame_private.local_match_testers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table ngame_private.local_match_testers enable row level security;
revoke all on ngame_private.local_match_testers from public, anon, authenticated;

create function ngame_private.require_local_match_tester() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) or not exists
    (select 1 from ngame_private.local_match_testers t where t.user_id=auth.uid()) then
    raise exception 'Unavailable' using errcode='42501';
  end if;
end $$;
revoke all on function ngame_private.require_local_match_tester() from public, anon, authenticated;

alter function public.start_game_match(uuid,jsonb) set schema ngame_private;
alter function public.get_room_match(uuid) set schema ngame_private;
alter function public.get_game_match(uuid) set schema ngame_private;
revoke all on function ngame_private.start_game_match(uuid,jsonb), ngame_private.get_room_match(uuid), ngame_private.get_game_match(uuid) from public, anon, authenticated;

create function public.start_game_match(room_id uuid,settings jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin perform ngame_private.require_local_match_tester(); return ngame_private.start_game_match(room_id,settings); end $$;

create function public.get_room_match(room_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare game_id uuid;
begin
  perform ngame_private.require_local_match_tester();
  if not exists(select 1 from ngame_private.room_members m where m.room_id=get_room_match.room_id and m.user_id=auth.uid()) then raise exception 'Unavailable' using errcode='42501'; end if;
  select id into game_id from ngame_private.matches m where m.room_id=get_room_match.room_id and m.phase<>'ended';
  if game_id is not null then perform ngame_private.sweep_match(game_id); end if;
  return ngame_private.get_room_match(room_id);
end $$;

create function public.get_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin perform ngame_private.require_local_match_tester(); return ngame_private.get_game_match(match_id); end $$;

create or replace function public.get_game_round(match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result text; state jsonb;
begin
  perform ngame_private.require_local_match_tester();
  if exists(select 1 from ngame_private.matches m where m.id=match_id and m.phase='ended') then return ngame_private.get_game_round(match_id); end if;
  result:=ngame_private.touch_match_seat(match_id,false);
  if result<>'ok' then return jsonb_build_object('error',result); end if;
  state:=ngame_private.get_game_round(match_id);
  return state || jsonb_build_object('is_host',(select host_id=auth.uid() from ngame_private.matches where id=match_id));
end $$;

create or replace function public.game_action(match_id uuid,expected_version integer,action_type text,submitted_answer text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result text;
begin
  perform ngame_private.require_local_match_tester(); result:=ngame_private.touch_match_seat(match_id,false);
  if result<>'ok' then return jsonb_build_object('error',result); end if;
  return ngame_private.game_action(match_id,expected_version,action_type,submitted_answer);
end $$;

create or replace function public.transfer_game_seat(match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result text;
begin perform ngame_private.require_local_match_tester(); result:=ngame_private.touch_match_seat(match_id,true); if result<>'ok' then return jsonb_build_object('error',result); end if; return jsonb_build_object('ok',true); end $$;

create or replace function public.next_game_word(match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result text;
begin perform ngame_private.require_local_match_tester(); result:=ngame_private.touch_match_seat(match_id,false); if result<>'ok' then return jsonb_build_object('error',result); end if; return ngame_private.next_game_word(match_id); end $$;

create or replace function public.end_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result text;
begin perform ngame_private.require_local_match_tester(); result:=ngame_private.touch_match_seat(match_id,false); if result<>'ok' then return jsonb_build_object('error',result); end if; return ngame_private.end_game_match(match_id); end $$;

revoke all on function public.start_game_match(uuid,jsonb),public.get_room_match(uuid),public.get_game_match(uuid),public.get_game_round(uuid),public.game_action(uuid,integer,text,text),public.transfer_game_seat(uuid),public.next_game_word(uuid),public.end_game_match(uuid) from public,anon,authenticated;
grant execute on function public.start_game_match(uuid,jsonb),public.get_room_match(uuid),public.get_game_match(uuid),public.get_game_round(uuid),public.game_action(uuid,integer,text,text),public.transfer_game_seat(uuid),public.next_game_word(uuid),public.end_game_match(uuid) to authenticated;
