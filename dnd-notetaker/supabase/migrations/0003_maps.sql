-- Maps and their pins. Run once, after 0002_world_entries.sql.
-- Each pin is its own row, because Row Level Security hides whole rows. That
-- lets Unit 0d share a map without revealing a secret pin.

create table public.maps (
    id           uuid primary key default gen_random_uuid(),
    owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key   text not null check (legacy_key ~ '^map_[A-Za-z0-9_-]+$'),
    campaign_key text,
    name         text not null,
    -- The picture stored as text. The checks block links to other sites and huge files.
    image        text not null check (image like 'data:image/jpeg;base64,%' and length(image) <= 1000000),
    width        integer not null check (width > 0),
    height       integer not null check (height > 0),
    created_at   timestamptz not null default now(),
    unique (owner_id, legacy_key),
    foreign key (owner_id, campaign_key) references public.campaigns (owner_id, legacy_key)
        on delete set null (campaign_key)
);

create table public.map_pins (
    id           uuid primary key default gen_random_uuid(),
    owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key   text not null check (legacy_key ~ '^pin_[A-Za-z0-9_-]+$'),
    campaign_key text,
    map_key      text not null,
    -- No foreign key: if the location is deleted, the pin stays.
    location_key text not null default '' check (location_key ~ '^(world_[A-Za-z0-9_-]+)?$'),
    label        text not null default '',
    x            double precision not null check (x between 0 and 1), -- fraction of the picture
    y            double precision not null check (y between 0 and 1),
    created_at   timestamptz not null default now(),
    unique (owner_id, legacy_key),
    foreign key (owner_id, campaign_key) references public.campaigns (owner_id, legacy_key)
        on delete set null (campaign_key),
    foreign key (owner_id, map_key) references public.maps (owner_id, legacy_key) on delete cascade
);
create index maps_by_campaign on public.maps (owner_id, campaign_key);
create index map_pins_by_campaign on public.map_pins (owner_id, campaign_key);
create index map_pins_by_map on public.map_pins (owner_id, map_key);

-- Same rule as the other tables: logged-out visitors get nothing, and everyone
-- else only reaches their own rows.
revoke all on public.maps, public.map_pins from anon, authenticated;
grant select, insert, update, delete on public.maps, public.map_pins to authenticated;
alter table public.maps enable row level security;
alter table public.map_pins enable row level security;
create policy "Owners manage their maps" on public.maps
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));
create policy "Owners manage their map pins" on public.map_pins
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));
