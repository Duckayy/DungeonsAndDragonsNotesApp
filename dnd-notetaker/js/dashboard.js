// Campaign dashboard: the latest session, open quests, recently edited notes,
// plus search and tags across the whole campaign.

const RECENT_NOTE_COUNT = 5;
const SNIPPET_LENGTH = 140;

let dashboardNotes = []; // sessions, characters and world entries
let mapsPromise = null;  // maps are big, so they're only loaded for a search
let latestDashboardDraw = 0;

// ---- Picking notes ----

// Everything in a note that search looks through.
function getSearchTexts(note, notes){
    const location = note.id.startsWith("char_") ? getCharacterLocation(note, getLocations(notes)) : null;
    return [
        getNoteName(note), getNoteKind(note), note.date, note.inGameDate, note.type, note.status,
        note.race, note.class, location ? location.name : note.location,
        note.holder, note.foundAt, note.giver, note.reward,
        note.summary, note.description, note.notes, ...(note.tags || [])
    ];
}

function getLocations(notes){
    return notes.filter(note => note.kind === "location");
}

function hasTag(note, tag){
    return (note.tags || []).some(other => other.toLowerCase() === tag.toLowerCase());
}

// Every tag with how many notes use it, most used first. "Ally" and "ally"
// are counted together under whichever spelling came first.
function countTags(notes){
    const counts = new Map();
    notes.forEach(note => {
        // A Set, so a note with the same tag twice only counts once.
        const ownTags = new Map((note.tags || []).map(tag => [tag.toLowerCase(), tag]));
        ownTags.forEach((tag, key) => {
            const entry = counts.get(key) || { tag, count: 0 };
            entry.count++;
            counts.set(key, entry);
        });
    });
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

function getRecentNotes(notes){
    const lastChange = note => note.updatedAt || note.createdAt || 0;
    return [...notes].sort((a, b) => lastChange(b) - lastChange(a)).slice(0, RECENT_NOTE_COUNT);
}

// A short piece of the note's text, starting near the first searched word.
function getSnippet(note, search){
    const text = [note.summary, note.description, note.notes].filter(Boolean).join(" ").replace(/\s+/g, " ");
    const word = search.trim().split(/\s+/)[0].toLowerCase();
    const found = word ? text.toLowerCase().indexOf(word) : -1;
    const start = Math.max(0, found - 40);
    const piece = text.slice(start, start + SNIPPET_LENGTH);
    return (start > 0 ? "..." : "") + piece + (start + SNIPPET_LENGTH < text.length ? "..." : "");
}

// ---- Drawing ----

function getSearchFromUrl(){
    const params = new URLSearchParams(window.location.search);
    return { search: params.get("q") || "", tag: params.get("tag") || "" };
}

// The search and tag live in the URL, so Back returns to the same results.
function setSearchInUrl({ search, tag }){
    const params = new URLSearchParams(window.location.search);
    search ? params.set("q", search) : params.delete("q");
    tag ? params.set("tag", tag) : params.delete("tag");
    history.replaceState(null, "", window.location.pathname + "?" + params.toString());
}

function buildNoteListHTML(notes, buildExtraHTML = () => ""){
    return `<ul class="note-list">${notes.map(note =>
        `<li>${buildNoteLinkHTML(note)}${buildExtraHTML(note)}</li>`).join("")}</ul>`;
}

function buildOverviewHTML(notes){
    const latest = notes.filter(note => note.id.startsWith("session_")).sort(compareSessionsNewestFirst)[0];
    const quests = notes.filter(note => note.kind === "quest" && note.status === "open").sort(compareByName);

    return `
        <section>
            <h2>Latest session</h2>
            ${latest ? `<h3>${buildNoteLinkHTML(latest)}</h3>
                ${buildLineHTML("", latest.date)}
                ${buildLineHTML("field-description", latest.summary)}` : "<p>No sessions yet.</p>"}
        </section>
        <section>
            <h2>Open quests</h2>
            ${quests.length ? buildNoteListHTML(quests, quest => buildLineHTML("", quest.reward && "Reward: " + quest.reward)) : "<p>No open quests.</p>"}
        </section>
        <section>
            <h2>Recently edited</h2>
            ${notes.length ? buildNoteListHTML(getRecentNotes(notes)) : "<p>Nothing here yet.</p>"}
        </section>`;
}

async function drawDashboard(){
    const { search, tag } = getSearchFromUrl();
    const isSearching = search.trim() !== "" || tag !== "";
    const drawId = ++latestDashboardDraw;

    document.getElementById("dashboard-tags").innerHTML = countTags(dashboardNotes).map(({ tag: name, count }) => {
        const isActive = name.toLowerCase() === tag.toLowerCase();
        return `<button type="button" class="tag-pill" data-tag="${escapeHtml(name)}" aria-pressed="${isActive}">${escapeHtml(name)} (${count})</button>`;
    }).join("");

    if (!isSearching){
        document.getElementById("dashboard-content").innerHTML = buildOverviewHTML(dashboardNotes);
        return;
    }

    let maps;
    try {
        maps = await loadDashboardMaps();
    } catch (error) {
        if (drawId !== latestDashboardDraw) return;
        document.getElementById("dashboard-content").innerHTML = "<p>Couldn't load the results. Try searching again.</p>";
        return;
    }
    if (drawId !== latestDashboardDraw) return; // the search changed while maps were loading
    const results = [...dashboardNotes, ...maps]
        .filter(note => !tag || hasTag(note, tag))
        .filter(note => matchesSearch(search, getSearchTexts(note, dashboardNotes)));

    const title = tag ? `Notes tagged "${tag}"` : "Results";
    document.getElementById("dashboard-content").innerHTML = `
        <section>
            <h2>${escapeHtml(title)} (${results.length})</h2>
            ${results.length
                ? buildNoteListHTML(results, note => buildLineHTML("", getSnippet(note, search)))
                : "<p>Nothing matches.</p>"}
        </section>`;
}

function loadDashboardMaps(){
    const campaignId = getCampaignIdFromUrl();
    // Saving the promise means typing quickly still only loads them once.
    mapsPromise ||= loadItems("map_")
        .then(maps => maps.filter(map => map.campaignId === campaignId))
        .catch(error => {
            mapsPromise = null; // don't keep a failure, so the next search tries again
            throw error;
        });
    return mapsPromise;
}

// ---- Page setup ----

window.addEventListener("load", async function(){
    if (!getCampaignIdFromUrl()){
        document.getElementById("dashboard-content").innerHTML =
            `<p>Select a campaign to view its dashboard. <a href="campaigns.html">Go to Campaigns</a></p>`;
        return; // the search box starts hidden, so it stays hidden
    }

    const searchBox = document.getElementById("dashboard-search");
    searchBox.value = getSearchFromUrl().search;
    searchBox.addEventListener("input", () => {
        setSearchInUrl({ ...getSearchFromUrl(), search: searchBox.value });
        drawDashboard();
    });

    // One listener for all tags. Clicking the active tag turns it off.
    document.getElementById("dashboard-tags").addEventListener("click", (event) => {
        const button = event.target.closest("[data-tag]");
        if (!button) return;
        const current = getSearchFromUrl();
        const isActive = button.dataset.tag.toLowerCase() === current.tag.toLowerCase();
        setSearchInUrl({ ...current, tag: isActive ? "" : button.dataset.tag });
        drawDashboard();
        // The buttons were just rebuilt, so give the same one the keyboard focus back.
        [...document.querySelectorAll("#dashboard-tags [data-tag]")]
            .find(other => other.dataset.tag === button.dataset.tag).focus();
    });

    await refreshLinkableNotes();
    dashboardNotes = linkableNotes;
    document.getElementById("dashboard-controls").hidden = false;
    await drawDashboard();
});
