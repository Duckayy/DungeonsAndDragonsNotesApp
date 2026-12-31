-- World entries (locations, factions, lore, items, quests) and party gold.
-- Run once, after 0001_core_tables.sql. See supabase/SETUP.md.

create table public.world_entries (
    id            uuid primary key default gen_random_uuid(),
    owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key    text not null check (legacy_key ~ '^world_[A-Za-z0-9_-]+$'),
    campaign_key  text,
    kind          text not null check (kind in ('location', 'faction', 'lore', 'item', 'quest')),
    name          text not null,

    -- Locations. No foreign key on parent_key: if the parent is deleted, the
    -- app shows this location at the top level.
    location_type text check (location_type in ('city', 'dungeon', 'region', 'tavern', 'wilderness', 'other')),
    parent_key    text not null default '' check (parent_key ~ '^(world_[A-Za-z0-9_-]+)?$'),

    -- Items
    holder        text not null default '',
    quantity      text not null default '',
    found_at      text not null default '',

    -- Quests
    quest_status  text check (quest_status in ('open', 'completed', 'failed')),
    giver         text not null default '',
    reward        text not null default '',

    description   text not null default '',
    notes         text not null default '',
    tags          text[] not null default '{}',
    created_at    timestamptz not null default now(),
    unique (owner_id, legacy_key),
    foreign key (owner_id, campaign_key) references public.campaigns (owner_id, legacy_key)
        on delete set null (campaign_key)
);
create index world_entries_by_campaign on public.world_entries (owner_id, campaign_key);

alter table public.campaigns add column party_gold text not null default '';

-- Same rule as the other tables: logged-out visitors get nothing, and everyone
-- else only reaches their own rows.
revoke all on public.world_entries from anon, authenticated;
grant select, insert, update, delete on public.world_entries to authenticated;
alter table public.world_entries enable row level security;
create policy "Owners manage their world entries" on public.world_entries
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));
