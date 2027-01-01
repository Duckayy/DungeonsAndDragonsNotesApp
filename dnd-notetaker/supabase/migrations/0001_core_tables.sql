-- Core tables: campaigns, sessions, characters, and campaign membership.
-- Run once in the Supabase dashboard (SQL Editor). See supabase/SETUP.md.
--
-- Row Level Security (RLS) means Postgres itself checks every request. Even if
-- our JavaScript has a bug, or someone skips it, they can only reach rows the
-- policies below allow. auth.uid() is the logged-in user's id.

-- ---- Tables ----

create table public.campaigns (
    id          uuid primary key default gen_random_uuid(),
    owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key  text not null check (legacy_key ~ '^campaign_[A-Za-z0-9_-]+$'), -- the id our JavaScript uses
    name        text not null,
    description text not null default '',
    created_at  timestamptz not null default now(),
    -- Unique per owner, because every older install can have "campaign_default".
    unique (owner_id, legacy_key)
);

create table public.sessions (
    id           uuid primary key default gen_random_uuid(),
    owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key   text not null check (legacy_key ~ '^session_[A-Za-z0-9_-]+$'),
    campaign_key text,
    title        text not null,
    session_date date,
    in_game_date text not null default '',
    summary      text not null default '',
    tags         text[] not null default '{}',
    created_at   timestamptz not null default now(),
    unique (owner_id, legacy_key),
    -- Matching on owner_id too means a session can only join its owner's campaign.
    -- Deleting a campaign keeps its sessions, as the app does today.
    foreign key (owner_id, campaign_key) references public.campaigns (owner_id, legacy_key)
        on delete set null (campaign_key)
);

create table public.characters (
    id           uuid primary key default gen_random_uuid(),
    owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
    legacy_key   text not null check (legacy_key ~ '^char_[A-Za-z0-9_-]+$'),
    campaign_key text,
    name         text not null,
    type         text check (type in ('PC', 'NPC')), -- empty for characters made before types existed
    race         text not null default '',
    class        text not null default '',
    location     text not null default '',
    status       text not null default 'unknown' check (status in ('alive', 'dead', 'missing', 'unknown')),
    notes        text not null default '',
    -- A small picture stored as text. The checks block links to other sites and huge files.
    portrait     text not null default ''
        check (portrait = '' or (portrait like 'data:image/jpeg;base64,%' and length(portrait) <= 200000)),
    description  text not null default '',
    tags         text[] not null default '{}',
    created_at   timestamptz not null default now(),
    unique (owner_id, legacy_key),
    foreign key (owner_id, campaign_key) references public.campaigns (owner_id, legacy_key)
        on delete set null (campaign_key)
);

create table public.campaign_members (
    id          uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.campaigns (id) on delete cascade,
    email       text not null,
    user_id     uuid references auth.users (id) on delete cascade, -- empty until the invite is accepted
    role        text not null default 'player' check (role in ('owner', 'player')),
    status      text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
    created_at  timestamptz not null default now(),
    check (status <> 'active' or user_id is not null)
);

-- One live invite per email per campaign. Revoked rows don't count.
create unique index campaign_members_one_per_email
    on public.campaign_members (campaign_id, lower(email)) where status <> 'revoked';

-- Makes loading one campaign's notes fast.
create index sessions_by_campaign on public.sessions (owner_id, campaign_key);
create index characters_by_campaign on public.characters (owner_id, campaign_key);

-- ---- Permissions ----

-- Logged-out visitors ("anon") get nothing at all.
revoke all on public.campaigns, public.sessions, public.characters, public.campaign_members
    from anon, authenticated;
grant select, insert, update, delete on public.campaigns, public.sessions, public.characters
    to authenticated;
-- On an invite, only the status can be edited (used for revoking).
grant select, insert, delete on public.campaign_members to authenticated;
grant update (status) on public.campaign_members to authenticated;

alter table public.campaigns enable row level security;
alter table public.sessions enable row level security;
alter table public.characters enable row level security;
alter table public.campaign_members enable row level security;

-- "using" decides which existing rows you can reach.
-- "with check" decides what a row is allowed to look like after you save it.
create policy "Owners manage their campaigns" on public.campaigns
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));

create policy "Owners manage their sessions" on public.sessions
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));

create policy "Owners manage their characters" on public.characters
    for all to authenticated
    using (owner_id = (select auth.uid()))
    with check (owner_id = (select auth.uid()));

create policy "Owners see their campaign's members" on public.campaign_members
    for select to authenticated
    using (exists (select 1 from public.campaigns c
                   where c.id = campaign_id and c.owner_id = (select auth.uid())));

-- New invites must start as pending, so an owner can't add someone without them joining.
create policy "Owners invite players" on public.campaign_members
    for insert to authenticated
    with check (role = 'player' and status = 'pending' and user_id is null
                and exists (select 1 from public.campaigns c
                            where c.id = campaign_id and c.owner_id = (select auth.uid())));

create policy "Owners revoke players" on public.campaign_members
    for update to authenticated
    using (exists (select 1 from public.campaigns c
                   where c.id = campaign_id and c.owner_id = (select auth.uid())))
    with check (status = 'revoked');

create policy "Owners remove members" on public.campaign_members
    for delete to authenticated
    using (exists (select 1 from public.campaigns c
                   where c.id = campaign_id and c.owner_id = (select auth.uid())));

-- Players can't read campaigns or shared notes yet. Unit 0d adds those policies.

-- ---- Accepting invites ----

-- "security definer" lets this function update invites the caller can't edit
-- directly. It is safe because it takes no input: the email comes from the
-- caller's own account, and only counts once they've confirmed they own it.
create function public.accept_pending_invites()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    accepted integer;
begin
    update public.campaign_members m
    set user_id = u.id, status = 'active'
    from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and lower(m.email) = lower(u.email)
      and m.status = 'pending';
    get diagnostics accepted = row_count;
    return accepted;
end;
$$;

revoke execute on function public.accept_pending_invites() from public, anon;
grant execute on function public.accept_pending_invites() to authenticated;
