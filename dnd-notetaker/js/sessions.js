// Newest first. Sessions without a date use the day they were created.
// Two sessions on the same day fall back to whichever was created later.
function compareSessionsNewestFirst(a, b){
    const dateA = a.date || toDateString(a.createdAt || 0);
    const dateB = b.date || toDateString(b.createdAt || 0);
    if (dateA !== dateB) return dateA < dateB ? 1 : -1; // "YYYY-MM-DD" sorts correctly as text
    return (b.createdAt || 0) - (a.createdAt || 0);
}

let latestSessionRender = 0;

async function renderSessions(){
    const container = document.getElementById("session-list");
    const campaignId = getCampaignIdFromUrl();

    if (!campaignId){
        container.innerHTML = `<p>Select a campaign to view its sessions. <a href="campaigns.html">Go to Campaigns</a></p>`;
        setNewSessionControlsEnabled(false);
        return;
    }

    setNewSessionControlsEnabled(true);

    // Loading takes time, so two redraws can overlap. Only the newest one is
    // allowed to touch the page, otherwise old data could overwrite new.
    const renderId = ++latestSessionRender;
    const sessions = (await loadItems("session_"))
        .filter(session => session.campaignId === campaignId)
        .sort(compareSessionsNewestFirst);
    if (renderId !== latestSessionRender) return;

    // The side panel's autosave redraws this list. If a new session is still
    // being filled in, hold on to that card (and the cursor) so it isn't lost.
    const draftCard = container.querySelector(".session-card.new-card");
    const focusedField = draftCard && draftCard.contains(document.activeElement)
        ? document.activeElement : null;

    if (sessions.length === 0 && !draftCard){
        container.innerHTML = "<p>No sessions yet for this campaign - create one!</p>";
        return;
    }

    container.innerHTML = "";
    sessions.forEach(session => {
        container.insertAdjacentHTML("beforeend", buildSessionCardHTML(session, false));
    });

    if (draftCard) container.prepend(draftCard);
    if (focusedField) focusedField.focus();

    attachSessionCardListeners(container);
}

