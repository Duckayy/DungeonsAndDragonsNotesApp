# DD NoteTaker — Project Context

## What this is
A personal D&D campaign note-taking web app (replacing Google Docs), built by Ashton,
a beginner JS developer. Player-facing first, DM features planned later. Also a resume/
portfolio piece for the STEM Advantage General Scholars program (CS/Software Engineering
track) — so clean, complete phases matter as much as functionality.

## Stack
Vanilla HTML / CSS / JS, no frameworks. Storage: currently localStorage via a `storage.js`
abstraction layer; **migration to Supabase (Postgres + Auth) is approved and in progress**
(see Decisions below) — `storage.js`'s public API is being kept stable specifically so this
swap doesn't require rewriting callers. Multi-page app pattern — each HTML page is its own
screen. Hosting: migrating from GitHub Pages to Netlify or Cloudflare Pages (see Decisions).

## File structure
```
dnd-notetaker/
  index.html        <- landing / dashboard
  css/style.css      <- all styles
  js/
    storage.js        <- async localStorage wrapper + shared helpers
    campaigns.js       <- campaign list
    sessions.js       <- session list and new-session card
    sessionPanel.js    <- side panel shared by sessions, characters and world
    noteCards.js       <- cards, new-note form and delete shared by characters and world
    links.js           <- links between notes, "Mentioned in", @ suggestions
    dashboard.js       <- campaign dashboard, search and tags
    characters.js      <- character list, search, filters, portraits
    world.js           <- locations, factions, lore, items, quests, party gold
    maps.js            <- uploaded maps and pins (Leaflet)
    config.js          <- Supabase URL and key; blank = localStorage only
    supabaseClient.js  <- loads the Supabase library when config is filled in
    auth.js            <- sign up, log in, log out, reset, requireLogin
    authPages.js       <- forms on the login/signup/reset pages
    cloudStorage.js    <- Supabase version of storage, field-to-column mapping
    backup.js          <- export/import all notes as JSON
    nav.js             <- campaign-scoped nav links and breadcrumb
  supabase/            <- SQL migrations and SETUP.md
  _headers             <- security headers for Cloudflare Pages
  tests/
    readiness.test.js  <- run with: node --test tests/readiness.test.js
  pages/
    campaigns.html
    dashboard.html
    sessions.html
    characters.html
    world.html
    maps.html
  vendor/leaflet/      <- Leaflet 1.9.4 minus its source map comment (don't edit)
  assets/icons/
```

## Current status
**Phase 1 — Foundation: COMPLETE**
- `storage.js`: `saveItem`, `loadItem`, `loadItems`, `deleteItem`, `listItems` — working,
  all async (use `await`).
- `index.html` welcome page, `style.css` dark fantasy tavern palette, skeleton pages for
  sessions/characters/world — all confirmed working in browser.

**Phase 2 — Session Notes: COMPLETE**
- `renderSessions()` in `sessions.js` — confirmed working.
- `sessions.html` and `sessions-new.html` — structured.
- New-session form handler — approach established: `event.preventDefault()`, title
  defaults to `"Untitled Session"` if blank, tags parsed via
  `.split(",").map(s => s.trim())`.
- **Campaigns layer above sessions (built):**
  - Campaign list lives on a **new `campaigns.html`** page (index.html becomes a
    simple home/welcome screen).
  - Current campaign is tracked via **URL query param**:
    `sessions.html?campaign=camp_123` (shareable, refresh-safe — not localStorage).
  - Clicking a campaign shows its sessions with **summary always expanded**.
  - Nav bar changes depending on whether a campaign is selected.
  - **Session Detail Panel (built):** double-clicking a saved session card opens it in
    a resizable side panel (drawer from the right) instead of inline-editing the card.
    All fields (title, date, inGameDate, summary, tags) are editable there, with
    auto-save (1.5s debounce, no Save button). Opening more sessions adds tabs to the
    panel; dragging a tab to a boundary drop zone splits it into its own side-by-side
    pane (capped at 3 panes). Open/split state is reflected in the URL (`open=`/`split=`
    params), mirroring the `?campaign=` pattern. Delete moved to a hover-only button on
    the list card, with an inline (not popup) Confirm/Cancel — no more
    `window.confirm()`. See `js/sessionPanel.js` and
    `aidlc-docs/construction/session-detail-panel/` for the full design/business rules.
  - Home button and clicking a campaign both route to the campaign page.
  - The old "double-click-to-edit inline on the card" interaction is retired for saved
    cards. The "+ Create New Session" draft-card flow (`addNewSessionCard` /
    `attachDraftSessionCardListeners` / `.edit-fields`) is unrelated and still works the
    same way — it wasn't touched by the panel feature.

**Unit R — Readiness: COMPLETE** — backup export/import, newest-first sorting, tags on
session cards, viewport tags, escaped campaign name in the nav.

**Unit 0a (Supabase and auth): framework built, switched off** until `js/config.js` is
filled in (`supabase/SETUP.md`). Keep it off for real notes until 0b and 0e are done. The full build
order and feature list is `aidlc-docs/inception/plans/full-app-feature-plan.md`.

