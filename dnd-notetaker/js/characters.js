// Character tracker: the list with search and filters, the new-character card,
// and the character fields shown in the side panel (js/sessionPanel.js).
// The card code it shares with the World page is in js/noteCards.js.
// Rules CR1-CR11: aidlc-docs/construction/3-characters/functional-design/

const DEFAULT_CHARACTER_NAME = "Unnamed Character";
const PORTRAIT_SIZE = 240; // pixels, both width and height

// ---- Small helpers ----

// Older characters have no status, so anything unexpected counts as unknown.
function getCharacterStatus(character){
    return CHARACTER_STATUSES.includes(character.status) ? character.status : "unknown";
}

// The linked location's current name, or whatever text was typed.
function getCharacterLocationName(character){
    const location = getCharacterLocation(character, characterLocations);
    return location ? location.name : (character.location || "");
}

// "Location: Waterdeep", as a link when that location is on the World page.
function buildCharacterLocationHTML(character){
    const location = getCharacterLocation(character, characterLocations);
    if (!location) return buildLineHTML("field-location", character.location && "Location: " + character.location);
    return `<p class="field-location">Location: <a href="${escapeHtml(getNoteUrl(location))}">${escapeHtml(location.name)}</a></p>`;
}

// The same link for the side panel. Plain text is already in the Location box
// there, so it isn't repeated.
function buildOpenLocationHTML(character){
    return getCharacterLocation(character, characterLocations) ? buildCharacterLocationHTML(character) : "";
}

// True if the character passes all three filters. A blank filter lets everyone
// through. Every search word has to appear somewhere, in any field, so
// "ranger silverymoon" finds a ranger who lives in Silverymoon.
function matchesCharacterFilters(character, filters){
    const status = getCharacterStatus(character);
    if (filters.type && character.type !== filters.type) return false;
    if (filters.status && status !== filters.status) return false;

    return matchesSearch(filters.search, [
        character.name, character.type, character.race, character.class, getCharacterLocationName(character),
        status, character.description, character.notes, ...(character.tags || [])
    ]);
}

// ---- The list ----

let characterLocations = []; // this campaign's locations, from the World page
let campaignCharacters = []; // every character in this campaign, before filtering
let latestCharacterRender = 0;

// Loads the characters, then draws them.
async function renderCharacters(){
    const container = document.getElementById("character-list");
    const campaignId = getCampaignIdFromUrl();

    if (!campaignId){
        container.innerHTML = `<p>Select a campaign to view its characters. <a href="campaigns.html">Go to Campaigns</a></p>`;
        setCharacterControlsVisible(false);
        return;
    }

    setCharacterControlsVisible(true);

    // Loading takes time, so two redraws can overlap. Only the newest one is
    // allowed to touch the page, otherwise old data could overwrite new.
    const renderId = ++latestCharacterRender;
    const [characters, entries] = await Promise.all([loadItems("char_"), loadItems("world_")]);
    if (renderId !== latestCharacterRender) return;

    characterLocations = entries.filter(entry => entry.campaignId === campaignId && entry.kind === "location");
    // Suggestions for the Location box.
    document.getElementById("location-names").innerHTML =
        characterLocations.map(location => `<option value="${escapeHtml(location.name)}">`).join("");

    campaignCharacters = characters.filter(character => character.campaignId === campaignId).sort(compareByName);
    drawCharacterList();
}

// Draws the characters that pass the filters. Separate from loading, so typing
// in the search box doesn't ask storage for everything on each key press.
function drawCharacterList(){
    const visible = campaignCharacters.filter(character =>
        matchesCharacterFilters(character, readCharacterFilters()));

    drawNoteCards(
        document.getElementById("character-list"),
        visible.map(buildCharacterCardHTML).join(""),
        campaignCharacters.length === 0
            ? "No characters yet for this campaign - create one!"
            : "No characters match your search.",
        deleteCharacter
    );
}

function readCharacterFilters(){
    return {
        search: document.getElementById("character-search").value,
        type: document.getElementById("character-type-filter").value,
        status: document.getElementById("character-status-filter").value
    };
}

