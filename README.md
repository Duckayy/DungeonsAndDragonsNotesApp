# D&D Notes

A personal campaign note-taking web app for Dungeons & Dragons players — built to replace a scattered pile of Google Docs with something organized around campaigns, sessions, and characters.

## Features

- **Campaigns** — create and manage multiple campaigns; everything else (sessions, world, characters) is scoped to whichever campaign you're currently viewing
- **Sessions** — log what happened in each session (title, date, in-game date, summary, tags), sorted newest first, and edit in a side panel with tabs, split view, and autosave
- **Characters** — track PCs and NPCs with status, location, notes and portraits, and find anyone with search and filters
- **World** — nested locations, factions, lore, items, quests and shared party gold
- **Dashboard** — latest session, open quests, recent notes, and search and tags across the campaign
- **Links** — type @ in a note to link a character or place, and see where each note is mentioned
- **Maps** — upload map pictures, pan and zoom, and drop pins that open their location
- **Backup** — export every note to a JSON file and import it back, with a prompt if a note has changed since
- **Persistent storage** — everything is saved to the browser's `localStorage`, so your notes are there when you come back

## Tech Stack

Vanilla HTML, CSS, and JavaScript — no frameworks, no build step, no dependencies. Data persistence goes through a small `storage.js` abstraction layer over `localStorage`, deliberately kept thin so a future move to a real backend (e.g. Supabase or Firebase) is a clean swap rather than a rewrite.

## Getting Started

No installation or build step required. Serve the `dnd-notetaker/` folder with any static file server and open it in a browser:

```bash
cd dnd-notetaker
python -m http.server 8000
```

Then visit `http://localhost:8000/index.html`. (Opening `index.html` directly via `file://` also works, since everything runs client-side.)

## Project Structure

```
dnd-notetaker/
  index.html          Landing / welcome screen
  css/style.css        All styles
  js/
    storage.js          localStorage abstraction (save/load/delete/list)
    campaigns.js         Campaign list logic
    sessions.js          Session notes logic (list, create, delete)
    sessionPanel.js       Session side panel (tabs, split view, autosave)
    backup.js             Export and import all notes
    noteCards.js          Card code shared by characters and world
    links.js              Links between notes and @ mentions
    dashboard.js          Dashboard, search and tags
    characters.js         Character tracker logic
    maps.js               Uploaded maps and pins
    world.js              Locations, factions, lore, items and quests
    nav.js                Shared nav bar / campaign-scoped breadcrumb
  pages/
    campaigns.html
    dashboard.html
    sessions.html
    characters.html
    world.html
    maps.html
  vendor/leaflet/       Map library (Leaflet 1.9.4)
  tests/                Automated tests
  assets/icons/
```

## Online accounts (optional, in progress)

The Supabase backend is built but switched off by default. See `dnd-notetaker/supabase/SETUP.md`.

## Tests

With Node.js installed, no other setup needed:

```bash
cd dnd-notetaker
node --test tests/readiness.test.js
```

## Status

Campaigns, Sessions, Characters, World, Maps, links, and search are functional. Markdown, phone layouts and accessibility are planned next. See `dnd-notetaker/CLAUDE.md` for the detailed development log, data models, and architectural decisions.

## About

A solo project built as both a practical tool and a software engineering portfolio piece.
