// Run from dnd-notetaker/ with:  node --test tests/readiness.test.js
// Uses Node's built-in test runner, so there's nothing to install.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Loads our browser scripts into a sandbox with a fake localStorage.
// maxItems lets a test simulate the browser running out of space.
function loadApp(maxItems = Infinity){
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
    ["supabaseClient.js", "storage.js", "backup.js", "sessions.js"].forEach(file => {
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
            const id = ["campaign_", "session_", "char_"][random(3)] + i;
            await app.saveItem(id, {
                id, name: text(), summary: text(), campaignId: "campaign_0",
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
