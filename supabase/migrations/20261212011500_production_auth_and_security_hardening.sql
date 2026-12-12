-- Production readiness hardening:
-- 1. Replace temporary local_match_testers allowlist restriction inside require_local_match_tester()
--    with production authorization: non-null, non-anonymous authenticated user with a claimed permanent username.
-- 2. Extend bounded sweep_due_matches(batch_size) maintenance to cover abandoned Building a Fence matches.
-- 3. Restrict public Building a Fence & Room RPC execution strictly to authenticated users (revoke PUBLIC & anon).
-- 4. Add covering indexes for ngame_private.fence_* foreign keys.

create or replace function ngame_private.require_local_match_tester() returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null
     or coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
     or not exists (select 1 from ngame_private.player_names pn where pn.user_id = actor) then
    raise exception 'Unavailable' using errcode = '42501';
  end if;
end $$;
revoke all on function ngame_private.require_local_match_tester() from public, anon, authenticated;

create or replace function ngame_private.sweep_due_matches(batch_size integer default 100) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  item record;
  processed integer := 0;
  instant timestamptz := clock_timestamp();
begin
  if batch_size is null or batch_size < 1 or batch_size > 100 then
    raise exception 'Invalid batch size';
  end if;

  -- Sweep due Mix & Match matches
  for item in
    select m.id from ngame_private.matches m
    where m.phase <> 'ended' and (
      m.created_at <= instant - interval '2 hours'
      or exists (select 1 from ngame_private.match_seats s where s.match_id = m.id and s.active and s.last_seen <= instant - interval '60 seconds')
      or exists (select 1 from ngame_private.match_rounds r where r.match_id = m.id and r.phase = 'playing' and r.answer_deadline <= instant)
      or not exists (select 1 from ngame_private.match_seats s where s.match_id = m.id and s.last_seen > instant - interval '5 minutes')
    )
    order by m.created_at, m.id
    limit batch_size
  loop
    begin
      perform ngame_private.sweep_match(item.id);
      processed := processed + 1;
    exception when others then
      raise warning 'NGame maintenance could not process match %', item.id;
    end;
  end loop;

  -- Sweep due Building a Fence matches
  if processed < batch_size then
    for item in
      select fm.id from ngame_private.fence_matches fm
      where fm.phase <> 'ended' and (
        fm.created_at <= instant - interval '4 hours'
        or (fm.phase = 'countdown' and fm.countdown_until <= instant)
        or (fm.hint_cooldown_until is not null and fm.hint_cooldown_until <= instant)
        or exists (select 1 from ngame_private.fence_match_players fp where fp.match_id = fm.id and fp.status = 'solving' and fp.last_seen <= instant - interval '60 seconds')
        or not exists (select 1 from ngame_private.fence_match_players fp where fp.match_id = fm.id and fp.status = 'solving')
      )
      order by fm.created_at, fm.id
      limit (batch_size - processed)
    loop
      begin
        perform ngame_private.recalculate_fence_match(item.id);
        processed := processed + 1;
      exception when others then
        raise warning 'NGame maintenance could not process fence match %', item.id;
      end;
    end loop;
  end if;

  return processed;
end $$;
revoke all on function ngame_private.sweep_due_matches(integer) from public, anon, authenticated;

-- Revoke public/anon execution on Building a Fence & Room RPCs and restrict strictly to authenticated
revoke all on function
  public.create_fence_room(),
  public.create_game_room(),
  public.end_fence_match(uuid),
  public.get_fence_match(uuid, text),
  public.get_fence_profile_stats(),
  public.get_fence_solo_stats(),
  public.join_game_room(text, text),
  public.record_fence_solo_completion(jsonb),
  public.save_fence_board(uuid, text, text, text),
  public.start_fence_match(uuid, jsonb),
  public.submit_fence_finish(uuid, text, text, text),
  public.surrender_fence_match(uuid, text),
  public.transfer_fence_seat(uuid, text),
  public.use_fence_hint(uuid, text),
  public.vote_fence_hint(uuid, boolean, text)
from public, anon, authenticated;

grant execute on function
  public.create_fence_room(),
  public.create_game_room(),
  public.end_fence_match(uuid),
  public.get_fence_match(uuid, text),
  public.get_fence_profile_stats(),
  public.get_fence_solo_stats(),
  public.join_game_room(text, text),
  public.record_fence_solo_completion(jsonb),
  public.save_fence_board(uuid, text, text, text),
  public.start_fence_match(uuid, jsonb),
  public.submit_fence_finish(uuid, text, text, text),
  public.surrender_fence_match(uuid, text),
  public.transfer_fence_seat(uuid, text),
  public.use_fence_hint(uuid, text),
  public.vote_fence_hint(uuid, boolean, text)
to authenticated;

-- Covering indexes for ngame_private.fence_* foreign keys
create index if not exists fence_hint_reveals_used_by_idx on ngame_private.fence_hint_reveals (used_by);
create index if not exists fence_hint_votes_user_id_idx on ngame_private.fence_hint_votes (user_id);
create index if not exists fence_match_players_user_id_idx on ngame_private.fence_match_players (user_id);
create index if not exists fence_matches_host_id_idx on ngame_private.fence_matches (host_id);
create index if not exists fence_matches_puzzle_id_idx on ngame_private.fence_matches (puzzle_id);
create index if not exists fence_matches_winner_id_idx on ngame_private.fence_matches (winner_id);
create index if not exists fence_solo_completions_puzzle_id_idx on ngame_private.fence_solo_completions (puzzle_id);
