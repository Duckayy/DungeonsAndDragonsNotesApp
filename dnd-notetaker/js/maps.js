// Maps page: upload map pictures, pan and zoom them, and drop pins that link
// to locations from the World page. Leaflet (vendor/leaflet/) does the panning
// and zooming; "L" is the global it creates.
// Rules MR1-MR10: aidlc-docs/construction/4b-maps/functional-design/

const MAP_MAX_SIDE = 2000;           // pixels
const MAP_MAX_IMAGE_LENGTH = 1000000; // characters of image text, about 1 MB
const PIN_SAVE_ERROR = "Couldn't save the pin. Your browser's storage may be full.";

let campaignMaps = [];
let campaignPins = [];
let campaignLocations = [];
let latestMapsRender = 0;

let leafletMap = null;   // the Leaflet map on screen now
let shownMapId = null;   // which of our maps it's showing
let markerLayer = null;  // holds the pins, so they can be redrawn on their own

// What the next click on the map does: null (nothing), or a pin object to
// place there. A pin without an id is a new one.
let pinBeingPlaced = null;

let editedPinId = null; // the saved pin open in the form, if any

// ---- Small helpers ----

// Pins are saved as fractions of the picture (0 = left/top, 1 = right/bottom).
// Leaflet measures upwards from the bottom-left, so y has to be flipped.
function pinToLatLng(pin, map){
    return [(1 - pin.y) * map.height, pin.x * map.width];
}

function latLngToPosition(latLng, map){
    const keepInside = value => Math.min(1, Math.max(0, value));
    return {
        x: keepInside(latLng.lng / map.width),
        y: keepInside(1 - latLng.lat / map.height)
    };
}

// The pin's own label wins, then the name of its location.
function getPinName(pin, locations){
    const location = locations.find(other => other.id === pin.locationId);
    return pin.label || (location ? location.name : "Deleted location");
}

// The new width and height so the long side is at most maxSide, same shape.
function fitInside(width, height, maxSide){
    const scale = Math.min(1, maxSide / Math.max(width, height)); // never enlarge
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale))
    };
}

function showMapStatus(message){
    document.getElementById("map-status").textContent = message;
}

// Runs a save or delete, and tells the user if it fails. Returns true if it worked.
async function tryStorage(action, failMessage){
    try {
        await action();
        return true;
    } catch (error) {
        showMapStatus(failMessage);
        return false;
    }
}

// ---- Loading and choosing a map ----

// The open map is in the URL, so refreshing or sharing the link keeps it.
function getCurrentMap(){
    const mapId = new URLSearchParams(window.location.search).get("map");
    return campaignMaps.find(map => map.id === mapId) || campaignMaps[0] || null;
}

function setMapInUrl(mapId){
    const params = new URLSearchParams(window.location.search);
    params.set("map", mapId);
    history.replaceState(null, "", window.location.pathname + "?" + params.toString());
}

function openMap(mapId){
    setMapInUrl(mapId);
    stopPlacing();
    drawMaps();
}

// Loads everything the page needs, then draws it.
async function renderMaps(){
    const campaignId = getCampaignIdFromUrl();
    if (!campaignId){
        document.getElementById("map-empty").innerHTML =
            `Select a campaign to view its maps. <a href="campaigns.html">Go to Campaigns</a>`;
        return; // the controls start hidden, so they stay hidden
    }

    // Loading takes time, so two redraws can overlap. Only the newest one is
    // allowed to touch the page, otherwise old data could overwrite new.
    const renderId = ++latestMapsRender;
    const [maps, pins, entries] = await Promise.all(
        [loadItems("map_"), loadItems("pin_"), loadItems("world_")]);
    if (renderId !== latestMapsRender) return;

    const inCampaign = note => note.campaignId === campaignId;
    campaignMaps = maps.filter(inCampaign).sort(compareByName);
    campaignPins = pins.filter(inCampaign);
    campaignLocations = entries.filter(entry => inCampaign(entry) && entry.kind === "location").sort(compareByName);
    drawMaps();
}

// ---- Drawing ----

