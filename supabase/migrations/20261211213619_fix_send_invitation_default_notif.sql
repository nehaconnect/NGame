-- Ensure send_room_invitation defaults notif_invites to true when target user has no player_profiles row yet.
create or replace function public.send_room_invitation(room_id uuid, target_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  actor uuid := auth.uid();
  target_id uuid;
  room_row ngame_private.rooms;
  recent_count integer;
  sender_name text;
  inv_id uuid;
  wants_invites boolean;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into room_row from ngame_private.rooms r where r.id = send_room_invitation.room_id and r.expires_at > now();
  if not found or not exists (select 1 from ngame_private.room_members m where m.room_id = room_row.id and m.user_id = actor) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select count(*) into recent_count from ngame_private.room_invitations ri where ri.from_user_id = actor and ri.created_at > now() - interval '5 minutes';
  if recent_count >= 15 then return jsonb_build_object('error', 'rate_limited'); end if;
  select pn.user_id into target_id from ngame_private.player_names pn where lower(pn.username) = lower(trim(coalesce(target_username, '')));
  if target_id is null or target_id = actor then return jsonb_build_object('error', 'unavailable'); end if;
  select pn.username into sender_name from ngame_private.player_names pn where pn.user_id = actor;

  insert into ngame_private.room_invitations(room_id, from_user_id, to_user_id, status)
  values (room_row.id, actor, target_id, 'pending')
  on conflict (room_id, to_user_id) do update set from_user_id = actor, status = 'pending', created_at = now()
  returning ngame_private.room_invitations.id into inv_id;

  wants_invites := coalesce(
    (select p.notif_invites from ngame_private.player_profiles p where p.user_id = target_id),
    true
  );
  if wants_invites then
    insert into ngame_private.notifications(user_id, type, title, body, link_view, meta)
    values (
      target_id,
      'room_invite',
      'Room Invite from ' || coalesce(sender_name, 'Player'),
      coalesce(sender_name, 'A friend') || ' invited you to join Mix & Match room ' || room_row.code || '.',
      'rooms',
      jsonb_build_object('invitation_id', inv_id, 'room_id', room_row.id, 'room_code', room_row.code, 'from_username', sender_name)
    );
  end if;

  return jsonb_build_object('ok', true, 'invitation_id', inv_id);
end $$;
