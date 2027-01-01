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
        window: { addEventListener(){}, location: { search: "?campaign=campaign_1", pathname: "/pages/x.html" } },
        URLSearchParams
    });
    // Blank settings, so these tests never touch a real online account.
    vm.runInContext('const SUPABASE_URL = "", SUPABASE_ANON_KEY = "";', app);
    ["supabaseClient.js", "storage.js", "backup.js", "sessions.js", "noteCards.js", "links.js", "sessionPanel.js", "characters.js", ...extraFiles].forEach(file => {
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
        wrap({ char_1: { id: "char_1", links: ["\"><img>"] } }),
        wrap({ char_1: { id: "char_1", links: "session_1" } }),
        wrap({ char_1: { id: "char_1", links: ["map_1"] } }),
        wrap({ char_1: { id: "char_1", locationId: "char_2" } }),
        wrap({ char_1: { id: "char_1", locationId: "javascript:1" } }),
        wrap({ char_1: { id: "char_1", updatedAt: "today" } }),
        wrap({ map_1: { id: "map_1", name: "No picture" } }),
        wrap({ map_1: { id: "map_1", image: "https://example.com/a.jpg", width: 1, height: 1 } }),
        wrap({ map_1: { id: "map_1", image: "data:image/jpeg;base64," + "A".repeat(1000000), width: 1, height: 1 } }),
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

test("every field of each kind of note survives the trip to a database row", () => {
    const app = loadApp(Infinity, ["cloudStorage.js"]);
    const notes = [
        { id: "session_1", campaignId: "campaign_1", title: "S", date: "2025-01-01", inGameDate: "x", summary: "y", tags: ["a"], links: ["char_1"], createdAt: 5000, updatedAt: 6000 },
        { id: "char_1", campaignId: "campaign_1", name: "T", type: "NPC", race: "r", class: "c", location: "W", locationId: "world_1", status: "alive", description: "d", notes: "n", portrait: "", tags: [], links: ["session_1"], createdAt: 5000, updatedAt: 6000 },
        { id: "world_1", campaignId: "campaign_1", kind: "location", name: "W", type: "city", parentId: "", description: "d", notes: "n", tags: [], links: [], createdAt: 5000, updatedAt: 6000 },
        { id: "map_1", campaignId: "campaign_1", name: "Coast", image: "data:image/jpeg;base64,AA==", width: 20, height: 10, createdAt: 5000 },
        { id: "pin_1", campaignId: "campaign_1", mapId: "map_1", locationId: "world_1", label: "Here", x: 0.25, y: 1, createdAt: 5000 }
    ];
    notes.forEach(note => {
        const back = app.fromCloudRow(note.id, app.toCloudRow(note.id, note));
        assert.deepEqual(JSON.parse(JSON.stringify(back)), note);
    });
});

// Fills in and submits the "Add a Map" form.
async function submitNewMap({ app, elements }, name){
    const saveBtn = makeFakeElement();
    const form = { querySelector: () => saveBtn, reset(){ this.wasReset = true; } };
    elements["new-map-name"] = { value: name };
    elements["new-map-file"] = { files: ["a picture"] };
    await app.addMap({ target: form, preventDefault(){} });
    return { saveBtn, form, status: elements["map-status"].textContent };
}

const findAddedMap = app => [...app.data.entries()]
    .filter(([key]) => key.startsWith("map_") && !["map_1", "map_2"].includes(key))
    .map(([, text]) => JSON.parse(text));

test("adding a map saves its picture and size in this campaign", async () => {
    for (const [typed, expected] of [["  Coast ", "Coast"], ["   ", "Unnamed Map"]]){
        const page = await openMapsPage();
        page.app.shrinkMapImage = async () => ({ image: "data:image/jpeg;base64,BB==", width: 30, height: 20 });
        const { saveBtn, form } = await submitNewMap(page, typed);

        const [map, ...others] = findAddedMap(page.app);
        assert.equal(others.length, 0);
        assert.deepEqual([map.name, map.campaignId, map.image, map.width, map.height],
            [expected, "campaign_1", "data:image/jpeg;base64,BB==", 30, 20]);
        assert.equal(form.wasReset, true);
        assert.equal(saveBtn.disabled, false);
    }
});

test("a bad picture or full storage adds nothing and lets the user retry", async () => {
    const badPicture = await openMapsPage();
    badPicture.app.shrinkMapImage = async () => { throw new Error("not a picture"); };
    const fullStorage = await openMapsPage();
    fullStorage.app.shrinkMapImage = async () => ({ image: "data:image/jpeg;base64,BB==", width: 1, height: 1 });
    fullStorage.app.saveItem = async () => { throw new Error("full"); };

    for (const [page, message] of [[badPicture, /isn't a picture/], [fullStorage, /Couldn't save the map/]]){
        const { saveBtn, form, status } = await submitNewMap(page, "Coast");
        assert.match(status, message);
        assert.equal(findAddedMap(page.app).length, 0);
        assert.equal(saveBtn.disabled, false);
        assert.equal(form.wasReset, undefined); // the typed name is still there
    }
});

test("map pictures shrink until they fit, keeping their shape", async () => {
    const app = loadApp(Infinity, ["maps.js"]);
    const limit = vm.runInContext("MAP_MAX_IMAGE_LENGTH", app);
    // A fake canvas whose picture text grows with its size and quality.
    // bytesPerPixel stands for how detailed the picture is.
    let bytesPerPixel;
    app.document = { createElement: () => ({
        getContext: () => ({ fillRect(){}, drawImage(){} }),
        toDataURL(type, quality){ return "x".repeat(Math.ceil(this.width * this.height * quality * bytesPerPixel)); }
    }) };

    for (const [width, height, detail] of [[300, 200, 0.1], [4000, 3000, 0.1], [4000, 3000, 0.45], [6000, 1000, 5]]){
        bytesPerPixel = detail;
        app.createImageBitmap = async () => ({ width, height });
        const result = await app.shrinkMapImage("file");
        assert.ok(result.image.length <= limit);
        assert.ok(result.width <= Math.min(width, 2000));
        assert.ok(Math.abs(result.width / result.height - width / height) < 0.05);
    }

    // A small, simple picture keeps its full size and the best quality.
    bytesPerPixel = 0.1;
    app.createImageBitmap = async () => ({ width: 300, height: 200 });
    const small = await app.shrinkMapImage("file");
    assert.deepEqual([small.width, small.height, small.image.length], [300, 200, 5100]);
});

// Opens the form for pin_1, types in it, and presses Save.
async function editPin({ app, elements }, locationId, label){
    app.showPinForm(await app.loadItem("pin_1"));
    const form = elements["pin-form"];
    form.querySelector("#pin-location").value = locationId;
    form.querySelector("#pin-label").value = label;
    await form.onsubmit({ preventDefault(){} });
    return form;
}

test("editing a pin changes only its label and location", async () => {
    const page = await openMapsPage();
    const before = JSON.parse(page.app.data.get("pin_1"));
    const form = await editPin(page, "world_1", "  Home ");
    assert.deepEqual(JSON.parse(page.app.data.get("pin_1")), { ...before, locationId: "world_1", label: "Home" });
    assert.equal(form.hidden, true);
});

test("a blank pin or a failed save leaves the form open and the pin alone", async () => {
    const blank = await openMapsPage();
    const before = blank.app.data.get("pin_1");
    assert.equal((await editPin(blank, "", "  ")).hidden, false);
    assert.match(blank.elements["map-status"].textContent, /Pick a location/);
    assert.equal(blank.app.data.get("pin_1"), before);

    const full = await openMapsPage();
    full.app.saveItem = async () => { throw new Error("full"); };
    assert.equal((await editPin(full, "", "New")).hidden, false);
    assert.match(full.elements["map-status"].textContent, /Couldn't save/);
    assert.equal(full.app.data.get("pin_1"), before);
});

test("a new pin from the form waits for a click on the map", async () => {
    const { app, elements } = await openMapsPage();
    app.showPinForm({});
    const form = elements["pin-form"];
    form.querySelector("#pin-label").value = "Camp";
    await form.onsubmit({ preventDefault(){} });
    assert.equal(app.data.size, 4); // nothing saved yet
    await app.placePin({ lat: 50, lng: 50 });
    assert.equal([...app.data.values()].filter(text => JSON.parse(text).label === "Camp").length, 1);
});

test("links show on both notes, and deleted notes are left out", () => {
    const app = loadApp();
    const session = { id: "session_1", title: "S", links: ["char_1", "char_gone"] };
    const theron = { id: "char_1", name: "Theron" };
    const notes = [session, theron];
    assert.deepEqual([...app.getLinkedNotes(session, notes)], [theron]);
    assert.deepEqual([...app.getMentioningNotes(theron, notes)], [session]);
    assert.equal(app.getMentioningNotes(session, notes).length, 0);
});

test("@ is only a mention at the start of a word, right before the cursor", () => {
    const { getMentionQuery } = loadApp();
    const query = (text, cursor = text.length) => { const found = getMentionQuery(text, cursor); return found && [found.start, found.query]; };
    assert.deepEqual(query("@"), [0, ""]);
    assert.deepEqual(query("met @Ther"), [4, "Ther"]);
    assert.deepEqual(query("(@Mira Old"), [1, "Mira Old"]);
    assert.deepEqual(query("met @Theron later", 8), [4, "The"]);
    assert.equal(query("me@example.com"), null);
    assert.equal(query("@Theron\nnext line"), null);
});

test("@ suggestions: best match first, and Enter never creates by surprise", () => {
    const app = loadApp();
    const notes = ["Old Theron", "Theron Ashvale", "Mira"].map((name, i) => ({ id: "char_" + i, name }));
    const ask = query => {
        const { choices, highlighted } = app.getMentionChoices(query, notes);
        return [choices.map(c => c.note ? c.note.name : `+${c.create} ${c.name}`).join(), highlighted];
    };
    assert.deepEqual(ask("ther"), ["Theron Ashvale,Old Theron,+character ther,+location ther", 0]);
    assert.deepEqual(ask("mira"), ["Mira", 0]);
    assert.deepEqual(ask("Strahd"), ["+character Strahd,+location Strahd", -1]);
    assert.deepEqual(ask(""), ["Old Theron,Theron Ashvale,Mira", -1]);
    assert.deepEqual(ask("Mira went home"), ["", -1]);          // finished mention
    assert.deepEqual(ask("Mira, then"), ["", -1]);
    assert.equal(app.getMentionChoices("mira", notes, "char_2").choices.length, 0); // typed inside Mira's own note
    assert.deepEqual(ask("Miranda"), ["+character Miranda,+location Miranda", -1]); // only starts like one
    assert.deepEqual(ask("who knows what this is"), ["", -1]);  // a sentence, not a name
});

test("a character follows its location through a rename, a delete, and old data", () => {
    const app = loadApp();
    const places = [{ id: "world_1", name: "Waterdeep" }, { id: "world_2", name: "Neverwinter" }];
    const where = character => app.getCharacterLocation(character, places)?.id;
    assert.equal(where({ location: "Old Name", locationId: "world_1" }), "world_1");
    assert.equal(where({ location: " neverWINTER " }), "world_2");
    assert.equal(where({ location: "Neverwinter", locationId: "world_gone" }), "world_2");
    assert.equal(where({ location: "On the road", locationId: "" }), undefined);
    assert.equal(where({ location: "" }), undefined);
});

test("autosave saves links and the edit time, and @create saves a usable note", async () => {
    const app = loadApp();
    app.document = { querySelectorAll: () => [], querySelector: () => null };
    const panel = vm.runInContext("SessionPanel", app);
    panel.noteType.refreshList = async () => {};
    app.setTimeout = () => 1; // autosave is run by hand below
    app.clearTimeout = () => {};

    await app.saveItem("char_1", { id: "char_1", campaignId: "campaign_1", name: "Theron", links: [], createdAt: 5 });
    panel._sessions.char_1 = await app.loadItem("char_1");
    const place = await app.createMentionedNote("location", "Waterdeep");
    app.addLink("char_1", place.id);
    app.addLink("char_1", place.id); // adding it twice changes nothing
    app.addLink("char_1", "char_1"); // nor does linking to itself
    await panel._flushSave("char_1");

    const saved = JSON.parse(app.data.get("char_1"));
    assert.deepEqual(saved.links, [place.id]);
    assert.ok(saved.updatedAt > 5);
    assert.deepEqual([place.kind, place.campaignId, place.parentId], ["location", "campaign_1", ""]);
    app.parseBackup(JSON.stringify(await app.buildBackup())); // throws if either note is invalid
});

test("links, options and tags escape what the user typed", async () => {
    const bad = "<img src=x onerror=alert(1)>\"";
    const app = loadApp();
    await app.saveItem("world_1", { id: "world_1", campaignId: "campaign_1", kind: "lore", name: bad });
    await app.saveItem("char_1", { id: "char_1", campaignId: "campaign_1", name: bad, links: ["world_1"] });
    await app.saveItem("char_2", { id: "char_2", campaignId: "campaign_2", name: "Elsewhere" });
    await app.refreshLinkableNotes();
    assert.equal(vm.runInContext("linkableNotes.length", app), 2); // not the other campaign's
    const html = app.buildLinksSectionHTML(await app.loadItem("char_1")) + app.buildLinkOptionsHTML({ id: "char_9" }) + app.buildTagListHTML([bad]);
    assert.equal(html.includes("<img"), false);
    assert.match(html, /Linked notes/);
});

test("dashboard: tags count once per note and ignore case", () => {
    const app = loadApp(Infinity, ["dashboard.js"]);
    const notes = [{ tags: ["Ally", "ally"] }, { tags: ["ally", "loot"] }, {}];
    assert.deepEqual([...app.countTags(notes)].map(t => t.tag.toLowerCase() + t.count), ["ally2", "loot1"]);
    assert.equal(app.hasTag(notes[0], "ALLY"), true);
});

test("dashboard: recent notes, search and snippets", () => {
    const app = loadApp(Infinity, ["dashboard.js"]);
    const city = { id: "world_1", kind: "location", name: "Deepwater", createdAt: 1 };
    const theron = { id: "char_1", name: "Theron", class: "Ranger", location: "Old Name", locationId: "world_1", createdAt: 2, updatedAt: 9 };
    const notes = [city, { id: "session_1", title: "S", createdAt: 5 }, theron];
    assert.deepEqual([...app.getRecentNotes(notes)].map(n => n.id), ["char_1", "session_1", "world_1"]);
    assert.equal(app.matchesSearch("ranger deepwater", app.getSearchTexts(theron, notes)), true); // the location's new name
    assert.equal(app.matchesSearch("undefined", app.getSearchTexts(city, notes)), false);

    const snippet = app.getSnippet({ summary: "a ".repeat(200) + "dragon attacked" }, "dragon");
    assert.ok(snippet.includes("dragon attacked") && snippet.startsWith("...") && snippet.length < 150);
    assert.equal(app.getSnippet({}, "dragon"), "");
});

// A text box that behaves enough like a real one for the @ menu, in a campaign
// with Theron in it. hasLabel: is the box wrapped in its label? (Characters and
// world entries are, sessions aren't.)
async function openMentionBox(hasLabel){
    const app = loadApp();
    const menu = { ...makeFakeElement(), setAttribute(){} };
    const pane = makeFakeElement();
    app.document = { createElement: () => menu, querySelectorAll: () => [], querySelector: () => null };
    app.Event = class { constructor(type){ this.type = type; } };
    app.setTimeout = () => 1;
    app.clearTimeout = () => {};
    const panel = vm.runInContext("SessionPanel", app);
    panel.noteType.refreshList = async () => {};
    await app.saveItem("session_1", { id: "session_1", campaignId: "campaign_1", title: "S" });
    await app.saveItem("char_1", { id: "char_1", campaignId: "campaign_1", name: "Theron" });
    panel._sessions.session_1 = await app.loadItem("session_1");
    await app.refreshLinkableNotes();

    const placedAfter = [];
    const label = { after(){ placedAfter.push("label"); } };
    const box = {
        ...makeFakeElement(), isConnected: true, selectionStart: 0,
        after(){ placedAfter.push("box"); },
        closest: selector => selector === "label" ? (hasLabel ? label : null) : pane,
        setAttribute(){}, removeAttribute(){},
        setRangeText(text, start, end){
            this.value = this.value.slice(0, start) + text + this.value.slice(end);
            this.selectionStart = start + text.length;
        },
        dispatchEvent(event){ this.handlers[event.type](event); }
    };
    app.attachMentionMenu(box, "session_1");

    const type = text => { box.value += text; box.selectionStart = box.value.length; box.handlers.input(); };
    const press = async key => {
        let wasUsed = false; // true if the menu took the key instead of the text box
        box.handlers.keydown({ key, preventDefault(){ wasUsed = true; } });
        for (let i = 0; i < 20; i++) await null; // let any saving finish
        return wasUsed;
    };
    return { app, menu, pane, box, type, press, placedAfter, getLinks: () => panel._getSessionData("session_1").links };
}

test("@ menu: Enter fills in the name and links it, with or without a label around the box", async () => {
    for (const hasLabel of [true, false]){
        const { menu, box, type, press, placedAfter, getLinks } = await openMentionBox(hasLabel);
        assert.deepEqual(placedAfter, [hasLabel ? "label" : "box"]);
        type("Met @the");
        assert.equal(menu.hidden, false);
        assert.equal(await press("Enter"), true);
        assert.equal(box.value, "Met @Theron ");
        assert.deepEqual([...getLinks()], ["char_1"]);
        assert.equal(menu.hidden, true);
        assert.equal(await press("Enter"), false); // closed, so Enter is a new line again
    }
});

test("@ menu: creating needs an arrow key first, and Escape closes", async () => {
    const { app, menu, box, type, press, getLinks } = await openMentionBox(false);
    type("@Strahd");
    assert.equal(await press("Enter"), false);
    assert.equal(app.data.size, 2); // nothing was created
    await press("ArrowDown");
    assert.equal(await press("Enter"), true);
    const created = [...app.data.values()].map(text => JSON.parse(text)).find(note => note.name === "Strahd");
    assert.ok(created.id.startsWith("char_"));
    assert.deepEqual([...getLinks()], [created.id]);
    assert.equal(box.value, "@Strahd ");

    type("and @the");
    await press("Escape");
    assert.equal(menu.hidden, true);
});

test("@ menu: if creating fails, the text stays and no link is added", async () => {
    const { app, pane, box, type, press, getLinks } = await openMentionBox(false);
    app.saveItem = async () => { throw new Error("full"); };
    type("@Strahd");
    await press("ArrowDown");
    await press("Enter");
    assert.equal(box.value, "@Strahd");
    assert.equal(getLinks(), undefined);
    assert.match(pane.querySelector(".link-status").textContent, /Couldn't create/);
});

test("a link that isn't saved yet already shows on the other note", async () => {
    const { app } = await openMentionBox(false);
    app.addLink("session_1", "char_1");
    assert.match(app.buildLinkListsHTML({ id: "char_1", name: "Theron" }), /Mentioned in/);
});

test("picking a location saves its id, and plain text clears it", async () => {
    const app = loadApp();
    vm.runInContext('characterLocations = [{ id: "world_1", kind: "location", name: "Waterdeep", campaignId: "campaign_1" }]', app);
    assert.equal(app.findLocationId("waterDEEP "), "world_1");
    assert.equal(app.findLocationId("On the road"), "");
    const card = app.buildCharacterCardHTML({ id: "char_1", name: "T", location: "Old", locationId: "world_1" });
    assert.match(card, /world\.html\?[^"]*open=world_1">Waterdeep</);
});

test("dashboard draws the overview, tag results and search results for this campaign", async () => {
    const app = loadApp(Infinity, ["dashboard.js"]);
    const elements = {};
    app.document = { getElementById: id => elements[id] ||= makeFakeElement() };
    const add = note => app.saveItem(note.id, { campaignId: "campaign_1", ...note });
    await add({ id: "session_1", title: "Older", date: "2025-01-01" });
    await add({ id: "session_2", title: "Newest", date: "2025-02-01", summary: "A dragon!" });
    await add({ id: "world_1", kind: "quest", status: "open", name: "Save the town", tags: ["Main"] });
    await add({ id: "world_2", kind: "quest", status: "failed", name: "Lost cause" });
    await add({ id: "map_1", name: "Dragon Lair" });
    await add({ id: "map_2", name: "Dragon Elsewhere", campaignId: "campaign_2" });
    await app.refreshLinkableNotes();
    vm.runInContext("dashboardNotes = linkableNotes", app);

    const draw = async query => {
        app.window.location.search = "?campaign=campaign_1" + query;
        await app.drawDashboard();
        return elements["dashboard-content"].innerHTML;
    };
    const overview = await draw("");
    assert.match(overview, /Latest session<\/h2>\s*<h3><a[^>]*>Newest</);
    const quests = overview.split("Open quests")[1].split("Recently edited")[0];
    assert.ok(quests.includes("Save the town") && !quests.includes("Lost cause"));

    const tagged = await draw("&tag=main");
    assert.ok(tagged.includes("(1)") && tagged.includes("Save the town"));
    const found = await draw("&q=dragon");
    assert.ok(found.includes("(2)") && found.includes("Newest") && found.includes("Dragon Lair") && !found.includes("Elsewhere"));
    assert.match(await draw("&q=nothinghere"), /Nothing matches/);
    assert.equal((await draw("&tag=%3Cimg%3E")).includes("<img"), false);
});

// The app with Theron (linked to Mira) open in the side panel.
async function openTheron(extraFiles = []){
    const app = loadApp(Infinity, extraFiles);
    const lists = { innerHTML: "" };
    const select = { value: "", innerHTML: "", selectedIndex: 0 };
    const addButton = makeFakeElement();
    lists.addEventListener = (type, handler) => { lists[type] = handler; };
    const section = { querySelector: selector => ({ ".link-select": select, ".add-link-btn": addButton })[selector] || lists };
    const pane = { dataset: { sessionId: "char_1" }, querySelector: () => section, querySelectorAll: () => [] };
    app.document = {
        getElementById: () => makeFakeElement(), querySelector: () => null,
        querySelectorAll: selector => selector === ".pane-content" ? [pane] : []
    };
    app.setTimeout = () => 1;
    app.clearTimeout = () => {};
    const theron = { id: "char_1", campaignId: "campaign_1", name: "Theron", links: ["char_2", "world_1", "session_1"] };
    await app.saveItem("char_1", theron);
    await app.saveItem("char_2", { id: "char_2", campaignId: "campaign_1", name: "Mira" });
    await app.saveItem("world_1", { id: "world_1", campaignId: "campaign_1", kind: "lore", name: "Old Lore" });
    await app.saveItem("session_1", { id: "session_1", campaignId: "campaign_1", title: "The Mines" });
    const panel = vm.runInContext("SessionPanel", app);
    panel._sessions.char_1 = theron;
    // The full panel redraw isn't faked, only the part that lists links.
    panel.render = () => app.redrawLinkSections();
    await app.updateOpenLinks();
    return { app, lists, select, panel, section, pane };
}

test("deleting any note takes it out of the links of a note that's open", async () => {
    const cases = [
        ["Mira", app => app.deleteCharacter("char_2")],
        ["Old Lore", app => app.deleteWorldEntry("world_1")],
        ["The Mines", app => app.confirmDeleteSession({ dataset: { id: "session_1" } })]
    ];
    for (const [name, remove] of cases){
        const { app, lists, select } = await openTheron(["world.js"]);
        for (const fn of ["renderCharacters", "renderWorld", "renderSessions"]) app[fn] = async () => {};
        assert.ok(lists.innerHTML.includes(name), name);
        await remove(app);
        assert.equal(lists.innerHTML.includes(name), false, name);
        assert.equal(select.innerHTML.includes(name), false, name);
    }
});

test("a note made from any of the New cards can be linked from a note that's open", async () => {
    // Runs each page's real save code with the card itself faked.
    const values = { name: "Strahd", tags: [] };
    for (const create of ["addNewCharacterCard", "addNewWorldCard"]){
        const { app, select } = await openTheron(["world.js"]);
        for (const fn of ["renderCharacters", "renderWorld", "showWorldKind"]) app[fn] = async () => {};
        let save;
        app.addDraftCard = (...args) => { save = args.find(arg => typeof arg === "function"); };
        app[create]();
        await save(values, () => {});
        assert.ok(select.innerHTML.includes("Strahd"), create);
    }

    const { app, select } = await openTheron();
    app.renderSessions = async () => {};
    const card = makeFakeElement();
    card.remove = () => {};
    app.attachDraftSessionCardListeners(card);
    card.querySelector(".edit-title").value = "Castle Ravenloft";
    await card.querySelector(".save-btn").handlers.click({ target: {}, preventDefault(){} });
    assert.ok(select.innerHTML.includes("Castle Ravenloft"));
});

test("editing an open character keeps its location id and link right", async () => {
    const { app, panel } = await openTheron();
    vm.runInContext('characterLocations = [{ id: "world_5", kind: "location", campaignId: "campaign_1", name: "Waterdeep" }, { id: "world_6", kind: "location", campaignId: "campaign_1", name: "Neverwinter" }]', app);
    const link = { innerHTML: "" };
    const pane = { dataset: { sessionId: "char_1" }, querySelector: () => link };
    const edit = (field, value) => { panel.handleFieldChange("char_1", field, value); app.updateLocationId(pane, field); };
    const id = () => panel._getSessionData("char_1").locationId;

    panel._sessions.char_1 = { ...panel._sessions.char_1, location: "Waterdeep" }; // from before ids existed
    edit("notes", "hello");
    assert.equal(id(), "world_5");
    edit("location", "Neverwinter");
    assert.equal(id(), "world_6");
    edit("locationId", "world_gone"); // deleted, then made again under the same name
    assert.equal(id(), "world_6");
    assert.match(link.innerHTML, /open=world_6/);
    edit("location", "On the road");
    assert.equal(id(), "");
    assert.equal(link.innerHTML, "");

    // After a rename the text is old, but editing something else keeps the id.
    edit("locationId", "world_6");
    panel.handleFieldChange("char_1", "location", "Old Name");
    edit("notes", "again");
    assert.equal(id(), "world_6");
});

test("dashboard: a failed map load is tried again on the next search", async () => {
    const app = loadApp(Infinity, ["dashboard.js"]);
    const realLoad = app.loadItems;
    app.loadItems = async () => { throw new Error("offline"); };
    await assert.rejects(app.loadDashboardMaps());
    app.loadItems = realLoad;
    assert.equal((await app.loadDashboardMaps()).length, 0);
});

test("the link buttons add, remove and open the right note", async () => {
    const { app, lists, select, panel, section, pane } = await openTheron();
    panel.noteType.refreshList = async () => {};
    const opened = [];
    panel.open = id => opened.push(id);
    app.attachLinkListeners({ querySelectorAll: () => [pane] });
    const savedLinks = async () => {
        await panel._flushSave("char_1");
        return JSON.parse(app.data.get("char_1")).links;
    };

    // The list has one listener, which asks what was clicked.
    const clickInList = (className, dataset, keys = {}) => {
        let stayedOnPage = false;
        lists.click({ target: { closest: selector => selector === className ? { dataset } : null },
            preventDefault(){ stayedOnPage = true; }, ...keys });
        return stayedOnPage;
    };
    clickInList(".remove-link-btn", { removeId: "char_2" });
    assert.deepEqual(await savedLinks(), ["world_1", "session_1"]);
    assert.equal(lists.innerHTML.includes("Mira"), false);

    const addButton = section.querySelector(".add-link-btn");
    select.value = "";
    addButton.handlers.click(); // nothing chosen, so nothing happens
    select.value = "char_2";
    addButton.handlers.click();
    assert.deepEqual(await savedLinks(), ["world_1", "session_1", "char_2"]);

    // Characters open as a tab on this page. Other kinds, and Ctrl+click, follow the link.
    panel.noteType.prefix = "char_";
    assert.equal(clickInList(".note-link", { noteId: "char_2" }), true);
    assert.equal(clickInList(".note-link", { noteId: "world_1" }), false);
    assert.equal(clickInList(".note-link", { noteId: "char_2" }, { ctrlKey: true }), false);
    assert.deepEqual(opened, ["char_2"]);
});

test("@ menu: typing on while a note is being created loses nothing", async () => {
    const { app, box, type, press, getLinks } = await openMentionBox(false);
    const realSave = app.saveItem;
    let finishSaving;
    app.saveItem = async (...args) => {
        await new Promise(resolve => { finishSaving = resolve; }); // a slow connection
        return realSave(...args);
    };
    type("Then @Strahd");
    await press("ArrowDown");
    await press("Enter");
    type(" arrived");
    finishSaving();
    for (let i = 0; i < 20; i++) await null;
    assert.equal(box.value, "Then @Strahd arrived");
    assert.equal(getLinks().length, 1);
});

test("@ menu: a failed refresh after creating isn't reported as a failed save", async () => {
    const { app, pane, type, press, getLinks } = await openMentionBox(false);
    app.loadItems = async () => { throw new Error("offline"); };
    type("@Strahd");
    await press("ArrowDown");
    await press("Enter");
    assert.equal(getLinks().length, 1);
    assert.match(pane.querySelector(".link-status").textContent, /^Created/);
});

// The dashboard after its real load code has run, with a working fake address bar.
async function openDashboard(search){
    const app = loadApp(Infinity, ["dashboard.js"]);
    const elements = {};
    const tagButtons = ["Ally", "loot"].map(tag => ({ dataset: { tag }, focus(){} }));
    app.document = { getElementById: id => elements[id] ||= makeFakeElement(), querySelectorAll: () => tagButtons };
    app.window.location.search = search;
    app.history = { replaceState(state, title, url){ app.window.location.search = url.slice(url.indexOf("?")); } };
    await app.saveItem("char_1", { id: "char_1", campaignId: "campaign_1", name: "Theron", tags: ["Ally"] });
    await app.saveItem("char_2", { id: "char_2", campaignId: "campaign_1", name: "Mira", tags: ["loot"] });

    let load;
    app.window.addEventListener = (type, handler) => { load = handler; };
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/dashboard.js"), "utf8")
        .match(/window\.addEventListener\("load"[\s\S]*$/)[0], app);
    await load();
    const settle = async () => { for (let i = 0; i < 20; i++) await null; };
    return {
        elements,
        getUrl: () => app.window.location.search,
        getContent: () => elements["dashboard-content"].innerHTML,
        clickTag: async tag => {
            elements["dashboard-tags"].handlers.click({ target: { closest: () => tagButtons.find(b => b.dataset.tag === tag) } });
            await settle();
        },
        typeSearch: async text => {
            elements["dashboard-search"].value = text;
            elements["dashboard-search"].handlers.input();
            await settle();
        },
        failMaps: () => { app.loadItems = async () => { throw new Error("offline"); }; }
    };
}

test("dashboard: tags turn on, switch and off, and everything stays in the URL", async () => {
    const { getUrl, getContent, clickTag, typeSearch } = await openDashboard("?campaign=campaign_1");
    assert.match(getContent(), /Latest session/);

    await clickTag("Ally");
    assert.equal(getUrl(), "?campaign=campaign_1&tag=Ally");
    assert.ok(getContent().includes("Theron") && !getContent().includes("Mira"));
    await clickTag("loot"); // switches
    assert.equal(getUrl(), "?campaign=campaign_1&tag=loot");
    await typeSearch("mira & co");
    assert.equal(getUrl(), "?campaign=campaign_1&tag=loot&q=mira+%26+co");
    await clickTag("loot"); // the active one turns off, the search stays
    assert.equal(getUrl(), "?campaign=campaign_1&q=mira+%26+co");
    await typeSearch("");
    assert.equal(getUrl(), "?campaign=campaign_1");
    assert.match(getContent(), /Latest session/);
});

test("dashboard: coming back to a search shows the same results", async () => {
    const { elements, getContent } = await openDashboard("?campaign=campaign_1&q=theron");
    assert.equal(elements["dashboard-search"].value, "theron");
    assert.ok(getContent().includes("Theron") && !getContent().includes("Mira"));
});

test("dashboard: says so if results can't load", async () => {
    const { getContent, typeSearch, failMaps } = await openDashboard("?campaign=campaign_1");
    failMaps();
    await typeSearch("theron");
    assert.match(getContent(), /Couldn't load/);
});

test("@ menu: a note's own name doesn't offer to create a copy of it", async () => {
    const { app, menu, type } = await openMentionBox(false); // the open session is called "S"
    await app.refreshLinkableNotes();
    type("@S");
    assert.equal(menu.innerHTML.includes("Create"), false);
    type("tr");
    assert.equal(menu.innerHTML.includes("Create"), true);
});
