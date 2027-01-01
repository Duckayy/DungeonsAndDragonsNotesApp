//Storage for data
//
// These functions are async: they return a Promise, so callers must use
// "await" to get the real value. localStorage doesn't need this, but Supabase
// does, because it has to wait for the network.
//
// Each one uses Supabase if js/config.js is filled in (see js/cloudStorage.js),
// and this browser's localStorage if not.


async function saveItem(key, data){
    if (isCloudEnabled()) return cloudSaveItem(key, data);
    //set key
    //assign data to a string
    let asString = JSON.stringify(data)
    //Saves the new string to local storage
    localStorage.setItem(key,asString)
}

async function loadItem(key){
    if (isCloudEnabled()) return cloudLoadItem(key);
    //get string
    let asString = localStorage.getItem(key)
    //turn string into object
    let asObject = JSON.parse(asString)
    //return object
    return asObject
}

async function deleteItem(key){
    if (isCloudEnabled()) return cloudDeleteItem(key);
    //find item and delete
    localStorage.removeItem(key)

}

async function listItems(prefix){
    if (isCloudEnabled()) return (await cloudLoadItems(prefix)).map(item => item.id);
    //Create variables
    //finds how many items in that list
    //loop to print or get every item within that list
    let myList = []
    for (let i = 0; i < localStorage.length; i++){
        let key = localStorage.key(i)
        if (key.startsWith(prefix)){
            myList.push(key)
        }
    }

    return myList

}

// Loads every item whose key starts with prefix, as objects (not keys).
// Use this for lists: on Supabase it's a single request, where
// listItems() + loadItem() would be one request per note.
async function loadItems(prefix){
    if (isCloudEnabled()) return cloudLoadItems(prefix);
    const keys = await listItems(prefix);
    return Promise.all(keys.map(key => loadItem(key)));
}

const DEFAULT_CAMPAIGN_ID = "campaign_default";

// The only values a character's type and status can have. Kept here because
// both js/characters.js and js/backup.js check against them.
const CHARACTER_TYPES = ["PC", "NPC"];
const CHARACTER_STATUSES = ["alive", "dead", "missing", "unknown"];

// The same for world entries (js/world.js).
const WORLD_KINDS = ["location", "faction", "lore", "item", "quest"];
const LOCATION_TYPES = ["city", "dungeon", "region", "tavern", "wilderness", "other"];
const QUEST_STATUSES = ["open", "completed", "failed"];

// The longest a map picture's text can be, about 1 MB. Used by js/maps.js and
// js/backup.js. The database has the same limit (supabase/migrations/0003_maps.sql).
const MAP_MAX_IMAGE_LENGTH = 1000000;

// Makes sure a "Default Campaign" exists and every session has a campaignId.
// Safe to call on every page load - does nothing once everything is migrated.
async function migrateSessionsToDefaultCampaign(){
    const sessions = await loadItems("session_");
    const unassigned = sessions.filter(session => !session.campaignId);
    if (unassigned.length === 0) return;

    if (!(await loadItem(DEFAULT_CAMPAIGN_ID))){
        await saveItem(DEFAULT_CAMPAIGN_ID, {
            id: DEFAULT_CAMPAIGN_ID,
            name: "Default Campaign",
            description: "Sessions created before campaigns existed.",
            createdAt: Date.now()
        });
    }

    // for...of instead of forEach, because forEach doesn't wait for "await".
    for (const session of unassigned){
        session.campaignId = DEFAULT_CAMPAIGN_ID;
        await saveItem(session.id, session);
    }
}

// "pages/" when called from the site root (index.html), "" when already
// inside pages/ - lets shared JS build correct relative links from either.
function pagesPrefix(){
    return window.location.pathname.includes("/pages/") ? "" : "pages/";
}

// Reads ?campaign=<id> from the current page's URL, or null if absent.
function getCampaignIdFromUrl(){
    const params = new URLSearchParams(window.location.search);
    return params.get("campaign");
}

// Basic HTML-escaping so stored text can't break card markup or attributes.
function escapeHtml(str){
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// Turns "combat, loot" into ["combat", "loot"], ignoring blanks.
function parseTags(str){
    return str.split(",").map(s => s.trim()).filter(Boolean);
}

// Turns a timestamp into "YYYY-MM-DD" in the user's own time zone.
// (toISOString() would use UTC, which can be a day off in the evening.)
function toDateString(timestamp){
    const date = new Date(timestamp);
    const month = String(date.getMonth() + 1).padStart(2, "0"); // months count from 0
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}
