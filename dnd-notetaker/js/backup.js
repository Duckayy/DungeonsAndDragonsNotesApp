// Backup: download every note as one JSON file, and load that file back in.
// Used by pages/campaigns.html. Needs js/storage.js to be loaded first.

const BACKUP_APP_NAME = "dnd-notetaker";
const BACKUP_VERSION = 1;
const BACKUP_PREFIXES = ["campaign_", "session_", "char_", "world_", "map_", "pin_"];

// Only letters, numbers, _ and - are allowed after the prefix. Ids end up in
// HTML attributes and URLs, so an edited file must not sneak other characters in.
const BACKUP_KEY_PATTERN = /^(campaign|session|char|world|map|pin)_[A-Za-z0-9_-]+$/;
// What a note may link to. The database has the same rule (0004_links.sql).
const BACKUP_LINK_PATTERN = /^(session|char|world)_[A-Za-z0-9_-]+$/;

// Every field in our data models that should hold plain text.
const BACKUP_TEXT_FIELDS = ["name", "title", "description", "summary", "date", "inGameDate",
    "race", "class", "location", "notes",
    "holder", "quantity", "foundAt", "giver", "reward", "partyGold", "label"];

// Portraits and maps must be image data made by this app, never a link to another site.
const BACKUP_IMAGE_PATTERN = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

// ---- Export ----

// Collects every saved note into one object, ready to be turned into JSON.
async function buildBackup(){
    const items = {};
    for (const prefix of BACKUP_PREFIXES){
        (await loadItems(prefix)).forEach(item => { items[item.id] = item; });
    }

    return {
        app: BACKUP_APP_NAME,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        items: items
    };
}

