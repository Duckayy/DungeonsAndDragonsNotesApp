// Links between notes: the "Linked notes" and "Mentioned in" lists in the side
// panel, and the suggestions that appear after typing @.
// Needs js/storage.js and js/noteCards.js first.

const LINKABLE_PREFIXES = ["session_", "char_", "world_"];
const MAX_MENTION_CHOICES = 6;

// Every note in this campaign that can be linked to. Kept up to date by
// refreshLinkableNotes(), because drawing the panel can't wait for storage.
let linkableNotes = [];
let latestLinkableRefresh = 0;

async function refreshLinkableNotes(){
    const campaignId = getCampaignIdFromUrl();
    const refreshId = ++latestLinkableRefresh;
    const groups = await Promise.all(LINKABLE_PREFIXES.map(prefix => loadItems(prefix)));
    if (refreshId !== latestLinkableRefresh) return; // a newer refresh is on its way
    linkableNotes = groups.flat().filter(note => note.campaignId === campaignId)
        .sort((a, b) => getNoteName(a).localeCompare(getNoteName(b)));
}

// ---- Describing any note ----

function getNoteName(note){
    return note.name || note.title || "Untitled"; // sessions have a title, the rest a name
}

function getNoteKind(note){
    if (note.id.startsWith("session_")) return "Session";
    if (note.id.startsWith("char_")) return "Character";
    if (note.id.startsWith("map_")) return "Map";
    return capitalize(note.kind || "World"); // Location, Faction, Lore, Item or Quest
}

// The address that opens a note on its own page.
function getNoteUrl(note){
    const query = new URLSearchParams({ campaign: note.campaignId });
    let page = "sessions.html";
    if (note.id.startsWith("char_")) page = "characters.html";
    if (note.id.startsWith("map_")) page = "maps.html";
    if (note.id.startsWith("world_")){
        page = "world.html";
        query.set("tab", note.kind);
    }
    query.set(page === "maps.html" ? "map" : "open", note.id);
    return pagesPrefix() + page + "?" + query.toString();
}

function buildNoteLinkHTML(note){
    return `<a class="note-link" href="${escapeHtml(getNoteUrl(note))}" data-note-id="${escapeHtml(note.id)}">${escapeHtml(getNoteName(note))}</a> <small>${escapeHtml(getNoteKind(note))}</small>`;
}

// ---- A character's location ----

// Finds the location whose name is exactly this text, ignoring case.
function findLocationByName(text, locations){
    const wanted = (text || "").trim().toLowerCase();
    if (!wanted) return undefined;
    return locations.find(location => (location.name || "").trim().toLowerCase() === wanted);
}

// By id first, which survives renames. Characters saved before ids existed,
// or whose location was deleted, fall back to matching by name.
function getCharacterLocation(character, locations){
    return locations.find(location => location.id === character.locationId) ||
        findLocationByName(character.location, locations);
}

// ---- Finding links ----

// Notes this one links to. Ids of deleted notes simply aren't found.
function getLinkedNotes(note, notes){
    const ids = note.links || [];
    return notes.filter(other => other.id !== note.id && ids.includes(other.id));
}

// Notes that link to this one.
function getMentioningNotes(note, notes){
    return notes.filter(other => other.id !== note.id && (other.links || []).includes(note.id));
}

// ---- The links section in the side panel ----

function buildLinksSectionHTML(note){
    if (!note.id) return "";
    return `
        <section class="note-links">
            <div class="note-links-lists">${buildLinkListsHTML(note)}</div>
            <label>Link to <select class="link-select">${buildLinkOptionsHTML(note)}</select></label>
            <button type="button" class="add-link-btn">Add link</button>
            <p class="link-status" role="status"></p>
        </section>`;
}

function buildLinkListsHTML(note){
    const list = (title, notes, extraHTML) => notes.length === 0 ? "" : `
        <h3>${title}</h3>
        <ul>${notes.map(other => `<li>${buildNoteLinkHTML(other)}${extraHTML(other)}</li>`).join("")}</ul>`;
    const removeButton = other => ` <button type="button" class="remove-link-btn" data-remove-id="${escapeHtml(other.id)}" aria-label="Remove link to ${escapeHtml(getNoteName(other))}">&times;</button>`;

    // Use unsaved edits where there are any, so a link added in one tab shows
    // in the other right away instead of after the autosave.
    const notes = linkableNotes.map(other => SessionPanel._drafts[other.id] || other);
    return list("Linked notes", getLinkedNotes(note, notes), removeButton) +
        list("Mentioned in", getMentioningNotes(note, notes), () => "");
}

