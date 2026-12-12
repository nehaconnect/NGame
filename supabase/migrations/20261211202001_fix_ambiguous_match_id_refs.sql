-- Disambiguate PL/pgSQL parameter match_id vs table column match_id in end_game_match & admin_end_match.
create or replace function ngame_private.end_game_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); game ngame_private.matches; instant timestamptz := clock_timestamp();
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into game from ngame_private.matches m where m.id = end_game_match.match_id for update;
  if not found or game.host_id <> actor or not exists (select 1 from ngame_private.match_seats s where s.match_id = game.id and s.user_id = actor) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if game.phase <> 'ended' then
    update ngame_private.matches m set phase = 'ended', end_reason = 'ended_early', ended_at = instant where m.id = game.id;
    delete from ngame_private.answer_queue q where q.match_id = game.id;
    update ngame_private.match_seats s set active = false where s.match_id = game.id;
  end if;
  return jsonb_build_object('match_id', game.id, 'phase', 'ended', 'end_reason', 'ended_early');
end $$;

create or replace function public.admin_end_match(match_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := ngame_private.require_admin_mfa(); instant timestamptz := clock_timestamp();
begin
  update ngame_private.matches m set phase = 'ended', end_reason = 'admin_ended', ended_at = instant where m.id = admin_end_match.match_id and m.phase <> 'ended';
  if not found then return jsonb_build_object('error', 'unavailable'); end if;
  delete from ngame_private.answer_queue q where q.match_id = admin_end_match.match_id;
  update ngame_private.match_seats s set active = false where s.match_id = admin_end_match.match_id;
  insert into ngame_private.admin_audit_logs(admin_id, action, target_id) values (actor, 'end_match', admin_end_match.match_id::text);
  return jsonb_build_object('ok', true);
end $$;
