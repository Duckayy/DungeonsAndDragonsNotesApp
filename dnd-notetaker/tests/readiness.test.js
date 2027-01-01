// Run from dnd-notetaker/ with:  node --test tests/readiness.test.js
// Uses Node's built-in test runner, so there's nothing to install.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Loads our browser scripts into a sandbox with a fake localStorage.
// maxItems lets a test simulate the browser running out of space.
function loadApp(maxItems = Infinity, extraFiles = []){
    const data = new Map();
    const app = vm.createContext({
        localStorage: {
            get length(){ return data.size; },
            key: index => [...data.keys()][index],
            getItem: key => data.has(key) ? data.get(key) : null,
            setItem: (key, value) => {
                if (!data.has(key) && data.size >= maxItems) throw new Error("full");
                data.set(key, value);
            },
            removeItem: key => data.delete(key)
        },
        window: { addEventListener(){} }
    });
    // Blank settings, so these tests never touch a real online account.
    vm.runInContext('const SUPABASE_URL = "", SUPABASE_ANON_KEY = "";', app);
    ["supabaseClient.js", "storage.js", "backup.js", "sessions.js", "noteCards.js", "sessionPanel.js", "characters.js", ...extraFiles].forEach(file => {
        vm.runInContext(fs.readFileSync(path.join(__dirname, "../js", file), "utf8"), app);
    });
    app.data = data;
    return app;
}

const wrap = items => JSON.stringify({ app: "dnd-notetaker", version: 1, items });

// Small repeatable random generator, so a failure can be reproduced.
function makeRandom(seed){
    return max => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return Math.floor(seed / 2147483648 * max);
    };
}

test("any set of notes survives export, clear, import", async () => {
    const pieces = ["dragon", "", " ", "\n", "<b>", "\"", "'", "&", "\\", "é", "🐉", "__proto__"];
    for (let seed = 1; seed <= 200; seed++){
        const random = makeRandom(seed);
        const text = () => Array.from({ length: random(6) }, () => pieces[random(pieces.length)]).join("");
        const app = loadApp();

        for (let i = 0; i < random(12); i++){
            const id = ["campaign_", "session_", "char_", "world_"][random(4)] + i;
            const isWorld = id.startsWith("world_");
            await app.saveItem(id, {
                id, name: text(), summary: text(), campaignId: "campaign_0",
                race: text(), class: text(), location: text(), notes: text(),
                kind: "location", parentId: ["", "world_1"][random(2)], reward: text(), partyGold: text(),
                type: isWorld ? "city" : ["PC", "NPC"][random(2)],
                status: isWorld ? "open" : ["alive", "dead", "missing", "unknown"][random(4)],
                portrait: ["", "data:image/jpeg;base64,/9j/4A+="][random(2)],
                tags: Array.from({ length: random(4) }, text), createdAt: random(1e9)
            });
        }

        const before = new Map(app.data);
        const file = JSON.stringify(await app.buildBackup());
        app.data.clear();
        const backup = app.parseBackup(file);
        await app.writeBackupItems(backup, (await app.compareBackup(backup)).added);

        assert.deepEqual(new Map([...app.data].sort()), new Map([...before].sort()), `seed ${seed}`);
        // Importing the same file again should find nothing to do.
        const again = await app.compareBackup(backup);
        assert.equal(again.added.length, 0);
        assert.equal(again.conflicts.length, 0);
    }
});

test("bad files are rejected", () => {
    const app = loadApp();
    const badFiles = [
        "not json", "null", "[]", "{}",
        JSON.stringify({ app: "dnd-notetaker", version: 2, items: {} }),
        wrap({ other_1: { id: "other_1" } }),
        wrap({ session_1: null }),
        wrap({ session_1: { id: "session_2" } }),
        wrap({ session_1: { id: "session_1", title: 5 } }),
        wrap({ session_1: { id: "session_1", tags: "combat" } }),
        wrap({ char_1: { id: "char_1", type: "Wizard" } }),
        wrap({ char_1: { id: "char_1", status: "sleepy" } }),
        wrap({ world_1: { id: "world_1" } }),
        wrap({ map_1: { id: "map_1", name: "No picture" } }),
        wrap({ map_1: { id: "map_1", image: "https://example.com/a.jpg", width: 1, height: 1 } }),
        wrap({ pin_1: { id: "pin_1", mapId: "map_1", x: 2, y: 0 } }),
        wrap({ pin_1: { id: "pin_1", x: 0, y: 0 } }),
        wrap({ world_1: { id: "world_1", kind: "location", type: "PC" } }),
        wrap({ world_1: { id: "world_1", kind: "quest", status: "alive" } }),
        wrap({ world_1: { id: "world_1", kind: "location", parentId: "\"><img>" } }),
        wrap({ char_1: { id: "char_1", portrait: "https://example.com/a.jpg" } }),
        wrap({ session_1: { id: "session_1", campaignId: "\"><img>" } }),
        wrap({ "session_\"><img>": { id: "session_\"><img>" } })
    ];
    badFiles.forEach(text => assert.throws(() => app.parseBackup(text), undefined, text));
});