function drawMaps(){
    const map = getCurrentMap();
    document.getElementById("new-map-form").hidden = false;
    document.getElementById("map-viewer").hidden = !map;
    document.getElementById("map-empty").textContent = map ? "" : "No maps yet for this campaign - add one!";

    document.getElementById("map-tabs").innerHTML = campaignMaps.map(other => `
        <button type="button" data-map-id="${escapeHtml(other.id)}"${other === map ? ` class="active" aria-current="true"` : ""}>${escapeHtml(other.name)}</button>`).join("");
    document.querySelectorAll("#map-tabs button").forEach(button => {
        button.addEventListener("click", () => {
            openMap(button.dataset.mapId);
            // The buttons were just rebuilt, so give the new one the keyboard focus.
            document.querySelector("#map-tabs .active").focus();
        });
    });

    if (!map){
        removeLeafletMap();
        return;
    }
    document.getElementById("map-name").value = map.name;
    document.getElementById("map-delete-row").classList.remove("confirming-delete");
    if (shownMapId !== map.id) createLeafletMap(map); // keeps the zoom when only pins changed
    drawPins(map);
}

function removeLeafletMap(){
    if (leafletMap) leafletMap.remove();
    leafletMap = null;
    shownMapId = null;
}

function createLeafletMap(map){
    removeLeafletMap();
    const bounds = [[0, 0], [map.height, map.width]];

    leafletMap = L.map("map-canvas", {
        crs: L.CRS.Simple,  // plain x/y coordinates instead of places on Earth
        minZoom: -10,
        maxZoom: 2,
        zoomSnap: 0.25,     // smaller zoom steps, so the map can fit the box snugly
        maxBounds: L.latLngBounds(bounds).pad(0.25), // stops the map being dragged out of sight
        attributionControl: false // the licence is in vendor/leaflet/LICENSE
    });
    L.imageOverlay(map.image, bounds, { alt: map.name }).addTo(leafletMap);
    leafletMap.fitBounds(bounds);
    leafletMap.setMinZoom(leafletMap.getZoom() - 0.5); // no point zooming out further than this

    markerLayer = L.layerGroup().addTo(leafletMap);
    shownMapId = map.id;
    leafletMap.on("click", event => placePin(event.latlng));
}

function drawPins(map){
    markerLayer.clearLayers();
    campaignPins.filter(pin => pin.mapId === map.id).forEach(pin => {
        const name = getPinName(pin, campaignLocations);
        const marker = L.marker(pinToLatLng(pin, map), {
            // A plain styled element instead of Leaflet's picture (see .map-pin in style.css).
            icon: L.divIcon({ className: "map-pin", iconSize: [18, 18] }),
            title: name // also read out by screen readers
        });
        // Leaflet treats text here as HTML, so it must be escaped.
        marker.bindTooltip(escapeHtml(name), { permanent: true, direction: "top", offset: [0, -8] });
        marker.bindPopup(() => buildPinPopup(pin, name));
        marker.addTo(markerLayer);
    });
}

// ---- Pin popup ----

// Clicking a pin shows its details. Built as a real element (not text), so
// the buttons inside can have listeners.
function buildPinPopup(pin, name){
    const location = campaignLocations.find(other => other.id === pin.locationId);
    const popup = document.createElement("div");

    let linkHTML = "";
    if (location){
        const query = new URLSearchParams({ campaign: getCampaignIdFromUrl(), tab: "location", open: location.id });
        linkHTML = `<p><a href="world.html?${escapeHtml(query.toString())}">Open ${escapeHtml(location.name)}</a></p>`;
    }

    popup.innerHTML = `
        <strong>${escapeHtml(name)}</strong>
        ${buildLineHTML("field-description", location && location.description)}
        ${linkHTML}
        <div class="pin-actions">
            <button type="button" class="pin-edit-btn">Edit</button>
            <button type="button" class="pin-move-btn">Move</button>
            <button type="button" class="pin-delete-btn">Delete</button>
        </div>
        ${DELETE_CONFIRM_HTML}`;

    popup.querySelector(".pin-edit-btn").addEventListener("click", () => {
        leafletMap.closePopup();
        showPinForm(pin);
    });
    popup.querySelector(".pin-move-btn").addEventListener("click", () => {
        leafletMap.closePopup();
        startPlacing(pin, `Click the map where "${name}" should go.`);
    });
    popup.querySelector(".pin-delete-btn").addEventListener("click", () => popup.classList.add("confirming-delete"));
    popup.querySelector(".cancel-delete-btn").addEventListener("click", () => popup.classList.remove("confirming-delete"));
    popup.querySelector(".confirm-delete-btn").addEventListener("click", () => deletePin(pin.id));
    return popup;
}