// Browsers download generated data through a temporary link that we click in code.
async function downloadBackup(){
    const backup = await buildBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `dnd-notes-backup-${toDateString(Date.now())}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    // Free the memory, but only after the browser has had time to start the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return Object.keys(backup.items).length;
}

// ---- Import ----

// Turns the file's text into a backup object. Throws an Error with a
// user-friendly message if anything looks wrong, before any note is touched.
function parseBackup(text){
    let backup;
    try {
        backup = JSON.parse(text);
    } catch (error) {
        throw new Error("That file isn't valid JSON.");
    }

    if (!isPlainObject(backup) || backup.app !== BACKUP_APP_NAME || !isPlainObject(backup.items)){
        throw new Error("That file isn't a D&D Notes backup.");
    }
    if (backup.version !== BACKUP_VERSION){
        throw new Error("That backup was made by a different version of the app.");
    }

    Object.keys(backup.items).forEach(key => {
        if (!isValidBackupItem(key, backup.items[key])){
            throw new Error("That backup has a damaged note in it, so nothing was imported.");
        }
    });

    return backup;
}

function isPlainObject(value){
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidBackupItem(key, item){
    if (!BACKUP_KEY_PATTERN.test(key)) return false;
    if (!isPlainObject(item) || item.id !== key) return false;

    // Optional fields may be missing, but if present they need the right type.
    const textIsValid = BACKUP_TEXT_FIELDS.every(field =>
        item[field] === undefined || typeof item[field] === "string");
    const tagsAreValid = item.tags === undefined ||
        (Array.isArray(item.tags) && item.tags.every(tag => typeof tag === "string"));
    const datesAreValid = [item.createdAt, item.updatedAt].every(date => date === undefined || Number.isFinite(date));
    // Locations are world entries, so their ids start with world_.
    const isLocationOrBlank = value => value === undefined || value === "" ||
        (typeof value === "string" && value.startsWith("world_") && BACKUP_KEY_PATTERN.test(value));
    const linksAreValid = item.links === undefined ||
        (Array.isArray(item.links) && item.links.every(id => typeof id === "string" && BACKUP_LINK_PATTERN.test(id)));
    const campaignIsValid = item.campaignId === undefined ||
        (typeof item.campaignId === "string" && BACKUP_KEY_PATTERN.test(item.campaignId));

    // Characters and world entries both have a type and status, with different choices.
    const isWorldEntry = key.startsWith("world_");
    const kindIsValid = !isWorldEntry || WORLD_KINDS.includes(item.kind);
    const typeIsValid = item.type === undefined ||
        (isWorldEntry ? LOCATION_TYPES : CHARACTER_TYPES).includes(item.type);
    const statusIsValid = item.status === undefined ||
        (isWorldEntry ? QUEST_STATUSES : CHARACTER_STATUSES).includes(item.status);
    const parentIsValid = isLocationOrBlank(item.parentId);
    const portraitIsValid = item.portrait === undefined || item.portrait === "" ||
        (typeof item.portrait === "string" && BACKUP_IMAGE_PATTERN.test(item.portrait));

    if (key.startsWith("map_") && !isValidBackupMap(item)) return false;
    if (key.startsWith("pin_") && !isValidBackupPin(item)) return false;

    return textIsValid && tagsAreValid && datesAreValid && linksAreValid && isLocationOrBlank(item.locationId) && campaignIsValid &&
        kindIsValid && typeIsValid && statusIsValid && parentIsValid && portraitIsValid;
}

// A map can't be drawn without its picture and size, so these are required.
function isValidBackupMap(map){
    return typeof map.image === "string" && BACKUP_IMAGE_PATTERN.test(map.image) &&
        map.image.length <= MAP_MAX_IMAGE_LENGTH &&
        Number.isInteger(map.width) && map.width > 0 &&
        Number.isInteger(map.height) && map.height > 0;
}

function isValidBackupPin(pin){
    const isFraction = value => Number.isFinite(value) && value >= 0 && value <= 1;
    const isKey = value => typeof value === "string" && BACKUP_KEY_PATTERN.test(value);
    return isFraction(pin.x) && isFraction(pin.y) && isKey(pin.mapId) &&
        (pin.locationId === undefined || pin.locationId === "" || isKey(pin.locationId));
}

// Sorts the backup's keys into new notes and notes that differ from what's
// saved now. Identical notes are in neither list - there's nothing to do.
async function compareBackup(backup){
    const saved = (await buildBackup()).items;
    const added = [];
    const conflicts = [];

    Object.keys(backup.items).forEach(key => {
        const current = saved[key];
        if (current === undefined){
            added.push(key);
        } else if (!hasSameContent(current, backup.items[key])){
            conflicts.push(key);
        }
    });

    return { added, conflicts };
}

// Compares field by field, because the same note can have its fields saved in
// a different order (which would make the raw JSON text look different).
function hasSameContent(a, b){
    const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...fields].every(field => JSON.stringify(a[field]) === JSON.stringify(b[field]));
}

// Saves the given keys from the backup. If one save fails (for example the
// browser's storage is full), undoes the earlier ones so it's all or nothing.
async function writeBackupItems(backup, keys){
    const previous = {};
    for (const key of keys) previous[key] = await loadItem(key);

    try {
        for (const key of keys) await saveItem(key, backup.items[key]);
    } catch (error) {
        // Delete first to free up space, then put the old versions back.
        for (const key of keys) await deleteItem(key);
        for (const key of keys){
            if (previous[key] !== null) await saveItem(key, previous[key]);
        }
        throw new Error("There wasn't enough browser storage, so nothing was imported.");
    }
}

// ---- Page wiring ----

function countNotes(count){
    return `${count} note${count === 1 ? "" : "s"}`;
}

function showBackupStatus(message){
    document.getElementById("backup-status").textContent = message;
}

async function finishImport(backup, keys){
    try {
        await writeBackupItems(backup, keys);
    } catch (error) {
        showBackupStatus(error.message);
        return;
    }

    // Older sessions without a campaign get attached to the default one.
    await migrateSessionsToDefaultCampaign();
    await renderCampaigns("campaign-list");
    showBackupStatus(keys.length === 0
        ? "Nothing to import. Your notes were left as they are."
        : `Imported ${countNotes(keys.length)}.`);
}

// Shown only when a note exists in both places with different content.
function askAboutConflicts(backup, added, conflicts){
    const box = document.getElementById("backup-conflict");
    document.getElementById("backup-conflict-text").textContent =
        `${countNotes(conflicts.length)} already here with different content. Which version do you want?`;
    box.hidden = false;

    // .onclick (not addEventListener) so a second import replaces the old
    // handlers instead of stacking on top of them.
    document.getElementById("backup-keep-btn").onclick = () => {
        box.hidden = true;
        finishImport(backup, added);
    };
    document.getElementById("backup-replace-btn").onclick = () => {
        box.hidden = true;
        finishImport(backup, added.concat(conflicts));
    };
    document.getElementById("backup-cancel-btn").onclick = () => {
        box.hidden = true;
        showBackupStatus("Import canceled. Nothing changed.");
    };
}

async function handleBackupFile(file){
    // Clear anything left over from an earlier import.
    document.getElementById("backup-conflict").hidden = true;
    showBackupStatus("");

    // Undoing a half-finished import isn't safe over a network yet. Unit 0e
    // builds the online version.
    if (isCloudEnabled()){
        showBackupStatus("Importing into an online account isn't available yet.");
        return;
    }

    try {
        const backup = parseBackup(await file.text()); // reading a file takes time, so wait for it
        const { added, conflicts } = await compareBackup(backup);

        if (conflicts.length > 0){
            askAboutConflicts(backup, added, conflicts);
        } else {
            await finishImport(backup, added);
        }
    } catch (error) {
        showBackupStatus(error.message);
    }
}

window.addEventListener("load", function(){
    const exportBtn = document.getElementById("export-btn");
    const importBtn = document.getElementById("import-btn");
    const fileInput = document.getElementById("import-file");
    if (!exportBtn || !importBtn || !fileInput) return;

    exportBtn.addEventListener("click", async () => {
        showBackupStatus(`Exported ${countNotes(await downloadBackup())}.`);
    });

    // The real file input is hidden; our styled button opens it.
    importBtn.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", () => {
        const file = fileInput.files[0];
        if (file) handleBackupFile(file);
        fileInput.value = ""; // lets the same file be picked twice in a row
    });
});