test("changed notes are conflicts, reordered fields are not", async () => {
    const app = loadApp();
    await app.saveItem("char_1", { id: "char_1", name: "Theron" });
    await app.saveItem("char_2", { id: "char_2", name: "Mira" });
    const backup = app.parseBackup(wrap({
        char_1: { name: "Theron", id: "char_1" },
        char_2: { id: "char_2", name: "Mira the Bold" },
        char_3: { id: "char_3", name: "New" }
    }));
    const result = await app.compareBackup(backup);
    assert.deepEqual([...result.conflicts], ["char_2"]);
    assert.deepEqual([...result.added], ["char_3"]);
});

test("running out of space puts everything back", async () => {
    const app = loadApp(2);
    await app.saveItem("char_1", { id: "char_1", name: "Original" });
    const before = new Map(app.data);
    const backup = app.parseBackup(wrap({
        char_1: { id: "char_1", name: "Changed" },
        char_2: { id: "char_2" },
        char_3: { id: "char_3" }
    }));
    await assert.rejects(app.writeBackupItems(backup, Object.keys(backup.items)), /storage/);
    assert.deepEqual(new Map(app.data), before);
});

test("sessions sort newest first, undated ones by creation day", () => {
    const app = loadApp();
    const sessions = [
        { id: "old", date: "2025-01-01", createdAt: 9 },
        { id: "undated", date: "", createdAt: new Date(2025, 5, 1).getTime() },
        { id: "new", date: "2025-12-01", createdAt: 1 },
        { id: "new-later", date: "2025-12-01", createdAt: 2 }
    ];
    sessions.sort(app.compareSessionsNewestFirst);
    assert.deepEqual(sessions.map(s => s.id), ["new-later", "new", "undated", "old"]);
});

test("character search needs every word, and combines with the filters", () => {
    const app = loadApp();
    const theron = { name: "Theron", type: "NPC", class: "Ranger", location: "Silverymoon", status: "alive", tags: ["ally"] };
    const matches = (character, filters) =>
        app.matchesCharacterFilters(character, { search: "", type: "", status: "", ...filters });

    assert.equal(matches(theron, {}), true);
    assert.equal(matches(theron, { search: "  RANGER silvery " }), true);
    assert.equal(matches(theron, { search: "ally" }), true);
    assert.equal(matches(theron, { search: "ranger waterdeep" }), false);
    assert.equal(matches(theron, { search: "ranger", type: "PC" }), false);
    assert.equal(matches(theron, { type: "NPC", status: "alive" }), true);

    // Characters saved before Unit 3 only have a name, description and tags.
    const old = { name: "Mira" };
    assert.equal(matches(old, {}), true);
    assert.equal(matches(old, { status: "unknown" }), true);
    assert.equal(matches(old, { type: "NPC" }), false);
    assert.equal(matches(old, { search: "undefined" }), false);
});

test("character cards escape everything the user typed", () => {
    const app = loadApp();
    const bad = "<img src=x onerror=alert(1)>\"'";
    const html = app.buildCharacterCardHTML({
        id: "char_1", name: bad, type: bad, race: bad, class: bad, location: bad,
        status: bad, description: bad, portrait: bad, tags: [bad]
    }) + app.buildCharacterFieldsHTML({ name: bad, type: bad, notes: bad, tags: bad, description: bad });
    assert.equal(html.includes("<img src=x"), false);
    assert.equal(html.includes('"\''), false);
});

test("location tree shows every place once, even with loops or missing parents", () => {
    const app = loadApp(Infinity, ["world.js"]);
    for (let seed = 1; seed <= 300; seed++){
        const random = makeRandom(seed);
        const count = 1 + random(10);
        const locations = Array.from({ length: count }, (_, i) => ({
            id: "world_" + i, name: "Place " + i,
            parentId: ["", "world_gone", "world_" + random(count)][random(3)]
        }));

        const tree = app.buildLocationTree(locations);
        assert.deepEqual([...tree].map(row => row.entry.id).sort(), locations.map(l => l.id).sort(), `seed ${seed}`);
        locations.forEach(location => app.getLocationPath(location, locations)); // must finish

        // Picking any allowed parent must never put a place inside itself.
        const moved = locations[random(count)];
        const notAllowed = app.getLocationAndInsideIds(moved.id, locations);
        locations.filter(l => !notAllowed.has(l.id)).forEach(parent => {
            for (let up = parent, steps = 0; up && steps <= count; steps++){
                assert.notEqual(up.id, moved.id, `seed ${seed}`);
                up = locations.find(l => l.id === up.parentId);
            }
        });
    }
});

