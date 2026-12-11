// --- lib/store.js ---
// Storage model, migration from older versions, merging, and CSV/JSON
// import/export. The pure functions work anywhere (and are unit tested);
// the chrome.storage wrappers need an extension context.
//
// chrome.storage.local layout (schema 4):
//   solves, midiSolves, dailySolves:  { "YYYY-MM-DD": Entry }  (one per game)
//   settings: { ...DEFAULT_SETTINGS }
//   lastSync: { mini: {at,start,end,full}, midi: {...}, daily: {...} }
//   syncStatus: progress of the running sync
//
// Entry: {
//   sec:  number | null   solve time in seconds (null = not solved / unknown)
//   id:   number | null   NYT puzzle id
//   pct:  number | null   percent filled (100 = solved)
//   star: "gold" | "blue" | null
//   help: boolean         check/reveal used on the first solve
//   at:   number | null   first-solve unix timestamp (seconds)
//   on:   string | null   first-solve date "YYYY-MM-DD"
//   src:  "api" | "page" | "import"
// }
(function (root) {
    const MM = (root.MM = root.MM || {});
    const SCHEMA = 4;

    const STORAGE_KEYS = { mini: "solves", midi: "midiSolves", daily: "dailySolves" };
    // Keys used by MiniMachine 1.x/2.x (Mini) and the 2.1 multi-game branch.
    const LEGACY_KEYS = { mini: "puzzles", midi: "midiPuzzles", daily: "dailyPuzzles" };

    const DEFAULT_SETTINGS = {
        autoSync: true, // quick sync whenever a crossword page opens
        syncGames: ["mini", "midi", "daily"], // games the sync buttons pull
        showNextButton: true, // floating "Next unsolved" button on puzzle pages
        showToasts: true, // on-page pop-ups (solve saved, personal best, ...)
        toastsPbOnly: false, // ...but after a solve, only pop up for a new personal best
        autoAdvance: false, // binge mode: jump to next unsolved after a solve
        bingeDelay: 2, // ...after this many seconds (0 = right away)
        excludeAssisted: false, // leave check/reveal solves out of stats
        badge: true, // show ✓ on the toolbar icon once today's Mini is solved
        reminder: false, // daily notification if today's Mini isn't solved
        reminderTime: "20:00",
        popupGame: "mini",
        theme: "system", // system | light | dark
    };

    const gameId = (g) => (STORAGE_KEYS[g] ? g : "mini");

    function cleanEntry(e) {
        if (!e || typeof e !== "object") return null;
        const sec = MM.parseTime(e.sec);
        return {
            sec,
            id: e.id != null && e.id !== "" && Number.isFinite(+e.id) ? +e.id : null,
            pct:
                sec != null
                    ? 100
                    : e.pct != null && e.pct !== "" && Number.isFinite(+e.pct)
                    ? Math.max(0, Math.min(100, Math.round(+e.pct)))
                    : null,
            star: e.star === "gold" || e.star === "blue" ? e.star : null,
            help: e.help === true || e.help === "true" || e.help === "yes",
            at: Number.isFinite(+e.at) && +e.at > 0 ? +e.at : null,
            on: MM.normalizeDate(e.on),
            src: ["api", "page", "import"].includes(e.src) ? e.src : "import",
        };
    }

    // Converts one game's historical storage into { date: Entry }.
    //  1.x/2.0: puzzles: [{ date: "M/D/YYYY", time: "m:ss" | number | null }]
    //           (2.0's SonicScraper stored raw seconds, with 0 = unsolved)
    //  2.1:     + star, usedAid, solvedOn; Midi/Crossword in their own keys
    //  3.0:     solves: { "YYYY-MM-DD": Entry } (Mini only)
    function migrate(data, g = "mini") {
        g = gameId(g);
        const solves = {};
        const current = data && data[STORAGE_KEYS[g]];
        if (current && typeof current === "object" && !Array.isArray(current)) {
            for (const [date, e] of Object.entries(current)) {
                const iso = MM.normalizeDate(date);
                const c = cleanEntry(e);
                if (iso && c) solves[iso] = c;
            }
        }
        const legacy = data && data[LEGACY_KEYS[g]];
        if (Array.isArray(legacy)) {
            for (const p of legacy) {
                const iso = MM.normalizeDate(p && p.date);
                if (!iso) continue;
                const incoming = cleanEntry({
                    sec: MM.parseTime(p.time),
                    star: p.star,
                    help: p.usedAid === true,
                    on: p.solvedOn,
                    src: "import",
                });
                solves[iso] = mergeEntry(solves[iso], incoming);
            }
        }
        return solves;
    }

    // Decide what to keep when new information arrives for a date.
    // NYT's own data wins, except that an "unsolved" reading never wipes a
    // time we already know about (e.g. from an import or a different account).
    function mergeEntry(existing, incoming) {
        if (!incoming) return existing || null;
        if (!existing) return incoming;
        if (!isSolved(incoming) && isSolved(existing)) {
            return { ...existing, id: existing.id ?? incoming.id };
        }
        if (incoming.src === "import" && existing.src !== "import" && isSolved(existing)) {
            return existing; // never let an import override verified data
        }
        if (incoming.src === "page" && existing.src === "api" && existing.sec != null) {
            return existing; // API time is exact; page scrape is a fallback
        }
        return {
            ...incoming,
            id: incoming.id ?? existing.id,
            star: incoming.star ?? existing.star,
            at: incoming.at ?? existing.at,
            on: incoming.on ?? existing.on,
        };
    }

    function mergeAll(solves, updates) {
        const out = { ...solves };
        let changed = 0;
        for (const [date, e] of Object.entries(updates || {})) {
            const iso = MM.normalizeDate(date);
            const c = cleanEntry(e);
            if (!iso || !c) continue;
            const merged = mergeEntry(out[iso], c);
            if (JSON.stringify(merged) !== JSON.stringify(out[iso])) {
                out[iso] = merged;
                changed++;
            }
        }
        return { solves: out, changed };
    }

    // Solved even if NYT didn't report a time.
    function isSolved(e) {
        return !!e && (e.sec != null || e.pct === 100);
    }

    // Newest unsolved date on or before `from`, from local data only.
    function findUnsolvedLocal(solves, from, g = "mini") {
        const first = MM.game(g).firstDate;
        for (let d = from; d >= first; d = MM.addDays(d, -1)) {
            if (!isSolved(solves[d])) return d;
        }
        return null;
    }

    // Flatten to a sorted list of { date, ...Entry }.
    function toList(solves, { solvedOnly = false } = {}) {
        return Object.entries(solves || {})
            .map(([date, e]) => ({ date, ...e }))
            .filter((r) => !solvedOnly || r.sec != null)
            .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }

    // --- CSV ---------------------------------------------------------------

    const CSV_COLUMNS = [
        "Game",
        "Date",
        "Weekday",
        "Time",
        "Seconds",
        "Star",
        "Assisted",
        "SolvedOn",
        "PuzzleId",
        "Source",
    ];

    function csvCell(v) {
        const s = v == null ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }

    // byGame: { mini: solves, midi: solves, daily: solves }
    function toCSV(byGame) {
        const lines = [CSV_COLUMNS.join(",")];
        for (const g of MM.GAME_IDS) {
            for (const r of toList(byGame[g])) {
                lines.push(
                    [
                        MM.GAMES[g].label,
                        r.date,
                        MM.WEEKDAYS_LONG[MM.weekday(r.date)],
                        r.sec != null ? MM.formatSeconds(r.sec) : "",
                        r.sec ?? "",
                        r.star ?? "",
                        r.help ? "yes" : "",
                        r.on ?? "",
                        r.id ?? "",
                        r.src,
                    ]
                        .map(csvCell)
                        .join(",")
                );
            }
        }
        return lines.join("\n") + "\n";
    }

    function parseCSVRows(text) {
        const rows = [];
        let row = [];
        let cell = "";
        let quoted = false;
        text = text.replace(/^﻿/, "");
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (quoted) {
                if (c === '"') {
                    if (text[i + 1] === '"') {
                        cell += '"';
                        i++;
                    } else quoted = false;
                } else cell += c;
            } else if (c === '"') quoted = true;
            else if (c === ",") {
                row.push(cell);
                cell = "";
            } else if (c === "\n" || c === "\r") {
                if (c === "\r" && text[i + 1] === "\n") i++;
                row.push(cell);
                rows.push(row);
                row = [];
                cell = "";
            } else cell += c;
        }
        if (cell !== "" || row.length) {
            row.push(cell);
            rows.push(row);
        }
        return rows.filter((r) => r.some((c) => c.trim() !== ""));
    }

    function gameFromLabel(s, fallback) {
        const v = String(s || "").trim().toLowerCase();
        if (!v) return fallback;
        if (v.includes("midi")) return "midi";
        if (v.includes("mini")) return "mini";
        if (v.includes("daily") || v.includes("crossword")) return "daily";
        return fallback;
    }

    // Accepts this extension's exports (old "Date,Time", 2.1's columns, and
    // the current multi-game format) and most hand-made sheets with a date
    // column and a time column. Rows without a Game column go to defaultGame.
    // Returns { updates: { mini: {...}, midi: {...}, daily: {...} }, skipped }.
    function fromCSV(text, defaultGame = "mini") {
        const rows = parseCSVRows(text);
        if (!rows.length) throw new Error("The file is empty.");
        const header = rows[0].map((h) => h.trim().toLowerCase());
        const col = (...names) => header.findIndex((h) => names.includes(h));
        const iDate = col("date", "print_date", "puzzle date");
        const iSec = col("seconds", "secs", "time (sec)", "time_seconds");
        const iTime = col("time", "solve time", "solve_time");
        if (iDate < 0 || (iSec < 0 && iTime < 0)) {
            throw new Error(
                'Expected a header row with a "Date" column and a "Time" or "Seconds" column.'
            );
        }
        const iGame = col("game", "puzzle", "type");
        const iStar = col("star");
        const iHelp = col("assisted", "help", "used_help", "usedaid", "used aid");
        const iOn = col("solvedon", "solved on", "solved_on", "first_solve_date");
        const iId = col("puzzleid", "puzzle_id", "id");
        const updates = { mini: {}, midi: {}, daily: {} };
        let skipped = 0;
        for (const r of rows.slice(1)) {
            const date = MM.normalizeDate(r[iDate]);
            if (!date) {
                skipped++;
                continue;
            }
            const g = iGame >= 0 ? gameFromLabel(r[iGame], defaultGame) : defaultGame;
            const sec =
                (iSec >= 0 ? MM.parseTime(r[iSec]) : null) ??
                (iTime >= 0 ? MM.parseTime(r[iTime]) : null);
            updates[g][date] = {
                sec,
                star: iStar >= 0 ? (r[iStar] || "").trim().toLowerCase() : null,
                help:
                    iHelp >= 0 &&
                    ["yes", "true", "1", "y"].includes((r[iHelp] || "").trim().toLowerCase()),
                on: iOn >= 0 ? r[iOn] : null,
                id: iId >= 0 && r[iId] ? r[iId] : null,
                src: "import",
            };
        }
        return { updates, skipped };
    }

    function toJSON(byGame, settings) {
        return JSON.stringify(
            {
                app: "MiniMachine",
                schema: SCHEMA,
                exportedAt: new Date().toISOString(),
                settings,
                games: byGame,
            },
            null,
            2
        );
    }

    function fromJSON(text) {
        const data = JSON.parse(text);
        const updates = {};
        if (data.games) {
            for (const g of MM.GAME_IDS) {
                updates[g] = migrate({ [STORAGE_KEYS[g]]: data.games[g] || {} }, g);
            }
        } else {
            // 3.0 backups held Mini solves under "solves"
            for (const g of MM.GAME_IDS) updates[g] = migrate(data, g);
        }
        return { updates, settings: data.settings || null };
    }

    // --- chrome.storage wrappers ---------------------------------------------

    function storageGet(keys) {
        return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
    }
    function storageSet(obj) {
        return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
    }

    // Moves any older layout to the current one (idempotent).
    async function migrateStorage() {
        const keys = ["schema", ...Object.values(STORAGE_KEYS), ...Object.values(LEGACY_KEYS)];
        const data = await storageGet(keys);
        const hasLegacy = Object.values(LEGACY_KEYS).some((k) => k in data);
        if (data.schema === SCHEMA && !hasLegacy) return;
        const patch = { schema: SCHEMA };
        for (const g of MM.GAME_IDS) patch[STORAGE_KEYS[g]] = migrate(data, g);
        await storageSet(patch);
        // Only drop legacy keys this pass actually read and converted.
        const converted = Object.values(LEGACY_KEYS).filter((k) => k in data);
        chrome.storage.local.remove([
            ...converted,
            "mode",
            "autoNavActive",
            "sonicPhase",
            "archiveYear",
            "archiveMonth",
            "sonicPending",
            "sonicAll",
            ...(data.schema === SCHEMA ? [] : ["lastSync"]),
        ]);
    }

    async function loadSolves(g = "mini") {
        await migrateStorage();
        const key = STORAGE_KEYS[gameId(g)];
        const data = await storageGet(key);
        return data[key] || {};
    }

    async function loadAllSolves() {
        await migrateStorage();
        const data = await storageGet(Object.values(STORAGE_KEYS));
        const out = {};
        for (const g of MM.GAME_IDS) out[g] = data[STORAGE_KEYS[g]] || {};
        return out;
    }

    async function loadSettings() {
        const { settings } = await storageGet("settings");
        return { ...DEFAULT_SETTINGS, ...(settings || {}) };
    }

    async function saveSettings(patch) {
        const settings = { ...(await loadSettings()), ...patch };
        await storageSet({ settings });
        return settings;
    }

    // Writes go through the background worker so they are serialized.
    function sendToBackground(msg) {
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage(msg, (res) => {
                if (chrome.runtime.lastError)
                    reject(new Error(chrome.runtime.lastError.message));
                else if (res && res.error) reject(new Error(res.error));
                else resolve(res);
            });
        });
    }

    function mergeSolves(game, updates, extra = {}) {
        return sendToBackground({ type: "mergeSolves", game: gameId(game), updates, ...extra });
    }

    Object.assign(MM, {
        SCHEMA,
        STORAGE_KEYS,
        LEGACY_KEYS,
        DEFAULT_SETTINGS,
        cleanEntry,
        migrate,
        mergeEntry,
        mergeAll,
        isSolved,
        findUnsolvedLocal,
        toList,
        toCSV,
        fromCSV,
        parseCSVRows,
        toJSON,
        fromJSON,
        storageGet,
        storageSet,
        migrateStorage,
        loadSolves,
        loadAllSolves,
        loadSettings,
        saveSettings,
        sendToBackground,
        mergeSolves,
    });
})(typeof globalThis !== "undefined" ? globalThis : this);
