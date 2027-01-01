// Session Detail Panel - OneNote-style side drawer for viewing/editing a
// session, opened by double-clicking a session card (see js/sessions.js).
// The characters page reuses it by swapping in its own noteType (see
// js/characters.js), so "session" below means "whichever note is open".
// Supports multiple tabs in one pane, and dragging a tab out to split into
// up to 3 side-by-side panes. See aidlc-docs/construction/session-detail-panel/
// for the full design (business rules BR1-BR20, flows, etc.).
//
// panes[0] is always the "main" pane (the one double-clicking a session adds
// tabs to). Every other pane is a single-tab pane created by dragging a tab
// out (detachToSplit) - drag-to-split never adds a second tab to a pane that
// already came from a split, only the main pane grows via open().

// Everything the panel needs to know about one kind of note.
const SESSION_NOTE_TYPE = {
    prefix: "session_",
    nameField: "title",             // the field shown on the tab
    defaultName: "Untitled Session",
    refreshList: () => renderSessions(), // runs after each autosave
    buildFieldsHTML(session){
        const tagsValue = Array.isArray(session.tags) ? session.tags.join(", ") : (session.tags || "");
        return `
                <label>Title</label>
                <input type="text" class="panel-field" data-field="title" value="${escapeHtml(session.title || "")}" data-testid="session-panel-title-input">
                <label>Date</label>
                <input type="date" class="panel-field" data-field="date" value="${escapeHtml(session.date || "")}" data-testid="session-panel-date-input">
                <label>In-Game Date</label>
                <input type="text" class="panel-field" data-field="inGameDate" value="${escapeHtml(session.inGameDate || "")}" data-testid="session-panel-ingamedate-input">
                <label>Tags (comma-separated)</label>
                <input type="text" class="panel-field" data-field="tags" value="${escapeHtml(tagsValue)}" data-testid="session-panel-tags-input">
                <label>Summary</label>
                <textarea class="panel-field panel-summary-input" data-field="summary" data-testid="session-panel-summary-input">${escapeHtml(session.summary || "")}</textarea>`;
    },
    attachListeners(){} // sessions have no extra buttons in the panel
};