test("children follow their parent, and open quests come first", () => {
    const app = loadApp(Infinity, ["world.js"]);
    const tree = app.buildLocationTree([
        { id: "tavern", parentId: "city" }, { id: "region", parentId: "" }, { id: "city", parentId: "region" }
    ]);
    assert.deepEqual([...tree].map(row => [row.entry.id, row.depth].join()), ["region,0", "city,1", "tavern,2"]);

    const quests = [{ name: "A", status: "failed" }, { name: "B", status: "completed" }, { name: "Z", status: "open" }];
    assert.deepEqual(quests.sort(app.compareWorldEntries).map(q => q.name), ["Z", "B", "A"]);
});

test("maps and pins survive a backup", async () => {
    const app = loadApp();
    const map = { id: "map_1", campaignId: "campaign_1", name: "Coast", image: "data:image/jpeg;base64,AA==", width: 20, height: 10 };
    const pin = { id: "pin_1", campaignId: "campaign_1", mapId: "map_1", locationId: "", label: "Here", x: 0.25, y: 1 };
    await app.saveItem("map_1", map);
    await app.saveItem("pin_1", pin);
    const backup = app.parseBackup(JSON.stringify(await app.buildBackup()));
    assert.deepEqual(JSON.parse(JSON.stringify(backup.items)), { map_1: map, pin_1: pin });
});

test("pin positions convert both ways and stay on the map", () => {
    const app = loadApp(Infinity, ["maps.js"]);
    for (let seed = 1; seed <= 300; seed++){
        const random = makeRandom(seed);
        const map = { width: 1 + random(4000), height: 1 + random(4000) };
        const pin = { x: random(1001) / 1000, y: random(1001) / 1000 };
        const [lat, lng] = app.pinToLatLng(pin, map);
        const back = app.latLngToPosition({ lat, lng }, map);
        assert.ok(Math.abs(back.x - pin.x) < 1e-9 && Math.abs(back.y - pin.y) < 1e-9, `seed ${seed}`);

        // A click outside the picture is pulled back to its edge.
        const outside = app.latLngToPosition({ lat: -5, lng: map.width + 5 }, map);
        assert.deepEqual([outside.x, outside.y], [1, 1]);

        const size = app.fitInside(map.width, map.height, 2000);
        assert.ok(Math.max(size.width, size.height) <= 2000 && size.width >= 1 && size.height >= 1);
    }
});

test("pin names: label, then location, then a fallback", () => {
    const app = loadApp(Infinity, ["maps.js"]);
    const locations = [{ id: "world_1", name: "Waterdeep" }];
    assert.equal(app.getPinName({ locationId: "world_1", label: "Home" }, locations), "Home");
    assert.equal(app.getPinName({ locationId: "world_1", label: "" }, locations), "Waterdeep");
    assert.equal(app.getPinName({ locationId: "world_2", label: "" }, locations), "Deleted location");
});

// A stand-in for page elements: accepts anything the page code does to it, and
// remembers what was put in innerHTML and which handlers were attached.
function makeFakeElement(){
    const children = {};
    return {
        innerHTML: "", textContent: "", value: "", hidden: false, handlers: {},
        classList: { add(){}, remove(){} },
        addEventListener(type, handler){ this.handlers[type] = handler; },
        focus(){},
        querySelector(selector){ return children[selector] ||= makeFakeElement(); },
        querySelectorAll(){ return []; }
    };
}

// Opens the Maps page with two maps that have one pin each.
async function openMapsPage(){
    const app = loadApp(Infinity, ["maps.js"]);
    const elements = {};
    app.document = {
        getElementById: id => elements[id] ||= makeFakeElement(),
        createElement: makeFakeElement,
        querySelector: () => null,
        querySelectorAll: () => []
    };
    app.URLSearchParams = URLSearchParams;
    app.window.location = { search: "?campaign=campaign_1&map=map_1", pathname: "/maps.html" };
    app.history = { replaceState(){} };
    app.createLeafletMap = () => {}; // these two need the real Leaflet and a screen
    app.drawPins = () => {};

    const image = "data:image/jpeg;base64,AA==";
    for (const n of [1, 2]){
        await app.saveItem("map_" + n, { id: "map_" + n, campaignId: "campaign_1", name: "Map " + n, image, width: 100, height: 100 });
        await app.saveItem("pin_" + n, { id: "pin_" + n, campaignId: "campaign_1", mapId: "map_" + n, locationId: "", label: "Pin " + n, x: 0, y: 0, createdAt: 5 });
    }
    await app.renderMaps();
    return { app, elements };
}