function buildLinkOptionsHTML(note){
    const linked = note.links || [];
    return `<option value="">Choose a note...</option>` + linkableNotes
        .filter(other => other.id !== note.id && !linked.includes(other.id))
        .map(other => `<option value="${escapeHtml(other.id)}">${escapeHtml(getNoteName(other))} (${escapeHtml(getNoteKind(other))})</option>`)
        .join("");
}

// Updates every open links section without touching the text boxes, so nobody
// loses their cursor while typing.
function redrawLinkSections(){
    document.querySelectorAll(".pane-content").forEach(pane => {
        const note = SessionPanel._getSessionData(pane.dataset.sessionId);
        const section = pane.querySelector(".note-links");
        if (!note || !section) return;

        section.querySelector(".note-links-lists").innerHTML = buildLinkListsHTML(note);
        const select = section.querySelector(".link-select");
        const chosen = select.value;
        select.innerHTML = buildLinkOptionsHTML(note);
        select.value = chosen; // keep a choice the user hadn't added yet
        if (select.selectedIndex === -1) select.value = ""; // it isn't a choice any more
    });
}

// Call this after any note is created, saved or deleted, so notes that are
// already open show the change.
async function updateOpenLinks(){
    await refreshLinkableNotes();
    redrawLinkSections();
}

// Goes through the panel's normal autosave, like any other field.
function setLinks(noteId, links){
    SessionPanel.handleFieldChange(noteId, "links", links);
    redrawLinkSections();
}

function addLink(noteId, otherId){
    const note = SessionPanel._getSessionData(noteId);
    if (!note || noteId === otherId) return;
    const links = note.links || [];
    if (!links.includes(otherId)) setLinks(noteId, [...links, otherId]);
}

// Called by the side panel each time it draws.
function attachLinkListeners(container){
    container.querySelectorAll(".pane-content").forEach(pane => {
        const noteId = pane.dataset.sessionId;
        const section = pane.querySelector(".note-links");
        if (!section) return;

        section.querySelector(".add-link-btn").addEventListener("click", () => {
            const select = section.querySelector(".link-select");
            if (select.value) addLink(noteId, select.value);
        });

        // One listener for the whole list, because its items are redrawn often.
        section.querySelector(".note-links-lists").addEventListener("click", (event) => {
            const removeBtn = event.target.closest(".remove-link-btn");
            if (removeBtn){
                const note = SessionPanel._getSessionData(noteId);
                setLinks(noteId, (note.links || []).filter(id => id !== removeBtn.dataset.removeId));
                return;
            }
            // Notes of the kind this page shows open as a tab. Others follow the
            // link to their own page. Ctrl, Shift or Cmd click still opens a new window.
            const link = event.target.closest(".note-link");
            if (link && link.dataset.noteId.startsWith(SessionPanel.noteType.prefix) &&
                !event.ctrlKey && !event.metaKey && !event.shiftKey){
                event.preventDefault();
                SessionPanel.open(link.dataset.noteId);
            }
        });

        pane.querySelectorAll("textarea").forEach(textarea => attachMentionMenu(textarea, noteId));
    });
}

// ---- @ suggestions ----

