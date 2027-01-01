// World page: locations, factions, lore, items and quests. They're all saved
// the same way ("world_..." notes), and "kind" says which one each is.
// Rules WR1-WR11: aidlc-docs/construction/4a-world/functional-design/

// The words shown for each kind. The order here is the order of the tabs.
const WORLD_KIND_LABELS = {
    location: { one: "Location", many: "Locations" },
    faction: { one: "Faction", many: "Factions" },
    lore: { one: "Lore", many: "Lore" },
    item: { one: "Item", many: "Items" },
    quest: { one: "Quest", many: "Quests" }
};

let worldEntries = [];    // every world entry in this campaign
let worldCharacters = []; // used for "who is here" and for name suggestions
let latestWorldRender = 0;

// ---- Location tree ----

// Puts locations in tree order: each one is followed by everything inside it.
// Gives back [{ entry, depth }], where depth 0 is the top level.
function buildLocationTree(locations){
    const ids = new Set(locations.map(location => location.id));
    const placed = new Set();
    const tree = [];

    const place = (location, depth) => {
        if (placed.has(location.id)) return; // already shown: stops endless loops
        placed.add(location.id);
        tree.push({ entry: location, depth });
        locations.filter(other => other.parentId === location.id)
            .forEach(child => place(child, depth + 1));
    };

    // Start from places with no parent, or whose parent was deleted.
    locations.filter(location => !ids.has(location.parentId)).forEach(location => place(location, 0));
    // Anything left is part of a loop (A in B in A). Show it anyway.
    locations.forEach(location => place(location, 0));
    return tree;
}

// The ids of a location and everything inside it. None of these can be its
// parent, or the location would end up inside itself.
function getLocationAndInsideIds(locationId, locations){
    const ids = new Set([locationId]);
    let sizeBefore;
    do { // each pass goes one level deeper, until a pass finds nothing new
        sizeBefore = ids.size;
        locations.forEach(location => {
            if (location.parentId && ids.has(location.parentId)) ids.add(location.id);
        });
    } while (ids.size > sizeBefore);
    return ids;
}

// "Sword Coast > Waterdeep" for a tavern in Waterdeep. Blank at the top level.
function getLocationPath(location, locations){
    const names = [];
    const visited = new Set([location.id]);
    let parent = locations.find(other => other.id === location.parentId);
    while (parent && !visited.has(parent.id)){
        visited.add(parent.id);
        names.unshift(parent.name);
        parent = locations.find(other => other.id === parent.parentId);
    }
    return names.join(" > ");
}

// ---- Sorting and searching ----

// Open quests first, then completed, then failed. By name within each group.
function compareWorldEntries(a, b){
    const statusOrder = entry => Math.max(0, QUEST_STATUSES.indexOf(entry.status));
    return statusOrder(a) - statusOrder(b) || compareByName(a, b);
}

function matchesWorldSearch(entry, search){
    return matchesSearch(search, [
        entry.name, entry.type, entry.status, entry.holder, entry.foundAt, entry.giver,
        entry.reward, entry.description, entry.notes, ...(entry.tags || [])
    ]);
}

// ---- The list ----

// The open tab is in the URL, so refreshing or sharing the link keeps it.
function getCurrentWorldKind(){
    const tab = new URLSearchParams(window.location.search).get("tab");
    return WORLD_KINDS.includes(tab) ? tab : "location";
}

function showWorldKind(kind){
    const params = new URLSearchParams(window.location.search);
    params.set("tab", kind);
    history.replaceState(null, "", window.location.pathname + "?" + params.toString());
    drawWorld();
}

// Loads everything the page needs, then draws it.
async function renderWorld(){
    const campaignId = getCampaignIdFromUrl();
    if (!campaignId){
        document.getElementById("world-list").innerHTML =
            `<p>Select a campaign to view its world. <a href="campaigns.html">Go to Campaigns</a></p>`;
        return; // the controls start hidden, so they stay hidden
    }

    // Loading takes time, so two redraws can overlap. Only the newest one is
    // allowed to touch the page, otherwise old data could overwrite new.
    const renderId = ++latestWorldRender;
    const [entries, characters] = await Promise.all([loadItems("world_"), loadItems("char_")]);
    if (renderId !== latestWorldRender) return;

    const inCampaign = note => note.campaignId === campaignId;
    worldEntries = entries.filter(inCampaign).sort(compareWorldEntries);
    worldCharacters = characters.filter(inCampaign).sort(compareByName);

    document.getElementById("world-controls").hidden = false;
    fillSuggestions("character-names", worldCharacters);
    fillSuggestions("location-names", worldEntries.filter(entry => entry.kind === "location"));
    drawWorld();
}

// Fills a <datalist>, which is what makes a text box suggest names.
function fillSuggestions(listId, notes){
    document.getElementById(listId).innerHTML =
        notes.map(note => `<option value="${escapeHtml(note.name)}">`).join("");
}