test("deleting a map deletes its pins and nobody else's", async () => {
    const { app } = await openMapsPage();
    await app.deleteMap();
    assert.deepEqual([...app.data.keys()], ["map_2", "pin_2"]);
});

test("moving a pin only changes its position", async () => {
    const { app } = await openMapsPage();
    const pin = await app.loadItem("pin_1");
    app.startPlacing(pin, "");
    await app.placePin({ lat: 25, lng: 50 });
    assert.deepEqual(JSON.parse(app.data.get("pin_1")), { ...JSON.parse(JSON.stringify(pin)), x: 0.5, y: 0.75 });

    await app.placePin({ lat: 99, lng: 99 }); // placing is over, so this does nothing
    assert.equal(JSON.parse(app.data.get("pin_1")).x, 0.5);
});

test("a new pin is saved on the open map", async () => {
    const { app } = await openMapsPage();
    app.startPlacing({ locationId: "world_1", label: "" }, "");
    await app.placePin({ lat: 100, lng: 0 });
    const added = [...app.data.values()].map(text => JSON.parse(text)).find(item => item.locationId === "world_1");
    assert.match(added.id, /^pin_\d+$/);
    assert.deepEqual([added.mapId, added.campaignId, added.x, added.y], ["map_1", "campaign_1", 0, 0]);
});

test("a deleted pin can't be saved back by the form or by moving it", async () => {
    const moving = (await openMapsPage()).app;
    moving.startPlacing(await moving.loadItem("pin_1"), "");
    await moving.deletePin("pin_1");
    await moving.placePin({ lat: 1, lng: 1 });
    assert.equal(moving.data.has("pin_1"), false);

    const { app, elements } = await openMapsPage();
    app.showPinForm(await app.loadItem("pin_1"));
    await app.deletePin("pin_2"); // a different pin: the form must stay open
    assert.equal(elements["pin-form"].hidden, false);
    await app.deletePin("pin_1");
    assert.equal(elements["pin-form"].hidden, true);
});

test("a new pin that couldn't be saved goes back into the form", async () => {
    const { app, elements } = await openMapsPage();
    app.startPlacing({ locationId: "", label: "Camp" }, "");
    app.saveItem = async () => { throw new Error("full"); };
    await app.placePin({ lat: 1, lng: 1 });
    assert.equal(elements["pin-form"].hidden, false);
    assert.match(elements["pin-form"].innerHTML, /value="Camp"/);
    assert.match(elements["map-status"].textContent, /Couldn't save/);
});

test("renaming a map saves the name and keeps its picture", async () => {
    const { app, elements } = await openMapsPage();
    elements["map-name"].value = "  Sword Coast ";
    await app.renameMap();
    const saved = JSON.parse(app.data.get("map_1"));
    assert.deepEqual([saved.name, saved.width, saved.image], ["Sword Coast", 100, "data:image/jpeg;base64,AA=="]);
});

test("pin popups and labels escape what the user typed", async () => {
    const bad = "<img src=x onerror=alert(1)>";
    const app = loadApp(Infinity, ["maps.js"]);
    app.document = { createElement: makeFakeElement };
    app.URLSearchParams = URLSearchParams;
    app.window.location = { search: "?campaign=campaign_1" };
    vm.runInContext(`campaignLocations = [{ id: "world_1", name: ${JSON.stringify(bad)}, description: ${JSON.stringify(bad)} }]`, app);
    assert.equal(app.buildPinPopup({ id: "pin_1", locationId: "world_1" }, bad).innerHTML.includes("<img"), false);

    // A tiny Leaflet stand-in that catches the label text.
    let label = "";
    const marker = { bindTooltip(html){ label = html; }, bindPopup(){}, addTo(){} };
    app.L = { marker: () => marker, divIcon(){} };
    vm.runInContext(`markerLayer = { clearLayers(){} }; campaignPins = [{ mapId: "map_1", x: 0, y: 0, label: ${JSON.stringify(bad)} }]`, app);
    app.drawPins({ id: "map_1", width: 1, height: 1 });
    assert.equal(label, "&lt;img src=x onerror=alert(1)&gt;");
});

test("every field of a map and a pin survives the trip to a database row", () => {
    const app = loadApp(Infinity, ["cloudStorage.js"]);
    const notes = [
        { id: "map_1", campaignId: "campaign_1", name: "Coast", image: "data:image/jpeg;base64,AA==", width: 20, height: 10, createdAt: 5000 },
        { id: "pin_1", campaignId: "campaign_1", mapId: "map_1", locationId: "world_1", label: "Here", x: 0.25, y: 1, createdAt: 5000 }
    ];
    notes.forEach(note => {
        const back = app.fromCloudRow(note.id, app.toCloudRow(note.id, note));
        assert.deepEqual(JSON.parse(JSON.stringify(back)), note);
    });
});