**Unit 3 (Characters): COMPLETE**: all fields below, search,
type and status filters, portraits, side panel editing, inline delete.

**Unit 4a (World entries): COMPLETE**: nested locations, factions, lore, items, quests, party gold.

**Unit 4b (Maps): COMPLETE** except per-pin visibility, which waits for sharing (Unit 0d).

**Unit 5a (Links and search): COMPLETE**: links, @ mentions, dashboard, search, tags.

**Not started:** Unit 5b (writing and polish).

## Data models (from project roadmap)

Sessions, characters and world entries also have:
```js
links: ["char_..."],      // ids of notes this one links to, missing if none
updatedAt: 1715000000000  // last edit in the side panel, missing if never edited
```

Session:
```js
{
  id: "session_1715000000000",
  title: "The Mines of Kharduun",
  date: "2025-03-01",
  inGameDate: "14th of Mirtul",       // optional
  summary: "We explored the abandoned dwarven mine...",
  tags: ["combat", "loot", "Kharduun"],
  createdAt: 1715000000000,
  campaignId: "camp_..."               // NEW — needed for campaigns feature
}
```

Campaign (new, not yet formalized — propose fields, confirm with Ashton before building):
```js
{
  id: "camp_1715000000000",
  name: "The Sunken Citadel Saga",
  createdAt: 1715000000000
}
```

Character (built; `type` is missing on characters made before Unit 3):
```js
{
  id: "char_1715000000000",
  name: "Theron Ashvale",
  type: "NPC",              // "PC" or "NPC"
  race: "Half-Elf",
  class: "Ranger",          // nullable for NPCs
  location: "Silverymoon",
  status: "alive",          // alive | dead | missing | unknown
  description: "...",
  notes: "...",
  tags: ["ally", "quest-giver"],
  portrait: "data:image/jpeg;base64,...", // 240px square, "" if none
  locationId: "world_...",  // the location `location` refers to, "" if it's just text
  createdAt: 1715000000000
}
```

World entry (built, `js/world.js`). Locations, factions, lore, items and quests all use it:
```js
{
  id: "world_1715000000000",
  campaignId: "campaign_...",
  kind: "location",         // location | faction | lore | item | quest
  name: "The Sunken Citadel",
  description: "...",
  notes: "...",
  tags: ["dangerous", "undead"],
  createdAt: 1715000000000,
  // locations only
  type: "dungeon",          // city | dungeon | region | tavern | wilderness | other
  parentId: "world_...",    // "" at the top level
  // items only
  holder: "Theron", quantity: "2", foundAt: "Kharduun",
  // quests only
  status: "open",           // open | completed | failed
  giver: "Mira", reward: "500 gp"
}
```
Shared party gold is `partyGold` (text) on the campaign.

Map and pin (built, `js/maps.js`):
```js
{
  id: "map_1715000000000", campaignId: "campaign_...", name: "Sword Coast",
  image: "data:image/jpeg;base64,...", // up to 2000px and about 1 MB
  width: 2000, height: 1333, createdAt: 1715000000000
}
{
  id: "pin_1715000000000", campaignId: "campaign_...", mapId: "map_...",
  locationId: "world_...",  // "" if the pin only has a label
  label: "",                // shown instead of the location's name if filled in
  x: 0.25, y: 0.5,          // fractions of the picture, from the top left
  createdAt: 1715000000000
}
```

## Decisions
One line per architecture/design decision, appended as they happen — no timestamps,
no ceremony. Check here before re-deciding something already settled.
- Campaigns feature: current campaign tracked via URL query param
  (`sessions.html?campaign=camp_123`), not localStorage — shareable and refresh-safe.
- Campaign list lives on a new `campaigns.html` page; `index.html` becomes a simple
  home/welcome screen.
- AI-DLC workflow configured for this project: rule details at
  `../aidlc-rules/aws-aidlc-rule-details/`, state/audit at `aidlc-docs/`. Extensions:
  Security Baseline off, Resiliency Baseline off, Property-Based Testing partial
  (pure functions/data round-trips only) — solo hobby/portfolio project, no cloud
  backend yet. Solo-developer team model; adaptive depth left at framework default.
  See `aidlc-docs/aidlc-state.md` for full rationale.
- Session detail panel replaces double-click-to-edit-inline for saved session cards.
  Panel state (open sessions + split layout) lives in URL query params, not
  localStorage — no `storage.js` schema changes. Split view capped at 3 panes; drag-to-
  split drop zones sit at pane boundaries. Autosave debounce is 1.5s. `panes[0]` is
  always the multi-tab "main" pane; every other pane is single-tab (created only by
  dragging a tab out) — new sessions always join `panes[0]`.