async function deletePin(pinId){
    // The form and placing mode each hold a copy of the pin. Close them if
    // it's this one, or saving that copy later would bring the pin back.
    if (pinBeingPlaced && pinBeingPlaced.id === pinId) stopPlacing();
    if (editedPinId === pinId) hidePinForm();

    if (await tryStorage(() => deleteItem(pinId), "Couldn't delete the pin.")) await renderMaps();
}

// ---- Adding, editing and moving pins ----

// The form under the map. pin is {} for a new pin.
function showPinForm(pin){
    stopPlacing();
    showMapStatus("");
    editedPinId = pin.id || null;
    const form = document.getElementById("pin-form");
    const options = buildPinLocationOptionsHTML(pin.locationId);

    form.innerHTML = `
        <h2>${pin.id ? "Edit Pin" : "New Pin"}</h2>
        <label>Location <select id="pin-location">${options}</select></label>
        <label>Label <input type="text" id="pin-label" value="${escapeHtml(pin.label || "")}" placeholder="Uses the location's name"></label>
        <button type="submit" class="save-btn">${pin.id ? "Save" : "Choose a spot"}</button>
        <button type="button" class="cancel-btn">Cancel</button>`;
    form.hidden = false;
    form.querySelector(".cancel-btn").addEventListener("click", hidePinForm);
    form.querySelector("#pin-location").focus();

    // .onsubmit (not addEventListener) so each new form replaces the last handler.
    form.onsubmit = async (event) => {
        event.preventDefault(); // stop the browser from reloading the page
        const edited = {
            ...pin,
            locationId: form.querySelector("#pin-location").value,
            label: form.querySelector("#pin-label").value.trim()
        };
        if (!edited.locationId && !edited.label){
            showMapStatus("Pick a location or type a label first.");
            return;
        }

        if (edited.id){
            if (!(await savePin(edited))) return; // keep the form open so nothing is lost
            hidePinForm();
        } else {
            hidePinForm();
            startPlacing(edited, "Click the map where the pin should go.");
        }
    };
}

function buildPinLocationOptionsHTML(selectedId){
    const options = campaignLocations.map(location =>
        `<option value="${escapeHtml(location.id)}"${location.id === selectedId ? " selected" : ""}>${escapeHtml(location.name)}</option>`).join("");
    return `<option value="">None (label only)</option>${options}`;
}

function hidePinForm(){
    editedPinId = null;
    document.getElementById("pin-form").hidden = true;
    showMapStatus("");
}

function startPlacing(pin, message){
    hidePinForm();
    pinBeingPlaced = pin;
    showMapStatus(message);
    document.getElementById("map-canvas").classList.add("placing-pin");
    document.getElementById("cancel-placing-btn").hidden = false;
}

function stopPlacing(){
    if (pinBeingPlaced) showMapStatus("");
    pinBeingPlaced = null;
    document.getElementById("map-canvas").classList.remove("placing-pin");
    document.getElementById("cancel-placing-btn").hidden = true;
}

// Runs on every click on the map, but only acts while a pin is being placed.
async function placePin(latLng){
    if (!pinBeingPlaced) return;
    const pin = pinBeingPlaced;
    const map = getCurrentMap();
    stopPlacing(); // right away, so a double click can't place it twice

    const saved = await savePin({
        id: "pin_" + Date.now(),
        campaignId: map.campaignId,
        mapId: map.id,
        createdAt: Date.now(),
        ...pin, // when moving, the pin's own id and dates replace the ones above
        ...latLngToPosition(latLng, map)
    });
    if (!saved && !pin.id){
        showPinForm(pin); // give back what was typed for the new pin, so it can be retried
        showMapStatus(PIN_SAVE_ERROR);
    }
}