const SessionPanel = {
    noteType: SESSION_NOTE_TYPE,
    panes: [],
    MAX_PANES: 3,
    SAVE_DEBOUNCE_MS: 1500,

    _sessions: {},     // sessionId -> last loaded/saved copy. render() can't wait
                       // for storage, so open sessions are loaded into here first
    _drafts: {},       // sessionId -> in-progress edited session object
    _saveTimers: {},   // sessionId -> setTimeout id
    _paneCounter: 0,
    _dragState: null,  // { sessionId, originPaneId } while a tab drag is in progress

    // ---- URL state (BR19, BR20) ----

    async initFromURL(){
        const params = new URLSearchParams(window.location.search);
        const requestedIds = (params.get("open") || "").split(",")
            .filter(id => id.startsWith(this.noteType.prefix)); // ignore other kinds of note
        const loaded = await Promise.all(requestedIds.map(id => loadItem(id)));
        await refreshLinkableNotes(); // for the links section (js/links.js)
        requestedIds.forEach((id, index) => {
            if (loaded[index]) this._sessions[id] = loaded[index];
        });

        const openIds = requestedIds.filter(id => this._sessions[id]); // skips deleted sessions
        const splitIds = (params.get("split") || "").split(",").filter(Boolean)
            .filter(id => openIds.includes(id));

        this.panes = [];

        const mainTabs = openIds.filter(id => !splitIds.includes(id));
        if (mainTabs.length > 0){
            this.panes.push(this._newPane(mainTabs, mainTabs[mainTabs.length - 1]));
        }
        splitIds.forEach(id => {
            if (this.panes.length < this.MAX_PANES){
                this.panes.push(this._newPane([id], id));
            }
        });

        this.render();
    },

    _syncURL(){
        const params = new URLSearchParams(window.location.search);
        const openIds = this.panes.flatMap(pane => pane.tabs);
        const splitIds = this.panes.slice(1).map(pane => pane.tabs[0]);

        if (openIds.length > 0){
            params.set("open", openIds.join(","));
        } else {
            params.delete("open");
        }
        if (splitIds.length > 0){
            params.set("split", splitIds.join(","));
        } else {
            params.delete("split");
        }

        const newUrl = window.location.pathname + "?" + params.toString();
        history.replaceState(null, "", newUrl);
    },

    _newPane(tabs, activeTabSessionId){
        this._paneCounter++;
        return { paneId: "pane_" + this._paneCounter, tabs, activeTabSessionId, widthPx: null };
    },

    // ---- Opening / switching / closing tabs (BR1-BR4) ----

    async open(sessionId){
        // Load first, then change the panes in one go. Checking for an existing
        // tab before this wait could let a fast double open add the tab twice.
        const session = await loadItem(sessionId);
        if (!session) return;
        await refreshLinkableNotes(); // for the links section (js/links.js)
        this._sessions[sessionId] = session;

        const existingPane = this.panes.find(pane => pane.tabs.includes(sessionId));
        if (existingPane){
            existingPane.activeTabSessionId = sessionId;
            this.render();
            this._syncURL();
            return;
        }

        let mainPane = this.panes[0];
        if (!mainPane){
            if (this.panes.length >= this.MAX_PANES) return; // at cap, nowhere to open it
            mainPane = this._newPane([], null);
            this.panes.unshift(mainPane);
        }
        mainPane.tabs.push(sessionId);
        mainPane.activeTabSessionId = sessionId;

        this.render();
        this._syncURL();
    },

    switchTab(sessionId){
        const pane = this.panes.find(p => p.tabs.includes(sessionId));
        if (!pane) return;
        pane.activeTabSessionId = sessionId;
        this.render();
    },

    async closeTab(sessionId){
        const findPaneIndex = () => this.panes.findIndex(pane => pane.tabs.includes(sessionId));
        if (findPaneIndex() === -1) return; // not open - nothing to do (safe to call unconditionally)

        // Wait for the save. If it fails, we stop here and the tab stays open
        // with the user's text still in it.
        await this._flushSave(sessionId);

        const paneIndex = findPaneIndex(); // look again: panes may have changed while saving
        if (paneIndex === -1) return;
        this._clearDraft(sessionId);
        delete this._sessions[sessionId];

        const pane = this.panes[paneIndex];
        const tabIndex = pane.tabs.indexOf(sessionId);
        pane.tabs.splice(tabIndex, 1);

        if (pane.tabs.length === 0){
            this.panes.splice(paneIndex, 1); // BR3/BR8: empty pane disappears, others reflow
        } else if (pane.activeTabSessionId === sessionId){
            pane.activeTabSessionId = pane.tabs[Math.max(0, tabIndex - 1)]; // BR2
        }

        this.render();
        this._syncURL();
    },

    // ---- Split view (BR5-BR8) ----

    detachToSplit(sessionId, dropIndex){
        const originIndex = this.panes.findIndex(pane => pane.tabs.includes(sessionId));
        if (originIndex === -1) return;

        const originPane = this.panes[originIndex];
        const willEmptyOrigin = originPane.tabs.length === 1;
        const paneCountAfterRemoval = this.panes.length - (willEmptyOrigin ? 1 : 0);
        if (paneCountAfterRemoval >= this.MAX_PANES) return; // BR5: at cap, no-op/snap-back

        const tabIndex = originPane.tabs.indexOf(sessionId);
        originPane.tabs.splice(tabIndex, 1);
        if (originPane.tabs.length === 0){
            this.panes.splice(originIndex, 1);
            if (dropIndex > originIndex) dropIndex--; // account for the shifted array
        } else if (originPane.activeTabSessionId === sessionId){
            originPane.activeTabSessionId = originPane.tabs[Math.max(0, tabIndex - 1)];
        }

        const newPane = this._newPane([sessionId], sessionId);
        this.panes.splice(Math.min(dropIndex, this.panes.length), 0, newPane);

        this.render();
        this._syncURL();
    },

    mergeSplit(sessionId, targetPaneId){
        const originIndex = this.panes.findIndex(pane => pane.tabs.includes(sessionId));
        if (originIndex === -1) return;
        const originPane = this.panes[originIndex];
        if (originPane.paneId === targetPaneId) return; // BR7: dropping into its own pane is a no-op

        this.panes.splice(originIndex, 1);

        const targetPane = this.panes.find(p => p.paneId === targetPaneId) || this.panes[0];
        if (!targetPane) return; // was the only pane - nothing to merge into

        targetPane.tabs.push(sessionId);
        targetPane.activeTabSessionId = sessionId;

        this.render();
        this._syncURL();
    },

    // ---- Resize (in-memory only, not URL-persisted) ----

    resize(paneId, widthPx){
        const pane = this.panes.find(p => p.paneId === paneId);
        if (!pane) return;
        const clamped = Math.max(240, Math.min(widthPx, window.innerWidth * 0.9));
        pane.widthPx = clamped;

        const paneEl = document.querySelector(`.panel-pane[data-pane-id="${paneId}"]`);
        if (paneEl) paneEl.style.width = clamped + "px";
    },

    // ---- Field editing & autosave (BR9-BR14) ----
    // Deliberately does NOT call render() - the pane the user is typing in is
    // already showing what they typed; rebuilding the DOM here would blow
    // away their cursor position mid-keystroke.

    handleFieldChange(sessionId, field, value){
        const current = this._getSessionData(sessionId) || { id: sessionId };
        this._drafts[sessionId] = { ...current, [field]: value };

        if (this._saveTimers[sessionId]) clearTimeout(this._saveTimers[sessionId]);
        this._saveTimers[sessionId] = setTimeout(() => {
            this._flushSave(sessionId);
        }, this.SAVE_DEBOUNCE_MS);
    },

    async _flushSave(sessionId){
        if (this._saveTimers[sessionId]){
            clearTimeout(this._saveTimers[sessionId]);
            delete this._saveTimers[sessionId];
        }

        const draft = this._drafts[sessionId];
        if (!draft) return;
        if (!(await loadItem(sessionId))) return; // BR14: session was deleted, don't recreate it

        const toSave = { ...draft };
        const { nameField, defaultName } = this.noteType;
        toSave[nameField] = (toSave[nameField] || "").trim() || defaultName; // BR12
        if (typeof toSave.tags === "string"){
            toSave.tags = toSave.tags.split(",").map(s => s.trim()).filter(Boolean); // BR13
        }

        toSave.updatedAt = Date.now(); // for "Recently edited" on the dashboard
        await saveItem(sessionId, toSave);
        this._sessions[sessionId] = toSave;
        await this.noteType.refreshList(); // list card reflects the edit; panel DOM is untouched
        this._updateTabLabel(sessionId, toSave[nameField]); // keep the tab bar's title in sync without a full render()
        await refreshLinkableNotes();
        redrawLinkSections(); // other open notes may mention this one
    },

    _updateTabLabel(sessionId, title){
        const tabEl = document.querySelector(`.pane-tab[data-session-id="${sessionId}"] span:first-child`);
        if (tabEl) tabEl.textContent = title;
    },

    _clearDraft(sessionId){
        delete this._drafts[sessionId];
        if (this._saveTimers[sessionId]){
            clearTimeout(this._saveTimers[sessionId]);
            delete this._saveTimers[sessionId];
        }
    },

    // Returns a promise that finishes once every pending edit is saved.
    _flushAll(){
        return Promise.all(Object.keys(this._saveTimers).map(sessionId => this._flushSave(sessionId)));
    },

    // ---- Rendering ----

    render(){
        const container = document.getElementById("session-panel-container");
        if (!container) return;

        if (this.panes.length === 0){
            container.innerHTML = "";
            return;
        }

        // Drop zones stay in the DOM whenever there's room for another pane
        // (BR5) - they're just visually thin until a drag highlights them
        // (see .drop-zone-active in CSS). Deliberately NOT gated on
        // _dragState: re-rendering mid-drag would remove the tab element
        // that's actively being dragged and cancel the browser's drag
        // operation, so dragstart/dragend never call render().
        const dropZonesEnabled = this.panes.length < this.MAX_PANES;
        let html = "";
        if (dropZonesEnabled) html += this._buildDropZoneHTML(0);

        this.panes.forEach((pane, index) => {
            html += this._buildPaneHTML(pane);
            if (dropZonesEnabled) html += this._buildDropZoneHTML(index + 1);
        });

        container.innerHTML = html;
        this._attachPaneListeners(container);
    },

    _buildDropZoneHTML(dropIndex){
        return `<div class="pane-drop-zone" data-drop-index="${dropIndex}" data-testid="session-panel-drop-zone"></div>`;
    },

    _buildPaneHTML(pane){
        const widthStyle = pane.widthPx ? ` style="width:${pane.widthPx}px;"` : "";
        const tabsHTML = pane.tabs.map(sessionId => {
            const session = this._getSessionData(sessionId);
            const isActive = sessionId === pane.activeTabSessionId;
            return `
                <div class="pane-tab${isActive ? " active-tab" : ""}" draggable="true"
                     data-session-id="${sessionId}" data-pane-id="${pane.paneId}"
                     data-testid="session-panel-tab">
                    <span>${escapeHtml(session ? session[this.noteType.nameField] : this.noteType.defaultName)}</span>
                    <span class="pane-tab-close" data-testid="session-panel-tab-close">&times;</span>
                </div>`;
        }).join("");

        const activeSession = this._getSessionData(pane.activeTabSessionId) || {};

        return `
        <div class="panel-pane" data-pane-id="${pane.paneId}"${widthStyle}>
            <div class="pane-resize-handle" data-pane-id="${pane.paneId}" data-testid="session-panel-resize-handle"></div>
            <div class="pane-tab-bar" data-pane-id="${pane.paneId}">${tabsHTML}</div>
            <div class="pane-content" data-session-id="${pane.activeTabSessionId}">${this.noteType.buildFieldsHTML(activeSession)}${buildLinksSectionHTML(activeSession)}
            </div>
        </div>`;
    },

    _getSessionData(sessionId){
        if (!sessionId) return null;
        return this._drafts[sessionId] || this._sessions[sessionId];
    },

    // ---- Event wiring ----

    _attachPaneListeners(container){
        container.querySelectorAll(".pane-tab").forEach(tabEl => {
            const sessionId = tabEl.dataset.sessionId;
            const paneId = tabEl.dataset.paneId;

            tabEl.addEventListener("click", (event) => {
                if (event.target.closest(".pane-tab-close")) return;
                this.switchTab(sessionId);
            });

            tabEl.querySelector(".pane-tab-close").addEventListener("click", (event) => {
                event.stopPropagation();
                this.closeTab(sessionId);
            });

            tabEl.addEventListener("dragstart", () => {
                this._dragState = { sessionId, originPaneId: paneId };
            });

            tabEl.addEventListener("dragend", () => {
                this._dragState = null;
                container.querySelectorAll(".drop-zone-active").forEach(el => el.classList.remove("drop-zone-active"));
            });
        });

        container.querySelectorAll(".pane-drop-zone").forEach(zoneEl => {
            zoneEl.addEventListener("dragover", (event) => {
                event.preventDefault();
                zoneEl.classList.add("drop-zone-active");
            });
            zoneEl.addEventListener("dragleave", () => {
                zoneEl.classList.remove("drop-zone-active");
            });
            zoneEl.addEventListener("drop", (event) => {
                event.preventDefault();
                if (!this._dragState) return;
                const dropIndex = parseInt(zoneEl.dataset.dropIndex, 10);
                this.detachToSplit(this._dragState.sessionId, dropIndex);
                this._dragState = null;
            });
        });

        container.querySelectorAll(".pane-tab-bar").forEach(barEl => {
            const paneId = barEl.dataset.paneId;
            barEl.addEventListener("dragover", (event) => {
                if (this._dragState && this._dragState.originPaneId !== paneId) event.preventDefault();
            });
            barEl.addEventListener("drop", (event) => {
                if (!this._dragState || this._dragState.originPaneId === paneId) return;
                event.preventDefault();
                this.mergeSplit(this._dragState.sessionId, paneId);
                this._dragState = null;
            });
        });

        container.querySelectorAll(".pane-resize-handle").forEach(handleEl => {
            handleEl.addEventListener("mousedown", (event) => {
                event.preventDefault();
                const paneId = handleEl.dataset.paneId;
                const paneEl = handleEl.closest(".panel-pane");
                const startX = event.clientX;
                const startWidth = paneEl.getBoundingClientRect().width;

                const onMouseMove = (moveEvent) => {
                    const delta = startX - moveEvent.clientX; // dragging left = wider (panel is right-anchored)
                    this.resize(paneId, startWidth + delta);
                };
                const onMouseUp = () => {
                    document.removeEventListener("mousemove", onMouseMove);
                    document.removeEventListener("mouseup", onMouseUp);
                };
                document.addEventListener("mousemove", onMouseMove);
                document.addEventListener("mouseup", onMouseUp);
            });
        });

        container.querySelectorAll(".panel-field").forEach(fieldEl => {
            const sessionId = fieldEl.closest(".pane-content").dataset.sessionId;
            fieldEl.addEventListener("input", () => {
                this.handleFieldChange(sessionId, fieldEl.dataset.field, fieldEl.value);
            });
        });

        this.noteType.attachListeners(container);
        attachLinkListeners(container);
    }
};

// BR11: flush pending autosaves on tab close (handled in closeTab/mergeSplit's
// origin removal path is a no-op here since sessions keep their drafts unless
// closed) and on navigating away entirely.
window.addEventListener("beforeunload", () => SessionPanel._flushAll());

window.addEventListener("load", function(){
    if (document.getElementById("session-panel-container")){
        SessionPanel.initFromURL();
    }
});