// Draws the tabs and the cards for the open tab.
function drawWorld(){
    const kind = getCurrentWorldKind();
    const labels = WORLD_KIND_LABELS[kind];
    const search = document.getElementById("world-search").value;

    document.getElementById("world-tabs").innerHTML = WORLD_KINDS.map(tab => `
        <button type="button" data-kind="${tab}"${tab === kind ? ` class="active" aria-current="true"` : ""}>${WORLD_KIND_LABELS[tab].many}</button>`).join("");
    document.querySelectorAll("#world-tabs button").forEach(button => {
        button.addEventListener("click", () => {
            showWorldKind(button.dataset.kind);
            // The buttons were just rebuilt, so give the new one the keyboard focus.
            document.querySelector("#world-tabs .active").focus();
        });
    });

    document.getElementById("new-world-btn").textContent = `+ Create New ${labels.one}`;
    document.getElementById("party-gold-row").hidden = kind !== "item";

    const ofKind = worldEntries.filter(entry => entry.kind === kind);
    // Locations are indented under their parent, except while searching, when
    // the parent might not be in the results.
    const rows = (kind === "location" && !search.trim())
        ? buildLocationTree(ofKind)
        : ofKind.filter(entry => matchesWorldSearch(entry, search)).map(entry => ({ entry, depth: 0 }));

    drawNoteCards(
        document.getElementById("world-list"),
        rows.map(row => buildWorldCardHTML(row.entry, row.depth)).join(""),
        ofKind.length === 0 ? `No ${labels.many.toLowerCase()} yet for this campaign - create one!` : "Nothing matches your search.",
        deleteWorldEntry
    );
}

function buildWorldCardHTML(entry, depth){
    const badge = (text, className) => text
        ? `<span class="badge ${className}">${escapeHtml(capitalize(text))}</span>` : "";
    const path = entry.kind === "location" ? getLocationPath(entry, worldEntries) : "";

    // Past 5 levels deep, stop indenting so cards still fit on a phone.
    return `
    <div class="note-card" data-id="${escapeHtml(entry.id)}" style="margin-left:${0.5 + Math.min(depth, 5) * 1.25}rem">
        <button type="button" class="card-delete-btn">Delete</button>
        <h2 class="field-name">${escapeHtml(entry.name)}</h2>
        ${entry.kind === "location" ? badge(entry.type, "badge-type") : ""}
        ${entry.kind === "quest" ? badge(entry.status, QUEST_STATUSES.includes(entry.status) ? "badge-" + entry.status : "") : ""}
        ${buildLineHTML("field-path", path && "In: " + path)}
        ${buildLineHTML("", entry.quantity && "Quantity: " + entry.quantity)}
        ${buildLineHTML("", entry.holder && "Held by: " + entry.holder)}
        ${buildLineHTML("", entry.foundAt && "Found: " + entry.foundAt)}
        ${buildLineHTML("", entry.giver && "Given by: " + entry.giver)}
        ${buildLineHTML("", entry.reward && "Reward: " + entry.reward)}
        ${buildLineHTML("field-description", entry.description)}
        ${buildTagListHTML(entry.tags)}
        ${DELETE_CONFIRM_HTML}
    </div>`;
}

async function deleteWorldEntry(entryId){
    await deleteItem(entryId);
    await SessionPanel.closeTab(entryId); // does nothing if it isn't open
    await renderWorld();
    await refreshLinkableNotes(); // the redraw below uses these for its links
    SessionPanel.render(); // an open location may have listed the deleted one
}

// ---- Fields, shared by the new card and the side panel ----

function buildParentSelectHTML(entry){
    const locations = worldEntries.filter(other => other.kind === "location");
    const notAllowed = getLocationAndInsideIds(entry.id, locations);
    const options = buildLocationTree(locations)
        .filter(row => !notAllowed.has(row.entry.id))
        .map(({ entry: other, depth }) =>
            `<option value="${escapeHtml(other.id)}"${other.id === entry.parentId ? " selected" : ""}>${"&nbsp;&nbsp;".repeat(depth)}${escapeHtml(other.name)}</option>`)
        .join("");
    return `<label>Inside <select class="panel-field" data-field="parentId"><option value="">Nowhere (top level)</option>${options}</select></label>`;
}

// The fields that only some kinds have.
function buildKindFieldsHTML(entry){
    if (entry.kind === "location") return `
        <label>Type <select class="panel-field" data-field="type">${buildOptionsHTML(LOCATION_TYPES, entry.type)}</select></label>
        ${buildParentSelectHTML(entry)}`;
    if (entry.kind === "item") return `
        ${buildTextInputHTML("Held by", "holder", entry.holder, "character-names")}
        ${buildTextInputHTML("Quantity", "quantity", entry.quantity)}
        ${buildTextInputHTML("Where it was found", "foundAt", entry.foundAt, "location-names")}`;
    if (entry.kind === "quest") return `
        <label>Status <select class="panel-field" data-field="status">${buildOptionsHTML(QUEST_STATUSES, entry.status)}</select></label>
        ${buildTextInputHTML("Given by", "giver", entry.giver, "character-names")}
        ${buildTextInputHTML("Reward", "reward", entry.reward)}`;
    return ""; // factions and lore only have the shared fields
}