// isNew renders the card already in edit mode with no Delete button, for the
// "create by filling in a blank card" flow.
function buildSessionCardHTML(session, isNew){
    const summaryText = session.summary || "No summary written yet.";
    const tags = Array.isArray(session.tags) ? session.tags : [];
    const tagsHTML = tags.map(tag => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("");
    const cardClasses = "session-card" + (isNew ? " editing new-card" : "");

    // Saved cards get a hover delete button + inline confirm; drafts don't
    // (nothing to delete yet - see the old .new-card .delete-btn CSS rule).
    const deleteControlsHTML = isNew ? "" : `
            <button type="button" class="card-delete-btn" data-testid="session-card-delete-button">Delete</button>
            <div class="delete-confirm" data-testid="session-card-delete-confirm">
                <span>Delete this session?</span>
                <button type="button" class="confirm-delete-btn" data-testid="session-card-confirm-delete-button">Confirm</button>
                <button type="button" class="cancel-delete-btn" data-testid="session-card-cancel-delete-button">Cancel</button>
            </div>`;

    return `
    <div class="${cardClasses}" data-id="${session.id || ""}">
            ${deleteControlsHTML}
            <h2 class="field-title">${escapeHtml(session.title)}</h2>
            <p class="field-date">${escapeHtml(session.date || "")}</p>
            <p class="summary-full">${escapeHtml(summaryText)}</p>
            <div class="tag-list">${tagsHTML}</div>

            <div class="edit-fields">
                <label>Title</label>
                <input type="text" class="edit-title" value="${escapeHtml(session.title)}">
                <label>Date</label>
                <input type="date" class="edit-date" value="${escapeHtml(session.date || "")}">
                <label>In-Game Date</label>
                <input type="text" class="edit-ingamedate" value="${escapeHtml(session.inGameDate || "")}">
                <label>Tags (comma-separated)</label>
                <input type="text" class="edit-tags" value="${escapeHtml(tags.join(", "))}">
                <label>Summary</label>
                <textarea class="edit-summary">${escapeHtml(session.summary || "")}</textarea>
                <div class="edit-actions">
                    <button type="button" class="save-btn">Save</button>
                    <button type="button" class="cancel-btn">Cancel</button>
                    <button type="button" class="delete-btn">Delete</button>
                </div>
            </div>
        </div>
    `;
}

// Attaches listeners to already-saved session cards: double-click opens the
// session detail panel, hover-delete swaps to an inline confirm/cancel.
// Draft cards (still unsaved) get their own listeners from addNewSessionCard -
// the old double-click-to-edit-inline path is retired for saved cards.
function attachSessionCardListeners(container){
    container.querySelectorAll(".session-card").forEach(card => {
        if (card.classList.contains("new-card")) return;

        card.addEventListener("dblclick", (event) => {
            if (event.target.closest(".card-delete-btn, .delete-confirm")) return;
            SessionPanel.open(card.dataset.id);
        });

        card.querySelector(".card-delete-btn").addEventListener("click", (event) => {
            event.stopPropagation();
            startDeleteConfirm(card, container);
        });

        card.querySelector(".confirm-delete-btn").addEventListener("click", (event) => {
            event.stopPropagation();
            confirmDeleteSession(card);
        });

        card.querySelector(".cancel-delete-btn").addEventListener("click", (event) => {
            event.stopPropagation();
            card.classList.remove("confirming-delete");
        });
    });
}

// Only one card can be showing its delete confirmation at a time.
function startDeleteConfirm(card, container){
    container.querySelectorAll(".session-card.confirming-delete").forEach(other => {
        if (other !== card) other.classList.remove("confirming-delete");
    });
    card.classList.add("confirming-delete");
}

async function confirmDeleteSession(card){
    const sessionId = card.dataset.id;

    await deleteItem(sessionId);
    await SessionPanel.closeTab(sessionId);
    await renderSessions();
}

// Disables session creation when no campaign is selected (nothing to attach the session to).
function setNewSessionControlsEnabled(enabled){
    const createBtn = document.getElementById("new-session-btn");
    if (createBtn) createBtn.hidden = !enabled;
}

// "+ Create New Session" - inserts a blank card already in edit mode.
function addNewSessionCard(){
    const container = document.getElementById("session-list");
    if (!container) return;

    if (!container.querySelector(".session-card")){
        container.innerHTML = "";
    }

    const draftHTML = buildSessionCardHTML({ id: "", title: "", date: "", summary: "" }, true);
    container.insertAdjacentHTML("afterbegin", draftHTML);

    const draftCard = container.querySelector(".session-card.new-card");
    attachDraftSessionCardListeners(draftCard);
    draftCard.querySelector(".edit-title").focus();
}

function attachDraftSessionCardListeners(card){
    const saveBtn = card.querySelector(".save-btn");
    saveBtn.addEventListener("click", async () => {
        const campaignId = getCampaignIdFromUrl();
        if (!campaignId) return; // button is hidden without a campaign, but guard anyway
        saveBtn.disabled = true; // a second click while saving would create a duplicate

        const session = {
            id: "session_" + Date.now(),
            campaignId: campaignId,
            title: card.querySelector(".edit-title").value.trim() || "Untitled Session",
            date: card.querySelector(".edit-date").value,
            inGameDate: card.querySelector(".edit-ingamedate").value.trim(),
            tags: parseTags(card.querySelector(".edit-tags").value),
            summary: card.querySelector(".edit-summary").value.trim() || "No summary written yet.",
            createdAt: Date.now()
        };

        await saveItem(session.id, session);
        card.remove(); // it's saved now, so renderSessions() shouldn't keep the draft
        await renderSessions();
    });

    card.querySelector(".cancel-btn").addEventListener("click", () => {
        card.remove();
        if (!document.querySelector("#session-list .session-card")){
            renderSessions();
        }
    });
}

window.onload = async function() {
    if (document.getElementById("session-list")) {
        await migrateSessionsToDefaultCampaign();
        await renderSessions();
    }

    const createBtn = document.getElementById("new-session-btn");
    if (createBtn) {
        createBtn.addEventListener("click", addNewSessionCard);
    }
};