async function savePin(pin){
    const saved = await tryStorage(() => saveItem(pin.id, pin), PIN_SAVE_ERROR);
    if (saved) await renderMaps();
    return saved;
}

// ---- Adding, renaming and deleting maps ----

// Shrinks a picture until its text form is small enough to save. Lowers the
// quality first, then the size, because map labels need the detail.
async function shrinkMapImage(file){
    const picture = await createImageBitmap(file); // fails if it isn't a picture
    let maxSide = MAP_MAX_SIDE;

    while (true){
        const { width, height } = fitInside(picture.width, picture.height, maxSide);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff"; // JPEG has no transparency, so give it a background
        context.fillRect(0, 0, width, height);
        context.drawImage(picture, 0, 0, width, height);

        for (const quality of [0.85, 0.7, 0.55]){
            const image = canvas.toDataURL("image/jpeg", quality);
            if (image.length <= MAP_MAX_IMAGE_LENGTH) return { image, width, height };
        }
        maxSide = Math.round(maxSide * 0.8);
    }
}

async function addMap(event){
    event.preventDefault(); // stop the browser from reloading the page
    const form = event.target;
    const nameInput = document.getElementById("new-map-name");
    const file = document.getElementById("new-map-file").files[0];
    const saveBtn = form.querySelector("button");

    saveBtn.disabled = true; // a second click would add the map twice
    showMapStatus("Adding map...");
    try {
        let picture;
        try {
            picture = await shrinkMapImage(file);
        } catch (error) {
            showMapStatus("That file isn't a picture this browser can open.");
            return;
        }

        const map = {
            id: "map_" + Date.now(),
            campaignId: getCampaignIdFromUrl(),
            name: nameInput.value.trim() || "Unnamed Map",
            ...picture,
            createdAt: Date.now()
        };
        if (!(await tryStorage(() => saveItem(map.id, map),
            "Couldn't save the map. Your browser's storage may be full, so try deleting a map you don't need."))) return;

        form.reset();
        showMapStatus("");
        await renderMaps();
        openMap(map.id);
    } finally {
        saveBtn.disabled = false; // runs however we left the block above
    }
}

async function renameMap(){
    const map = getCurrentMap();
    const name = document.getElementById("map-name").value.trim() || "Unnamed Map";
    setMapInUrl(map.id); // stay on this map even if its place in the order changes
    if (!(await tryStorage(() => saveItem(map.id, { ...map, name }), "Couldn't rename the map."))) return;

    // Only the tab's text changes here. Clicking another tab is what ends the
    // typing, and rebuilding the tabs in the middle of that click would lose it.
    map.name = name;
    const tab = document.querySelector(`#map-tabs [data-map-id="${map.id}"]`);
    if (tab) tab.textContent = name;
    if (getCurrentMap() === map) document.getElementById("map-name").value = name;
    showMapStatus("Renamed.");
}

async function deleteMap(){
    const map = getCurrentMap();
    stopPlacing();
    hidePinForm();
    await tryStorage(async () => {
        // Pins first: if something fails halfway, the map is still there to retry.
        for (const pin of campaignPins.filter(pin => pin.mapId === map.id)) await deleteItem(pin.id);
        await deleteItem(map.id);
    }, "Couldn't delete the map.");
    await renderMaps();
}

// ---- Page setup ----

window.addEventListener("load", function(){
    renderMaps();

    document.getElementById("new-map-form").addEventListener("submit", addMap);
    document.getElementById("map-name").addEventListener("change", renameMap);
    document.getElementById("new-pin-btn").addEventListener("click", () => showPinForm({}));
    document.getElementById("cancel-placing-btn").addEventListener("click", stopPlacing);

    const deleteRow = document.getElementById("map-delete-row");
    document.getElementById("map-delete-btn").addEventListener("click", () => deleteRow.classList.add("confirming-delete"));
    deleteRow.querySelector(".cancel-delete-btn").addEventListener("click", () => deleteRow.classList.remove("confirming-delete"));
    deleteRow.querySelector(".confirm-delete-btn").addEventListener("click", deleteMap);
});
