-- Fix nested aggregate function call in public.admin_get_overview().
create or replace function public.admin_get_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := ngame_private.require_admin_mfa();
  instant timestamptz := clock_timestamp();
  active_rooms jsonb;
  recent_logs jsonb;
  word_summary jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'room_id', r.id,
    'code', r.code,
    'is_own_room', exists (select 1 from ngame_private.room_members rm where rm.room_id = r.id and rm.user_id = actor),
    'member_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id),
    'online_count', (select count(*)::integer from ngame_private.room_members rm where rm.room_id = r.id and rm.last_seen > instant - interval '60 seconds'),
    'match_id', m.id,
    'match_phase', m.phase,
    'language', m.language,
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into active_rooms
  from ngame_private.rooms r
  left join ngame_private.matches m on m.room_id = r.id and m.phase <> 'ended'
  where r.expires_at > instant;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'action', l.action,
    'target_id', l.target_id,
    'details', l.details,
    'created_at', l.created_at
  ) order by l.created_at desc), '[]'::jsonb)
  into recent_logs
  from (select * from ngame_private.admin_audit_logs order by created_at desc limit 25) l;

  select coalesce(jsonb_agg(jsonb_build_object(
    'language', ws.language, 'level', ws.level, 'total', ws.total, 'disabled', ws.disabled
  ) order by ws.language, ws.level), '[]'::jsonb)
  into word_summary
  from (
    select language, level, count(*)::integer as total, count(*) filter (where disabled)::integer as disabled
    from ngame_private.word_assets
    group by language, level
  ) ws;

  return jsonb_build_object(
    'active_rooms', active_rooms,
    'recent_logs', recent_logs,
    'word_summary', word_summary,
    'stats', jsonb_build_object(
      'active_room_count', jsonb_array_length(active_rooms),
      'active_match_count', (select count(*)::integer from ngame_private.matches where phase <> 'ended'),
      'registered_players', (select count(*)::integer from ngame_private.player_names),
      'active_seats', (select count(*)::integer from ngame_private.match_seats where active)
    )
  );
end $$;
