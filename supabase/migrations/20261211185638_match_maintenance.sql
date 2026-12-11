-- A scheduler may call this only after lifecycle and retention policies are
-- verified. It touches at most 100 due matches per invocation by default.
create function ngame_private.sweep_due_matches(batch_size integer default 100) returns integer
language plpgsql security definer set search_path = '' as $$
declare item record; processed integer:=0; instant timestamptz:=clock_timestamp();
begin
  if batch_size is null or batch_size < 1 or batch_size > 100 then raise exception 'Invalid batch size'; end if;
  for item in
    select m.id from ngame_private.matches m
    where m.phase <> 'ended' and (
      m.created_at <= instant - interval '2 hours'
      or exists (select 1 from ngame_private.match_seats s where s.match_id=m.id and s.active and s.last_seen <= instant - interval '60 seconds')
      or exists (select 1 from ngame_private.match_rounds r where r.match_id=m.id and r.phase='playing' and r.answer_deadline <= instant)
      or not exists (select 1 from ngame_private.match_seats s where s.match_id=m.id and s.last_seen > instant - interval '5 minutes')
    ) order by m.created_at, m.id limit batch_size
  loop
    begin
      perform ngame_private.sweep_match(item.id);
      processed:=processed+1;
    exception when others then
      raise warning 'NGame maintenance could not process match %', item.id;
    end;
  end loop;
  return processed;
end $$;
revoke all on function ngame_private.sweep_due_matches(integer) from public, anon, authenticated;