function buildWorldFieldsHTML(entry){
    return `
        ${buildTextInputHTML("Name", "name", entry.name)}
        ${buildKindFieldsHTML(entry)}
        ${buildTextInputHTML("Tags (comma-separated)", "tags", tagsToText(entry.tags))}
        ${buildTextareaHTML("Description", "description", entry.description)}
        ${buildTextareaHTML("Notes", "notes", entry.notes, "panel-summary-input")}`;
}

// ---- "+ Create New ..." ----

function addNewWorldCard(){
    const kind = getCurrentWorldKind();
    // Starting values for the dropdowns.
    const blank = { kind, type: LOCATION_TYPES[0], status: QUEST_STATUSES[0] };

    addDraftCard(
        document.getElementById("world-list"),
        "New " + WORLD_KIND_LABELS[kind].one,
        buildWorldFieldsHTML(blank),
        async (values, removeDraft) => {
            const entry = {
                id: "world_" + Date.now(),
                campaignId: getCampaignIdFromUrl(),
                kind: kind,
                ...values,
                name: values.name || "Unnamed " + WORLD_KIND_LABELS[kind].one,
                createdAt: Date.now()
            };
            await saveItem(entry.id, entry);
            removeDraft(); // it's saved now, so the redraw shouldn't keep it
            document.getElementById("world-search").value = "";
            await renderWorld();
            showWorldKind(kind); // the user may have switched tabs while typing
            await refreshLinkableNotes(); // the redraw below uses these for its links
            SessionPanel.render(); // so open locations can pick the new one as a parent
        },
        drawWorld
    );
}

// ---- Shared party gold ----

async function loadPartyGold(){
    const campaign = await loadItem(getCampaignIdFromUrl());
    if (campaign) document.getElementById("party-gold").value = campaign.partyGold || "";
}

async function savePartyGold(){
    const status = document.getElementById("party-gold-status");
    try {
        // Load it fresh, so we don't undo a rename made in another tab.
        const campaign = await loadItem(getCampaignIdFromUrl());
        if (!campaign) throw new Error("campaign was deleted");
        campaign.partyGold = document.getElementById("party-gold").value.trim();
        await saveItem(campaign.id, campaign);
        status.textContent = "Saved";
    } catch (error) {
        status.textContent = "Couldn't save";
    }
}

// ---- Side panel setup ----

// For an open location: the places inside it and the characters there.
function buildLocationContentsHTML(location){
    const inside = worldEntries.filter(entry => entry.kind === "location" && entry.parentId === location.id);
    const locations = worldEntries.filter(entry => entry.kind === "location");
    const here = worldCharacters.filter(character =>
        getCharacterLocation(character, locations)?.id === location.id);
    const parent = worldEntries.find(entry => entry.kind === "location" && entry.id === location.parentId);

    const placeButton = place =>
        `<button type="button" class="open-entry-btn" data-open-id="${escapeHtml(place.id)}">${escapeHtml(place.name)}</button>`;
    const characterLink = character => `<a href="${escapeHtml(getNoteUrl(character))}">${escapeHtml(character.name)}</a>`;

    return `
        ${parent ? `<p>Inside: ${placeButton(parent)}</p>` : ""}
        ${inside.length ? `<p>Places here: ${inside.map(placeButton).join(" ")}</p>` : ""}
        ${here.length ? `<p>Characters here: ${here.map(characterLink).join(", ")}</p>` : ""}`;
}

// Tells the shared side panel how to show and save world entries.
SessionPanel.noteType = {
    prefix: "world_",
    nameField: "name",
    defaultName: "Unnamed",
    refreshList: renderWorld,
    buildFieldsHTML: entry =>
        (entry.kind === "location" ? buildLocationContentsHTML(entry) : "") + buildWorldFieldsHTML(entry),
    attachListeners(container){
        container.querySelectorAll(".open-entry-btn").forEach(button => {
            button.addEventListener("click", () => SessionPanel.open(button.dataset.openId));
        });
    }
};

window.addEventListener("load", async function(){
    document.getElementById("new-world-btn").addEventListener("click", addNewWorldCard);
    document.getElementById("world-search").addEventListener("input", drawWorld);
    document.getElementById("party-gold").addEventListener("change", savePartyGold);

    await renderWorld();
    if (!getCampaignIdFromUrl()) return;
    await loadPartyGold();
    SessionPanel.render(); // a tab opened from the URL may have drawn before the list loaded
});
