// Card code shared by the Characters and World pages: search, form fields,
// the unsaved "new" card, and deleting with an inline confirmation.
// Needs js/storage.js loaded first.

function capitalize(word){
    return word.charAt(0).toUpperCase() + word.slice(1);
}

function compareByName(a, b){
    return (a.name || "").localeCompare(b.name || "");
}

// True if every search word appears somewhere in the texts, in any order.
// A blank search matches everything.
function matchesSearch(search, texts){
    const searchableText = texts.join(" ").toLowerCase();
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return words.every(word => searchableText.includes(word));
}

// ---- HTML pieces ----

// Tags are a list when saved, but plain text while being typed in the panel.
function tagsToText(tags){
    return Array.isArray(tags) ? tags.join(", ") : (tags || "");
}

function buildTagListHTML(tags){
    return `<div class="tag-list">${(tags || []).map(buildTagLinkHTML).join("")}</div>`;
}

// Clicking a tag shows every note that uses it, on the dashboard.
function buildTagLinkHTML(tag){
    const query = new URLSearchParams({ campaign: getCampaignIdFromUrl(), tag });
    return `<a class="tag-pill" href="${pagesPrefix()}dashboard.html?${escapeHtml(query.toString())}">${escapeHtml(tag)}</a>`;
}

// A paragraph, or nothing at all when the text is blank.
function buildLineHTML(className, text){
    return text ? `<p class="${className}">${escapeHtml(text)}</p>` : "";
}

// data-field is the name the value is saved under. The side panel autosaves
// anything with the "panel-field" class. Wrapping the input in its label ties
// them together for screen readers. listId turns on suggestions from a <datalist>.
function buildTextInputHTML(label, field, value, listId){
    const listAttribute = listId ? ` list="${listId}"` : "";
    return `<label>${label} <input type="text" class="panel-field" data-field="${field}" value="${escapeHtml(value || "")}"${listAttribute}></label>`;
}

function buildTextareaHTML(label, field, value, extraClass = ""){
    return `<label>${label} <textarea class="panel-field ${extraClass}" data-field="${field}">${escapeHtml(value || "")}</textarea></label>`;
}

// Builds the <option> tags for a dropdown.
function buildOptionsHTML(values, selected){
    return values.map(value =>
        `<option value="${value}"${value === selected ? " selected" : ""}>${capitalize(value)}</option>`).join("");
}

const DELETE_CONFIRM_HTML = `
        <div class="delete-confirm">
            <span>Delete this?</span>
            <button type="button" class="confirm-delete-btn">Confirm</button>
            <button type="button" class="cancel-delete-btn">Cancel</button>
        </div>`;

// ---- Drawing the list ----

// Puts the cards on the page, but keeps a half-filled new card (and the
// cursor in it), because autosave and search both redraw the list.
function drawNoteCards(container, cardsHTML, emptyMessage, onDelete){
    const draftCard = container.querySelector(".new-card");
    const focusedField = draftCard && draftCard.contains(document.activeElement)
        ? document.activeElement : null;

    container.innerHTML = cardsHTML || (draftCard ? "" : `<p>${emptyMessage}</p>`);
    if (draftCard) container.prepend(draftCard);
    if (focusedField) focusedField.focus();

    container.querySelectorAll(".note-card:not(.new-card)").forEach(card => {
        attachNoteCardListeners(card, container, onDelete);
    });
}

// Double-click opens the side panel. Delete asks for confirmation on the card.
function attachNoteCardListeners(card, container, onDelete){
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

    card.querySelector(".confirm-delete-btn").addEventListener("click", () => onDelete(card.dataset.id));
    card.querySelector(".cancel-delete-btn").addEventListener("click", () => {
        card.classList.remove("confirming-delete");
    });
}

// ---- The unsaved "new" card ----

// Adds a blank card to the top of the list. onSave gets the typed values;
// onCancel redraws the list.
function addDraftCard(container, title, fieldsHTML, onSave, onCancel){
    const existingDraft = container.querySelector(".new-card");
    if (existingDraft){
        existingDraft.querySelector("[data-field='name']").focus(); // one unsaved card at a time
        return;
    }
    if (!container.querySelector(".note-card")) container.innerHTML = ""; // remove the "none yet" text

    container.insertAdjacentHTML("afterbegin", `
    <div class="note-card editing new-card">
        <h2>${title}</h2>
        <div class="edit-fields">
            ${fieldsHTML}
            <div class="edit-actions">
                <button type="button" class="save-btn">Save</button>
                <button type="button" class="cancel-btn">Cancel</button>
            </div>
            <p class="draft-status" role="status"></p>
        </div>
    </div>`);

    const card = container.querySelector(".new-card");
    card.querySelector(".save-btn").addEventListener("click", async (event) => {
        event.target.disabled = true; // a second click would create a duplicate

        const values = {};
        card.querySelectorAll("[data-field]").forEach(input => {
            values[input.dataset.field] = input.value.trim();
        });
        values.tags = parseTags(values.tags);

        try {
            await onSave(values, () => card.remove());
        } catch (error) {
            // Keep the card and everything typed in it, so the user can retry.
            event.target.disabled = false;
            card.querySelector(".draft-status").textContent = "Couldn't save. Your browser's storage may be full.";
        }
    });
    card.querySelector(".cancel-btn").addEventListener("click", () => {
        card.remove();
        onCancel();
    });
    card.querySelector("[data-field='name']").focus();
}
