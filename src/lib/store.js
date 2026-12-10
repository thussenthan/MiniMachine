// --- lib/store.js ---
// Storage model, migration from older versions, merging, and CSV/JSON
// import/export. The pure functions work anywhere (and are unit tested);
// the chrome.storage wrappers need an extension context.
//
// chrome.storage.local layout (schema 3):
//   solves:   { "YYYY-MM-DD": Entry }
//   settings: { ...DEFAULT_SETTINGS }
//   syncStatus, lastSync: sync bookkeeping
//
// Entry: {
//   sec:  number | null   solve time in seconds (null = not solved)
//   id:   number | null   NYT puzzle id
//   pct:  number | null   percent filled (0-100) for unsolved attempts
//   star: "gold" | "blue" | null
//   help: boolean         check/reveal used on the first solve
//   at:   number | null   first-solve unix timestamp (seconds)
//   src:  "api" | "page" | "import"
// }
(function (root) {
    const MM = (root.MM = root.MM || {});
    const SCHEMA = 3;

    const DEFAULT_SETTINGS = {
        autoSync: true, // quick sync whenever a crossword page opens
        showNextButton: true, // floating "Next unsolved" button on Mini pages
        autoAdvance: false, // binge mode: jump to next unsolved after a solve
        excludeAssisted: false, // leave check/reveal solves out of stats
        badge: true, // show ✓ on the toolbar icon once today's Mini is solved
        reminder: false, // daily notification if today's Mini isn't solved
        reminderTime: "20:00",
    };

    function cleanEntry(e) {
        if (!e || typeof e !== "object") return null;
        const sec = MM.parseTime(e.sec);
        const out = {
            sec,
            id: Number.isFinite(+e.id) && e.id !== null && e.id !== "" ? +e.id : null,
            pct:
                sec != null
                    ? 100
                    : Number.isFinite(+e.pct) && e.pct !== null
                    ? Math.max(0, Math.min(100, Math.round(+e.pct)))
                    : null,
            star: e.star === "gold" || e.star === "blue" ? e.star : null,
            help: e.help === true || e.help === "true" || e.help === "yes",
            at: Number.isFinite(+e.at) && +e.at > 0 ? +e.at : null,
            src: ["api", "page", "import"].includes(e.src) ? e.src : "import",
        };
        return out;
    }

    // Converts any historical storage shape into { date: Entry }.
    //  v1/v2: puzzles: [{ date: "M/D/YYYY", time: "m:ss" | number | null }]
    //  (v2's SonicScraper stored raw seconds, with 0 meaning unsolved)
    function migrate(data) {
        const solves = {};
        if (data && data.solves && typeof data.solves === "object") {
            for (const [date, e] of Object.entries(data.solves)) {
                const iso = MM.normalizeDate(date);
                const c = cleanEntry(e);
                if (iso && c) solves[iso] = c;
            }
        }
        if (data && Array.isArray(data.puzzles)) {
            for (const p of data.puzzles) {
                const iso = MM.normalizeDate(p && p.date);
                if (!iso) continue;
                const sec = MM.parseTime(p.time);
                const incoming = cleanEntry({ sec, src: "import" });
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
        if (incoming.sec == null && existing.sec != null) {
            return {
                ...existing,
                id: existing.id ?? incoming.id,
            };
        }
        if (incoming.src === "import" && existing.src !== "import" && existing.sec != null) {
            return existing; // never let an import override verified data
        }
        if (
            incoming.src === "page" &&
            existing.src === "api" &&
            existing.sec != null
        ) {
            return existing; // API time is exact; page scrape is a fallback
        }
        return {
            ...incoming,
            id: incoming.id ?? existing.id,
            star: incoming.star ?? existing.star,
            at: incoming.at ?? existing.at,
        };
    }

    function mergeAll(solves, updates) {
        const out = { ...solves };
        let changed = 0;
        for (const [date, e] of Object.entries(updates)) {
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
    function findUnsolvedLocal(solves, from) {
        for (let d = from; d >= MM.MINI_START; d = MM.addDays(d, -1)) {
            if (!isSolved(solves[d])) return d;
        }
        return null;
    }

    // Flatten to a sorted list of { date, ...Entry }.
    function toList(solves, { solvedOnly = false } = {}) {
        return Object.entries(solves)
            .map(([date, e]) => ({ date, ...e }))
            .filter((r) => !solvedOnly || r.sec != null)
            .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }

    // --- CSV ---------------------------------------------------------------

    const CSV_COLUMNS = [
        "Date",
        "Weekday",
        "Time",
        "Seconds",
        "Star",
        "Assisted",
        "PuzzleId",
        "Source",
    ];

    function csvCell(v) {
        const s = v == null ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }

    function toCSV(solves) {
        const lines = [CSV_COLUMNS.join(",")];
        for (const r of toList(solves)) {
            lines.push(
                [
                    r.date,
                    MM.WEEKDAYS_LONG[MM.weekday(r.date)],
                    r.sec != null ? MM.formatSeconds(r.sec) : "",
                    r.sec ?? "",
                    r.star ?? "",
                    r.help ? "yes" : "",
                    r.id ?? "",
                    r.src,
                ]
                    .map(csvCell)
                    .join(",")
            );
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

    // Accepts this extension's export (old "Date,Time" or the new columns)
    // and most hand-made sheets with a date column and a time column.
    function fromCSV(text) {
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
        const iStar = col("star");
        const iHelp = col("assisted", "help", "used_help");
        const iId = col("puzzleid", "puzzle_id", "id");
        const updates = {};
        let skipped = 0;
        for (const r of rows.slice(1)) {
            const date = MM.normalizeDate(r[iDate]);
            if (!date) {
                skipped++;
                continue;
            }
            const sec =
                (iSec >= 0 ? MM.parseTime(r[iSec]) : null) ??
                (iTime >= 0 ? MM.parseTime(r[iTime]) : null);
            updates[date] = {
                sec,
                star: iStar >= 0 ? (r[iStar] || "").trim().toLowerCase() : null,
                help:
                    iHelp >= 0 &&
                    ["yes", "true", "1", "y"].includes(
                        (r[iHelp] || "").trim().toLowerCase()
                    ),
                id: iId >= 0 && r[iId] ? r[iId] : null,
                src: "import",
            };
        }
        return { updates, skipped };
    }

    function toJSON(solves, settings) {
        return JSON.stringify(
            {
                app: "MiniMachine",
                schema: SCHEMA,
                exportedAt: new Date().toISOString(),
                settings,
                solves,
            },
            null,
            2
        );
    }

    function fromJSON(text) {
        const data = JSON.parse(text);
        const solves = migrate(data);
        // Respect the original source of a MiniMachine backup.
        return { updates: solves, settings: data.settings || null };
    }

    // --- chrome.storage wrappers ---------------------------------------------

    function storageGet(keys) {
        return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
    }
    function storageSet(obj) {
        return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
    }

    async function loadSolves() {
        const data = await storageGet(["solves", "puzzles", "schema"]);
        if (data.schema === SCHEMA && data.solves) return data.solves;
        const solves = migrate(data);
        await storageSet({ solves, schema: SCHEMA });
        chrome.storage.local.remove(["puzzles", "mode", "autoNavActive",
            "sonicPhase", "archiveYear", "archiveMonth", "sonicPending", "sonicAll"]);
        return solves;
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

    function mergeSolves(updates, extra = {}) {
        return sendToBackground({ type: "mergeSolves", updates, ...extra });
    }

    Object.assign(MM, {
        SCHEMA,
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
        loadSolves,
        loadSettings,
        saveSettings,
        sendToBackground,
        mergeSolves,
    });
})(typeof globalThis !== "undefined" ? globalThis : this);
