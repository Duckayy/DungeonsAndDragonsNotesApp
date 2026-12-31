// Character tracker: the list with search and filters, the new-character card,
// and the character fields shown in the side panel (js/sessionPanel.js).
// Rules CR1-CR11: aidlc-docs/construction/3-characters/functional-design/

const DEFAULT_CHARACTER_NAME = "Unnamed Character";
const PORTRAIT_SIZE = 240; // pixels, both width and height

// ---- Small helpers ----

// Older characters have no status, so anything unexpected counts as unknown.
function getCharacterStatus(character){
    return CHARACTER_STATUSES.includes(character.status) ? character.status : "unknown";
}

function capitalize(word){
    return word.charAt(0).toUpperCase() + word.slice(1);
}

function compareCharactersByName(a, b){
    return (a.name || "").localeCompare(b.name || "");
}

// True if the character passes all three filters. A blank filter lets everyone
// through. Every search word has to appear somewhere, in any field, so
// "ranger silverymoon" finds a ranger who lives in Silverymoon.
function matchesCharacterFilters(character, filters){
    const status = getCharacterStatus(character);
    if (filters.type && character.type !== filters.type) return false;
    if (filters.status && status !== filters.status) return false;

    const searchableText = [
        character.name, character.type, character.race, character.class, character.location,
        status, character.description, character.notes, ...(character.tags || [])
    ].join(" ").toLowerCase();

    const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
    return words.every(word => searchableText.includes(word));
}

// ---- The list ----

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
    const characters = (await loadItems("char_"))
        .filter(character => character.campaignId === campaignId)
        .sort(compareCharactersByName);
    if (renderId !== latestCharacterRender) return;

    campaignCharacters = characters;
    drawCharacterList();
}

