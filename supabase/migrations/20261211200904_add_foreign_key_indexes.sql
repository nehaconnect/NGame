-- Cover all foreign keys in ngame_private for delete/join performance.
create index if not exists admin_audit_logs_admin_id_idx
  on ngame_private.admin_audit_logs (admin_id, created_at desc);

create index if not exists answer_queue_user_id_idx
  on ngame_private.answer_queue (user_id);

create index if not exists match_used_words_word_id_idx
  on ngame_private.match_used_words (word_id);

create index if not exists matches_host_id_idx
  on ngame_private.matches (host_id);

create index if not exists matches_winner_id_idx
  on ngame_private.matches (winner_id);

create index if not exists room_invitations_from_user_id_idx
  on ngame_private.room_invitations (from_user_id);

create index if not exists room_invitations_to_user_id_idx
  on ngame_private.room_invitations (to_user_id, created_at desc);

create index if not exists room_members_user_id_idx
  on ngame_private.room_members (user_id);

create index if not exists rooms_host_id_idx
  on ngame_private.rooms (host_id);

create index if not exists solo_matches_user_id_idx
  on ngame_private.solo_matches (user_id, created_at desc);
