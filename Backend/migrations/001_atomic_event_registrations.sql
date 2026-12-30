-- CampusConnect registration operations for the existing Supabase schema:
-- events(id, title, capacity, organizer_id, status)
-- registrations(id, event_id, user_id, created_at)
-- users(id, email, role)
-- Run this script once in Supabase SQL Editor.

create or replace function public.register_for_event(p_user_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_event public.events%rowtype;
  registration_row public.registrations%rowtype;
  attendee_count bigint;
begin
  -- Serialize requests for this event so two callers cannot take the last seat.
  select * into current_event from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found' using errcode = 'P0001'; end if;
  if lower(coalesce(current_event.status::text, 'open')) in ('closed', 'completed', 'cancelled') then
    raise exception 'Registration is closed for this event' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.registrations
    where user_id = p_user_id and event_id = p_event_id
  ) then
    raise exception 'User is already registered for this event' using errcode = '23505';
  end if;
  select count(*) into attendee_count
    from public.registrations where event_id = p_event_id;
  if attendee_count >= current_event.capacity then
    raise exception 'This event is full' using errcode = 'P0001';
  end if;
  insert into public.registrations (user_id, event_id)
    values (p_user_id, p_event_id) returning * into registration_row;
  return to_jsonb(registration_row);
end;
$$;

create or replace function public.unregister_from_event(p_user_id uuid, p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform 1 from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found' using errcode = 'P0001'; end if;
  delete from public.registrations where user_id = p_user_id and event_id = p_event_id;
  return found;
end;
$$;

create or replace function public.update_event_fields(p_event_id uuid, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_event public.events%rowtype;
  updated_event public.events%rowtype;
  attendee_count bigint;
begin
  select * into current_event from public.events where id = p_event_id for update;
  if not found then return null; end if;
  if p_fields ? 'capacity' then
    select count(*) into attendee_count from public.registrations where event_id = p_event_id;
    if (p_fields->>'capacity')::integer < attendee_count then
      raise exception 'Capacity cannot be lower than current registrations' using errcode = 'P0001';
    end if;
  end if;
  update public.events set
    title = coalesce(p_fields->>'title', title),
    capacity = coalesce((p_fields->>'capacity')::integer, capacity),
    status = coalesce(p_fields->>'status', status)
  where id = p_event_id returning * into updated_event;
  return to_jsonb(updated_event);
end;
$$;

create or replace function public.delete_event_with_registrations(p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform 1 from public.events where id = p_event_id for update;
  if not found then return false; end if;
  delete from public.registrations where event_id = p_event_id;
  delete from public.events where id = p_event_id;
  return true;
end;
$$;

grant execute on function public.register_for_event(uuid, uuid) to anon, authenticated;
grant execute on function public.unregister_from_event(uuid, uuid) to anon, authenticated;
grant execute on function public.update_event_fields(uuid, jsonb) to anon, authenticated;
grant execute on function public.delete_event_with_registrations(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