// Draws the characters that pass the filters. Separate from loading, so typing
// in the search box doesn't ask storage for everything on each key press.
function drawCharacterList(){
    const container = document.getElementById("character-list");
    const visible = campaignCharacters.filter(character =>
        matchesCharacterFilters(character, readCharacterFilters()));

    // Hold on to a half-filled new character (and the cursor) through a redraw.
    const draftCard = container.querySelector(".character-card.new-card");
    const focusedField = draftCard && draftCard.contains(document.activeElement)
        ? document.activeElement : null;

    container.innerHTML = visible.map(buildCharacterCardHTML).join("");
    if (visible.length === 0 && !draftCard){
        container.innerHTML = campaignCharacters.length === 0
            ? "<p>No characters yet for this campaign - create one!</p>"
            : "<p>No characters match your search.</p>";
    }

    if (draftCard) container.prepend(draftCard);
    if (focusedField) focusedField.focus();

    attachCharacterCardListeners(container);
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
    const tagsHTML = (character.tags || [])
        .map(tag => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("");

    // Optional lines are left out completely when they're blank.
    const line = (className, text) => text ? `<p class="${className}">${escapeHtml(text)}</p>` : "";

    return `
    <div class="character-card" data-id="${escapeHtml(character.id)}">
        <button type="button" class="card-delete-btn">Delete</button>
        ${character.portrait ? `<img class="portrait" src="${escapeHtml(character.portrait)}" alt="">` : ""}
        <h2 class="field-name">${escapeHtml(character.name)}</h2>
        ${character.type ? `<span class="badge badge-type">${escapeHtml(character.type)}</span>` : ""}
        <span class="badge badge-${status}">${capitalize(status)}</span>
        ${line("field-race-class", raceAndClass)}
        ${line("field-location", character.location && "Location: " + character.location)}
        ${line("field-description", character.description)}
        <div class="tag-list">${tagsHTML}</div>
        <div class="delete-confirm">
            <span>Delete this character?</span>
            <button type="button" class="confirm-delete-btn">Confirm</button>
            <button type="button" class="cancel-delete-btn">Cancel</button>
        </div>
    </div>`;
}

// Double-click opens the side panel. Delete asks for confirmation on the card.
function attachCharacterCardListeners(container){
    container.querySelectorAll(".character-card:not(.new-card)").forEach(card => {
        card.addEventListener("dblclick", (event) => {
            if (event.target.closest(".card-delete-btn, .delete-confirm")) return;
            SessionPanel.open(card.dataset.id);
        });

        card.querySelector(".card-delete-btn").addEventListener("click", () => {
            // Only one card can be asking for confirmation at a time.
            container.querySelectorAll(".confirming-delete")
                .forEach(other => other.classList.remove("confirming-delete"));
            card.classList.add("confirming-delete");
        });

        card.querySelector(".confirm-delete-btn").addEventListener("click", () => deleteCharacter(card.dataset.id));
        card.querySelector(".cancel-delete-btn").addEventListener("click", () => {
            card.classList.remove("confirming-delete");
        });
    });
}

async function deleteCharacter(characterId){
    await deleteItem(characterId);
    await SessionPanel.closeTab(characterId); // does nothing if it isn't open
    await renderCharacters();
}

// ---- Character fields, shared by the new card and the side panel ----

// Builds the <option> tags for a dropdown.
function buildOptionsHTML(values, selected){
    return values.map(value =>
        `<option value="${value}"${value === selected ? " selected" : ""}>${capitalize(value)}</option>`).join("");
}

// data-field is the name the value is saved under. The side panel autosaves
// anything with the "panel-field" class.
function buildCharacterFieldsHTML(character){
    const tags = Array.isArray(character.tags) ? character.tags.join(", ") : (character.tags || "");
    // Wrapping the input in its label ties them together for screen readers.
    const textInput = (label, field, value) =>
        `<label>${label} <input type="text" class="panel-field" data-field="${field}" value="${escapeHtml(value || "")}"></label>`;

    // Characters made before types existed show "Not set" until one is picked.
    const notSet = character.type ? "" : `<option value="" disabled selected>Not set</option>`;

    return `
        ${textInput("Name", "name", character.name)}
        <label>Type <select class="panel-field" data-field="type">${notSet}${buildOptionsHTML(CHARACTER_TYPES, character.type)}</select></label>
        <label>Status <select class="panel-field" data-field="status">${buildOptionsHTML(CHARACTER_STATUSES, getCharacterStatus(character))}</select></label>
        ${textInput("Race", "race", character.race)}
        ${textInput("Class", "class", character.class)}
        ${textInput("Location", "location", character.location)}
        ${textInput("Tags (comma-separated)", "tags", tags)}
        <label>Description <textarea class="panel-field" data-field="description">${escapeHtml(character.description || "")}</textarea></label>
        <label>Notes <textarea class="panel-field panel-summary-input" data-field="notes">${escapeHtml(character.notes || "")}</textarea></label>`;
}

// ---- "+ Create New Character" ----

function addNewCharacterCard(){
    const container = document.getElementById("character-list");
    const existingDraft = container.querySelector(".new-card");
    if (existingDraft){
        existingDraft.querySelector("[data-field='name']").focus(); // one unsaved card at a time
        return;
    }
    if (!container.querySelector(".character-card")) container.innerHTML = ""; // remove the "none yet" text

    container.insertAdjacentHTML("afterbegin", `
    <div class="character-card editing new-card">
        <div class="edit-fields">
            ${buildCharacterFieldsHTML({ type: "NPC", status: "alive" })}
            <div class="edit-actions">
                <button type="button" class="save-btn">Save</button>
                <button type="button" class="cancel-btn">Cancel</button>
            </div>
        </div>
    </div>`);

    const card = container.querySelector(".new-card");
    card.querySelector(".save-btn").addEventListener("click", () => saveNewCharacter(card));
    card.querySelector(".cancel-btn").addEventListener("click", () => {
        card.remove();
        drawCharacterList();
    });
    card.querySelector("[data-field='name']").focus();
}

async function saveNewCharacter(card){
    card.querySelector(".save-btn").disabled = true; // a second click would create a duplicate

    const character = {
        id: "char_" + Date.now(),
        campaignId: getCampaignIdFromUrl(),
        createdAt: Date.now()
    };
    card.querySelectorAll("[data-field]").forEach(input => {
        character[input.dataset.field] = input.value.trim();
    });
    character.name = character.name || DEFAULT_CHARACTER_NAME;
    character.tags = parseTags(character.tags);

    await saveItem(character.id, character);
    card.remove(); // it's saved now, so the redraw shouldn't keep the draft
    clearCharacterFilters(); // otherwise a filter could hide the new character
    await renderCharacters();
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
        container.querySelectorAll(".portrait-remove-btn").forEach(button => {
            const characterId = button.closest(".pane-content").dataset.sessionId;
            button.addEventListener("click", () => savePortrait(characterId, ""));
        });
    }
};

window.addEventListener("load", function(){
    renderCharacters();
    document.getElementById("new-character-btn").addEventListener("click", addNewCharacterCard);
    ["character-search", "character-type-filter", "character-status-filter"].forEach(id => {
        document.getElementById(id).addEventListener("input", drawCharacterList);
    });
});
