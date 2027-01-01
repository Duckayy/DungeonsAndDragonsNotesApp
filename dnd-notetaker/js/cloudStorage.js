// The Supabase version of storage. js/storage.js calls these when config.js is
// filled in; no other file should need to.

// How each kind of note maps to a table. Left: our JavaScript field names.
// Right: database column names. A new field needs a line here and a column.
const CLOUD_TABLES = {
    campaign_: {
        table: "campaigns",
        columns: {
            name: "name", description: "description", partyGold: "party_gold", createdAt: "created_at"
        }
    },
    session_: {
        table: "sessions",
        columns: {
            campaignId: "campaign_key", title: "title", date: "session_date",
            inGameDate: "in_game_date", summary: "summary", tags: "tags",
            links: "links", createdAt: "created_at", updatedAt: "updated_at"
        }
    },
    char_: {
        table: "characters",
        columns: {
            campaignId: "campaign_key", name: "name", type: "type", race: "race",
            class: "class", location: "location", locationId: "location_key", status: "status",
            description: "description", notes: "notes", portrait: "portrait",
            tags: "tags", links: "links", createdAt: "created_at", updatedAt: "updated_at"
        }
    },
    world_: {
        table: "world_entries",
        columns: {
            campaignId: "campaign_key", kind: "kind", name: "name", type: "location_type",
            parentId: "parent_key", holder: "holder", quantity: "quantity", foundAt: "found_at",
            status: "quest_status", giver: "giver", reward: "reward",
            description: "description", notes: "notes", tags: "tags", links: "links",
            createdAt: "created_at", updatedAt: "updated_at"
        }
    },
    map_: {
        table: "maps",
        columns: {
            campaignId: "campaign_key", name: "name", image: "image",
            width: "width", height: "height", createdAt: "created_at"
        }
    },
    pin_: {
        table: "map_pins",
        columns: {
            campaignId: "campaign_key", mapId: "map_key", locationId: "location_key",
            label: "label", x: "x", y: "y", createdAt: "created_at"
        }
    }
};

// We keep these as numbers, but the database keeps them as dates.
const CLOUD_TIME_FIELDS = ["createdAt", "updatedAt"];

// Supabase returns at most 1000 rows per request by default.
const CLOUD_PAGE_SIZE = 1000;

// Finds the table for a key ("session_123") or a prefix ("session_").
function cloudTableFor(key){
    const prefix = Object.keys(CLOUD_TABLES).find(start => key.startsWith(start));
    if (!prefix) throw new Error(`No database table for "${key}".`);
    return CLOUD_TABLES[prefix];
}

// Our object -> database row.
function toCloudRow(key, item){
    const row = { legacy_key: key };
    Object.entries(cloudTableFor(key).columns).forEach(([field, column]) => {
        let value = item[field];
        if (value === undefined) return; // leave that column as it is
        if (CLOUD_TIME_FIELDS.includes(field)) value = new Date(value).toISOString();
        if (field === "date" && value === "") value = null; // a date column can't hold ""
        row[column] = value;
    });
    return row;
}

// Database row -> our object. Empty (null) columns are left out.
function fromCloudRow(prefix, row){
    const item = { id: row.legacy_key };
    Object.entries(cloudTableFor(prefix).columns).forEach(([field, column]) => {
        const value = row[column];
        if (value === null || value === undefined) return;
        item[field] = CLOUD_TIME_FIELDS.includes(field) ? new Date(value).getTime() : value;
    });
    return item;
}

// Checks the login, then runs one request and unwraps its answer.
async function runCloudQuery(buildQuery){
    await requireLogin();
    const client = await getSupabaseClient();
    const { data, error } = await buildQuery(client);
    if (error) throw new Error("Online storage failed: " + error.message);
    return data;
}

async function cloudSaveItem(key, item){
    const { table } = cloudTableFor(key);
    // "Upsert" = update if it exists, insert if not. The database fills in owner_id.
    await runCloudQuery(client =>
        client.from(table).upsert(toCloudRow(key, item), { onConflict: "owner_id,legacy_key" }));
}

async function cloudLoadItem(key){
    const { table } = cloudTableFor(key);
    const row = await runCloudQuery(client =>
        client.from(table).select("*").eq("legacy_key", key).maybeSingle());
    return row ? fromCloudRow(key, row) : null;
}

async function cloudDeleteItem(key){
    const { table } = cloudTableFor(key);
    await runCloudQuery(client => client.from(table).delete().eq("legacy_key", key));
}

async function cloudLoadItems(prefix){
    const { table } = cloudTableFor(prefix);
    const items = [];
    while (true){
        const rows = await runCloudQuery(client =>
            client.from(table).select("*").order("legacy_key")
                .range(items.length, items.length + CLOUD_PAGE_SIZE - 1));
        rows.forEach(row => items.push(fromCloudRow(prefix, row)));
        if (rows.length < CLOUD_PAGE_SIZE) return items; // that was the last page
    }
}