// Looks for an @ being typed just before the cursor. Gives back where it
// starts and what follows it, or null. The @ must start a word, so email
// addresses don't count.
function getMentionQuery(text, cursor){
    const match = text.slice(0, cursor).match(/(?:^|[\s(])@([^\n@]{0,40})$/);
    return match ? { start: cursor - match[1].length - 1, query: match[1] } : null;
}

// What to offer for the typed text: notes whose name contains it (names that
// start with it first), then creating a new one. Empty means no menu.
// The open note can't link to itself, but its name still counts as taken.
function getMentionChoices(query, notes, openNoteId){
    const typed = query.toLowerCase();
    const matches = notes.filter(note => note.id !== openNoteId && getNoteName(note).toLowerCase().includes(typed))
        .sort((a, b) => getNoteName(b).toLowerCase().startsWith(typed) - getNoteName(a).toLowerCase().startsWith(typed))
        .slice(0, MAX_MENTION_CHOICES)
        .map(note => ({ note }));

    // "@Theron went to" or "@Theron, then" - that mention is finished, so don't
    // offer to create it. A letter, number or hyphen means the name goes on.
    const isFinished = notes.some(note => {
        const noteName = getNoteName(note).toLowerCase();
        return typed.startsWith(noteName) && /^[^\p{L}\p{N}-]/u.test(typed.slice(noteName.length));
    });
    const name = query.trim();
    const alreadyExists = notes.some(note => getNoteName(note).toLowerCase() === name.toLowerCase());
    // Long text is a sentence, not a name.
    const canCreate = name && !isFinished && !alreadyExists && name.split(/\s+/).length <= 4;
    const creates = canCreate ? [{ create: "character", name }, { create: "location", name }] : [];

    // Enter picks the highlighted choice. Only highlight one when it's clearly
    // what was meant; otherwise Enter should just start a new line.
    const highlightFirst = matches.length > 0 && name !== "" && !isFinished;
    return { choices: [...matches, ...creates], highlighted: highlightFirst ? 0 : -1 };
}

let mentionMenuCounter = 0;

// Gives one text box its @ menu. All the state lives in here, so each box has
// its own.
function attachMentionMenu(textarea, noteId){
    const menu = document.createElement("div");
    menu.id = "mention-menu-" + (++mentionMenuCounter);
    menu.className = "mention-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Notes to link");
    menu.hidden = true;
    // Outside the label if it has one around it, or clicks would jump to the box.
    (textarea.closest("label") || textarea).after(menu);

    let choices = [];
    let highlighted = -1;

    const close = () => {
        menu.hidden = true;
        choices = [];
        textarea.removeAttribute("aria-activedescendant");
    };

    const draw = () => {
        menu.innerHTML = choices.map((choice, index) => `
            <div role="option" id="${menu.id}-${index}" data-index="${index}" aria-selected="${index === highlighted}">${choice.note
                ? `${escapeHtml(getNoteName(choice.note))} <small>${escapeHtml(getNoteKind(choice.note))}</small>`
                : `+ Create ${choice.create} "${escapeHtml(choice.name)}"`}</div>`).join("");
        menu.hidden = choices.length === 0;
        // Tells screen readers which choice is highlighted while typing continues.
        if (highlighted >= 0) textarea.setAttribute("aria-activedescendant", `${menu.id}-${highlighted}`);
        else textarea.removeAttribute("aria-activedescendant");
    };

    const update = () => {
        const mention = getMentionQuery(textarea.value, textarea.selectionStart);
        if (!mention) return close();
        ({ choices, highlighted } = getMentionChoices(mention.query, linkableNotes, noteId));
        draw();
    };

    const choose = async (choice) => {
        close();
        // Remember exactly what was typed, because creating a note takes time
        // and the user may keep typing after it.
        const mention = getMentionQuery(textarea.value, textarea.selectionStart);
        const status = textarea.closest(".pane-content").querySelector(".link-status");
        status.textContent = ""; // clear any message from an earlier try
        let note = choice.note;
        if (!note){
            try {
                note = await createMentionedNote(choice.create, choice.name);
            } catch (error) {
                status.textContent = "Couldn't create it. Your browser's storage may be full.";
                return;
            }
        }

        // Swap the typed "@the" for the full name, if it's still there.
        const end = mention ? mention.start + 1 + mention.query.length : 0;
        if (mention && textarea.isConnected && textarea.value.slice(mention.start, end) === "@" + mention.query){
            const space = /^\s/.test(textarea.value.slice(end)) ? "" : " ";
            // Keep the cursor where it is if the user has already typed on.
            const cursorMode = textarea.selectionStart === end ? "end" : "preserve";
            textarea.setRangeText("@" + getNoteName(note) + space, mention.start, end, cursorMode);
            textarea.dispatchEvent(new Event("input", { bubbles: true })); // so it autosaves
            close();
            textarea.focus();
        }
        addLink(noteId, note.id);

        if (choice.create){
            try {
                await updateOpenLinks();
                await SessionPanel.noteType.refreshList(); // show it if this page lists that kind
            } catch (error) {
                // It is saved, so don't make it sound like it should be created again.
                status.textContent = "Created, but this page couldn't refresh. Reload to see it.";
            }
        }
    };

    textarea.addEventListener("input", update);
    textarea.addEventListener("blur", close);
    textarea.addEventListener("keydown", (event) => {
        if (menu.hidden) return;
        if (event.key === "Escape"){
            close();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp"){
            event.preventDefault(); // don't also move the cursor
            const step = event.key === "ArrowDown" ? 1 : -1;
            highlighted = highlighted === -1 && step === -1
                ? choices.length - 1
                : (highlighted + step + choices.length) % choices.length; // wraps around
            draw();
        } else if (event.key === "Enter" && highlighted >= 0){
            event.preventDefault(); // don't also start a new line
            choose(choices[highlighted]);
        }
    });
    // mousedown, not click: a click would first take focus away and close the menu.
    menu.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const option = event.target.closest("[data-index]");
        if (option) choose(choices[Number(option.dataset.index)]);
    });
}

// Saves a new character or location with just a name. The rest can be filled in later.
async function createMentionedNote(kind, name){
    const shared = {
        campaignId: getCampaignIdFromUrl(), name, description: "", notes: "", tags: [], createdAt: Date.now()
    };
    const note = kind === "character"
        ? { id: "char_" + Date.now(), type: "NPC", status: "alive", ...shared }
        : { id: "world_" + Date.now(), kind: "location", type: "other", parentId: "", ...shared };

    await saveItem(note.id, note);
    return note;
}
