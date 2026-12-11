-- Permanent, case-insensitively unique player usernames.
create table ngame_private.player_names (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_-]{3,24}$'),
  created_at timestamptz not null default now()
);
create unique index player_names_username_unique on ngame_private.player_names (lower(username));
alter table ngame_private.player_names enable row level security;
revoke all on ngame_private.player_names from public, anon, authenticated;

create function public.get_my_username() returns text
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  select username into result from ngame_private.player_names where user_id = actor;
  return result;
end $$;

create function public.claim_username(desired_username text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); existing text;
begin
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Authentication required' using errcode = '42501'; end if;
  if desired_username is null or desired_username !~ '^[A-Za-z0-9_-]{3,24}$' then return jsonb_build_object('error', 'invalid'); end if;
  select username into existing from ngame_private.player_names where user_id = actor;
  if existing is not null then return jsonb_build_object('username', existing); end if;
  begin
    insert into ngame_private.player_names(user_id, username) values (actor, desired_username);
  exception when unique_violation then
    select username into existing from ngame_private.player_names where user_id = actor;
    if existing is not null then return jsonb_build_object('username', existing); end if;
    return jsonb_build_object('error', 'unavailable');
  end;
  return jsonb_build_object('username', desired_username);
end $$;

revoke all on function public.get_my_username() from public, anon, authenticated;
revoke all on function public.claim_username(text) from public, anon, authenticated;
grant execute on function public.get_my_username() to authenticated;
grant execute on function public.claim_username(text) to authenticated;
