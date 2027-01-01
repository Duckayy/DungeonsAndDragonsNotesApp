-- Links between notes, and when each note was last edited. Run once, after
-- 0003_maps.sql. The tables' existing owner-only rules cover these columns too.

-- True when every item looks like one of our note ids.
create function public.are_note_keys(keys text[]) returns boolean
language sql immutable set search_path = '' as $$
    select coalesce(bool_and(key is not null and key ~ '^(session|char|world)_[A-Za-z0-9_-]+$'), true)
    from unnest(keys) as key
$$;

alter table public.sessions
    add column links text[] not null default '{}' check (public.are_note_keys(links)),
    add column updated_at timestamptz;
alter table public.characters
    add column links text[] not null default '{}' check (public.are_note_keys(links)),
    add column updated_at timestamptz,
    -- No foreign key: if the location is deleted, the character keeps its text.
    add column location_key text not null default '' check (location_key ~ '^(world_[A-Za-z0-9_-]+)?$');
alter table public.world_entries
    add column links text[] not null default '{}' check (public.are_note_keys(links)),
    add column updated_at timestamptz;