function clearCharacterFilters(){
    ["character-search", "character-type-filter", "character-status-filter"]
        .forEach(id => { document.getElementById(id).value = ""; });
}

// Search and "create" only make sense once a campaign is selected.
function setCharacterControlsVisible(visible){
    document.getElementById("new-character-btn").hidden = !visible;
    document.getElementById("character-filters").hidden = !visible;
}

// ---- Saved cards ----

function buildCharacterCardHTML(character){
    const status = getCharacterStatus(character);
    const raceAndClass = [character.race, character.class].filter(Boolean).join(" ");

    return `
    <div class="note-card" data-id="${escapeHtml(character.id)}">
        <button type="button" class="card-delete-btn">Delete</button>
        ${character.portrait ? `<img class="portrait" src="${escapeHtml(character.portrait)}" alt="">` : ""}
        <h2 class="field-name">${escapeHtml(character.name)}</h2>
        ${character.type ? `<span class="badge badge-type">${escapeHtml(character.type)}</span>` : ""}
        <span class="badge badge-${status}">${capitalize(status)}</span>
        ${buildLineHTML("field-race-class", raceAndClass)}
        ${buildCharacterLocationHTML(character)}
        ${buildLineHTML("field-description", character.description)}
        ${buildTagListHTML(character.tags)}
        ${DELETE_CONFIRM_HTML}
    </div>`;
}

async function deleteCharacter(characterId){
    await deleteItem(characterId);
    await SessionPanel.closeTab(characterId); // does nothing if it isn't open
    await renderCharacters();
    await updateOpenLinks();
}

// ---- Character fields, shared by the new card and the side panel ----

function buildCharacterFieldsHTML(character){
    // Characters made before types existed show "Not set" until one is picked.
    const notSet = character.type ? "" : `<option value="" disabled selected>Not set</option>`;

    return `
        ${buildTextInputHTML("Name", "name", character.name)}
        <label>Type <select class="panel-field" data-field="type">${notSet}${buildOptionsHTML(CHARACTER_TYPES, character.type)}</select></label>
        <label>Status <select class="panel-field" data-field="status">${buildOptionsHTML(CHARACTER_STATUSES, getCharacterStatus(character))}</select></label>
        ${buildTextInputHTML("Race", "race", character.race)}
        ${buildTextInputHTML("Class", "class", character.class)}
        ${buildTextInputHTML("Location", "location", getCharacterLocationName(character), "location-names")}
        ${buildTextInputHTML("Tags (comma-separated)", "tags", tagsToText(character.tags))}
        ${buildTextareaHTML("Description", "description", character.description)}
        ${buildTextareaHTML("Notes", "notes", character.notes, "panel-summary-input")}`;
}

// ---- "+ Create New Character" ----

function addNewCharacterCard(){
    addDraftCard(
        document.getElementById("character-list"),
        "New Character",
        buildCharacterFieldsHTML({ type: "NPC", status: "alive" }),
        async (values, removeDraft) => {
            const character = {
                id: "char_" + Date.now(),
                campaignId: getCampaignIdFromUrl(),
                ...values,
                name: values.name || DEFAULT_CHARACTER_NAME,
                locationId: findLocationId(values.location),
                createdAt: Date.now()
            };
            await saveItem(character.id, character);
            removeDraft(); // it's saved now, so the redraw shouldn't keep it
            clearCharacterFilters(); // otherwise a filter could hide the new character
            await renderCharacters();
            await updateOpenLinks();
        },
        drawCharacterList
    );
}

// The id of the location with this exact name, or "" if it's just text.
function findLocationId(text){
    const location = findLocationByName(text, characterLocations);
    return location ? location.id : "";
}

// Runs after any edit to an open character. Editing the Location box always
// looks the location up again. Other edits only fill in an id that's missing or whose
// location was deleted.
function updateLocationId(pane, editedField){
    const characterId = pane.dataset.sessionId;
    const character = SessionPanel._getSessionData(characterId);
    if (!character) return;

    const locationId = findLocationId(character.location);
    const hasWorkingId = characterLocations.some(location => location.id === character.locationId);
    if (editedField === "location" || (!hasWorkingId && locationId)){
        SessionPanel.handleFieldChange(characterId, "locationId", locationId);
        pane.querySelector(".open-location").innerHTML =
            buildOpenLocationHTML(SessionPanel._getSessionData(characterId));
    }
}