- Delete confirmation is inline on the card (swap to "Delete this session? Confirm/
  Cancel"), never a popup/`window.confirm()` — applies to the session list; the "+
  Create New Session" draft flow's old `.edit-fields`-based Save/Cancel/Delete pattern
  is untouched and still shared with campaign/character cards.
- Full-stack pivot approved (2026-09-22): backend moves from localStorage to Supabase
  (Postgres + Auth), with multi-user accounts (DM full edit, invited players view-only
  per explicitly-opted-in page — hidden by default), plus each player's own personal
  notes (full read/write, isolated from DM notes and other players), in-app revision
  history (not git), and full replacement of localStorage (no offline fallback for now).
  Sequenced as a new Phase 0 (5 sub-units) before Character Tracker/World-Building. See
  `aidlc-docs/inception/requirements/project-roadmap-requirements.md` and
  `aidlc-docs/inception/plans/execution-plan.md` for full detail.
- **Hosting changed from GitHub Pages to Netlify or Cloudflare Pages** (decided during
  Unit 0a NFR Requirements, 2026-09-22): GitHub Pages cannot set the custom HTTP response
  headers (CSP, HSTS, X-Frame-Options, etc.) required once the Security Baseline
  extension was enabled for the full-stack pivot. Both alternatives are free and deploy
  directly from this GitHub repo, so no other tooling changes.
- Security Baseline extension enabled starting with Unit 0a (was off; the earlier "no
  auth/cloud infra yet" rationale no longer applies once Supabase Auth exists). See
  `aidlc-docs/aidlc-state.md` Extension Configuration and
  `aidlc-docs/construction/0a-supabase-auth/nfr-requirements/` for compliance detail.
- Full app feature plan approved (2026-12-30): adds Units R, 6 (launch) and 7 (DM tools)
  and moves 0e ahead of 0c. See `aidlc-docs/inception/plans/full-app-feature-plan.md`.
- `storage.js` is async everywhere, even on localStorage. Lists use `loadItems(prefix)`,
  not `listItems` plus `loadItem` in a loop, so Supabase can answer in one request.
- One switch picks the storage: blank `js/config.js` means localStorage, filled in means
  Supabase for all notes. Never a mix of the two.
- Sessions and characters link to campaigns by `(owner_id, campaign_key)`, so a note can
  only join its owner's campaign. A new field needs a column plus a line in `CLOUD_TABLES`.
- Characters hold story details only: no level, HP, AC or ability scores (Decision 4).
- The side panel is reused by setting `SessionPanel.noteType` (see `characters.js`), not by
  copying it. Load `sessionPanel.js` before the page's own script.
- All world entries share one id prefix (`world_`) and one table, told apart by `kind`. This
  replaces the planned `loc_` ids. Quests and party inventory are in 1.0 (Decision 5).
- Links are a list of ids on one note and are shown on both. Note text stays plain, so
  "@Theron" in the text is not itself a link.
- A character's `location` text matching a location's name also saves its `locationId`.
- The dashboard is its own page per campaign. Clicking a campaign still opens its sessions.
- Maps have their own page. Each pin is its own note, so Unit 0d can hide single pins.
- Leaflet is stored in `vendor/`, not loaded from a CDN: it works offline and the security
  headers stay strict.
- Map pictures are saved as text like portraits. About 4 or 5 large ones fit in a browser.
- Portraits are shrunk to 240px and saved as text inside the character, so backups include them.
- Backup import never deletes notes. If a note differs from the backup, the user chooses
  which version to keep.

## Bugs already hit and resolved (don't reintroduce)
- `window.onload` conflict between `app.js` and `sessions.js` — each page should only
  load the scripts it needs.
- Redrawing the session list wiped a half-written new session. `renderSessions()` now
  keeps the unsaved card.
- `forEach` doesn't wait for `await`. Use `for...of` when saving in a loop.
- `listItems()` returns **keys**, not objects — use `loadItems(prefix)` to get
  the actual data.
- Duplicate `const` declarations inside loops.
- Session panel labels sit beside their inputs, other pages' labels wrap them. Don't assume
  `input.closest("label")` finds something.

## Gotchas to watch for going forward
Event listener timing, closures/scope, async/await, DOM-not-loaded errors — flag these
proactively when relevant to a change.

## How to work with Ashton on this project
- Give full working code directly (not just hints/API references) — Ashton wants
  finished work for a resume portfolio. Always comment code line-by-line or by section
  so it stays a learning tool.
- Don't make key design/architecture decisions unilaterally. If a real decision point
  comes up (structure, naming, approach), ask first. Otherwise just write the code.
- Default to the simpler approach unless Ashton asks for the more robust one.
- Don't over-plan upfront — point to a working base and let Ashton iterate.
- If clarifying stalls, ask Ashton to paste the actual current code rather than
  reasoning from description alone.
- Explain bugs conceptually (why it broke), not just the fix.
- Always name the specific file and function a change belongs in.
- Keep responses concise — no padding or preamble.
- Don't flag re-asked questions.
- If Ashton labels something a "syntax question," just answer directly, no Socratic
  back-and-forth.
- Principle underlying the whole project: MVP-first (localStorage → backend later) is
  intentional architecture, not a shortcut — finishing phases cleanly beats an ambitious
  incomplete rewrite, especially for scholarship/resume credibility.
- Maintain the **Decisions** section above — append a one-line entry whenever an
  architecture/design decision gets made, so it's never re-litigated in a later session.
- Before writing code that touches 2+ files, state a one-line heads-up on which
  files/functions will be touched, so Ashton can redirect before generation.