// ---- Portraits ----

// Crops the middle square out of a picture and shrinks it, giving back the
// image as text ("data:image/jpeg;base64,..."). A full-size phone photo would
// fill the browser's storage almost by itself; this is roughly 10-20 KB.
async function shrinkPortrait(file){
    const image = await createImageBitmap(file); // fails if it isn't a picture
    const side = Math.min(image.width, image.height);

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = PORTRAIT_SIZE;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff"; // JPEG has no transparency, so give it a background
    context.fillRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
    context.drawImage(image,
        (image.width - side) / 2, (image.height - side) / 2, side, side, // part to copy
        0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);                             // where it goes
    return canvas.toDataURL("image/jpeg", 0.8);
}

// Saves a new portrait right away ("" removes it).
async function savePortrait(characterId, portrait){
    const character = SessionPanel._getSessionData(characterId);
    if (!character) return; // the tab was closed while the picture was loading
    const previous = character.portrait || "";

    let message = "";
    SessionPanel.handleFieldChange(characterId, "portrait", portrait);
    try {
        await SessionPanel._flushSave(characterId);
    } catch (error) {
        // Put the old picture back, so the next autosave of the text still works.
        SessionPanel.handleFieldChange(characterId, "portrait", previous);
        message = "Couldn't save the portrait. Your browser's storage may be full.";
    }
    SessionPanel.render(); // show the new picture (typed text is kept in the draft)
    showPortraitStatus(characterId, message);
}

function showPortraitStatus(characterId, message){
    const status = document.querySelector(`.pane-content[data-session-id="${characterId}"] .portrait-status`);
    if (status) status.textContent = message;
}

// ---- Side panel setup ----

// Tells the shared side panel how to show and save characters.
SessionPanel.noteType = {
    prefix: "char_",
    nameField: "name",
    defaultName: DEFAULT_CHARACTER_NAME,
    refreshList: renderCharacters,

    buildFieldsHTML(character){
        return `
        ${character.portrait ? `<img class="portrait" src="${escapeHtml(character.portrait)}" alt="Portrait">
        <button type="button" class="portrait-remove-btn">Remove portrait</button>` : ""}
        <label>Portrait <input type="file" class="portrait-input" accept="image/*"></label>
        <p class="portrait-status" role="status"></p>
        <div class="open-location">${buildOpenLocationHTML(character)}</div>
        ${buildCharacterFieldsHTML(character)}`;
    },

    attachListeners(container){
        container.querySelectorAll(".portrait-input").forEach(input => {
            const characterId = input.closest(".pane-content").dataset.sessionId;
            input.addEventListener("change", async () => {
                if (!input.files[0]) return;
                try {
                    const portrait = await shrinkPortrait(input.files[0]);
                    await savePortrait(characterId, portrait);
                } catch (error) {
                    showPortraitStatus(characterId, "That file isn't a picture this browser can open.");
                }
            });
        });
        // The panel already saves the Location box's text. This also saves which
        // location it means, so renaming the location later doesn't break it.
        container.querySelectorAll(".pane-content").forEach(pane => {
            pane.addEventListener("input", (event) => updateLocationId(pane, event.target.dataset.field));
        });
        container.querySelectorAll(".portrait-remove-btn").forEach(button => {
            const characterId = button.closest(".pane-content").dataset.sessionId;
            button.addEventListener("click", () => savePortrait(characterId, ""));
        });
    }
};

window.addEventListener("load", async function(){
    document.getElementById("new-character-btn").addEventListener("click", addNewCharacterCard);
    ["character-search", "character-type-filter", "character-status-filter"].forEach(id => {
        document.getElementById(id).addEventListener("input", drawCharacterList);
    });

    await renderCharacters();
    SessionPanel.render(); // a tab opened from the URL may have drawn before locations loaded
});
