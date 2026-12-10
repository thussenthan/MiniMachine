// Unit tests for the pure library code. Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");

require("../src/lib/dates.js");
require("../src/lib/store.js");
require("../src/lib/stats.js");
require("../src/lib/nyt.js");
const MM = globalThis.MM;

test("date arithmetic is timezone-proof", () => {
    assert.equal(MM.addDays("2024-02-28", 1), "2024-02-29");
    assert.equal(MM.addDays("2024-03-10", 1), "2024-03-11"); // US DST start
    assert.equal(MM.addDays("2014-08-21", -1), "2014-08-20");
    assert.equal(MM.diffDays("2014-08-21", "2014-08-31"), 10);
    assert.equal(MM.weekday("2014-08-21"), 4); // Thursday
    assert.ok(MM.isSaturday("2025-01-04"));
});

test("normalizeDate handles old and new formats", () => {
    assert.equal(MM.normalizeDate("8/21/2014"), "2014-08-21");
    assert.equal(MM.normalizeDate("2014/08/21"), "2014-08-21");
    assert.equal(MM.normalizeDate("2014-08-21"), "2014-08-21");
    assert.equal(MM.normalizeDate("2/30/2020"), null);
    assert.equal(MM.normalizeDate("garbage"), null);
});

test("latestPuzzleDate follows NYT release times", () => {
    // Weekday: Wed 2025-12-10 21:59 ET -> today's; 22:00 ET -> tomorrow's.
    assert.equal(MM.latestPuzzleDate(new Date("2025-12-11T02:59:00Z")), "2025-12-10");
    assert.equal(MM.latestPuzzleDate(new Date("2025-12-11T03:00:00Z")), "2025-12-11");
    // Saturday 6 p.m. ET -> Sunday's puzzle.
    assert.equal(MM.latestPuzzleDate(new Date("2025-12-13T22:59:00Z")), "2025-12-13");
    assert.equal(MM.latestPuzzleDate(new Date("2025-12-13T23:00:00Z")), "2025-12-14");
    // Summer (EDT): Mon 2025-07-07 22:00 EDT = 02:00Z
    assert.equal(MM.latestPuzzleDate(new Date("2025-07-08T02:00:00Z")), "2025-07-08");
});

test("daily Crossword and Midi release schedules", () => {
    // Sunday 18:00 ET: the daily's Monday puzzle is out, the Mini's isn't.
    const sunEvening = new Date("2025-12-14T23:30:00Z"); // Sun 18:30 EST
    assert.equal(MM.latestPuzzleDate(sunEvening, "daily"), "2025-12-15");
    assert.equal(MM.latestPuzzleDate(sunEvening, "mini"), "2025-12-14");
    // Saturday 18:00 ET: Sunday's puzzle for every game.
    const satEvening = new Date("2025-12-13T23:30:00Z");
    for (const g of ["mini", "midi", "daily"]) assert.equal(MM.latestPuzzleDate(satEvening, g), "2025-12-14");
    assert.equal(MM.totalPuzzles("midi", new Date("2026-03-01T15:00:00Z")), 5);
    assert.ok(MM.totalPuzzles("daily") > 12000);
    assert.ok(MM.isBigDay("2025-12-14", "daily")); // Sunday
    assert.ok(MM.isBigDay("2025-12-13", "mini")); // Saturday
});

test("parsePuzzleUrl / puzzleUrl", () => {
    assert.deepEqual(MM.parsePuzzleUrl("https://www.nytimes.com/crosswords/game/midi/2026/02/25"), {
        game: "midi",
        date: "2026-02-25",
    });
    assert.deepEqual(MM.parsePuzzleUrl("https://www.nytimes.com/crosswords/game/daily/2000/01/01?x=1"), {
        game: "daily",
        date: "2000-01-01",
    });
    assert.equal(MM.parsePuzzleUrl("https://www.nytimes.com/crosswords/game/spelling-bee"), null);
    assert.equal(MM.puzzleUrl("2000-01-01", "daily"), "https://www.nytimes.com/crosswords/game/daily/2000/01/01");
});

test("dateFromMiniUrl", () => {
    assert.equal(
        MM.dateFromMiniUrl("https://www.nytimes.com/crosswords/game/mini/2024/05/01"),
        "2024-05-01"
    );
    assert.equal(
        MM.dateFromMiniUrl("https://www.nytimes.com/crosswords/game/mini/2024/05/01?page=x"),
        "2024-05-01"
    );
    const now = new Date("2025-12-10T15:00:00Z");
    assert.equal(MM.dateFromMiniUrl("https://www.nytimes.com/crosswords/game/mini", now), "2025-12-10");
    assert.equal(MM.dateFromMiniUrl("https://www.nytimes.com/crosswords/game/daily/2024/05/01"), null);
    assert.equal(MM.dateFromMiniUrl("https://www.nytimes.com/crosswords/game/midi"), null);
});

test("parseTime / formatSeconds", () => {
    assert.equal(MM.parseTime("1:05"), 65);
    assert.equal(MM.parseTime("1:01:05"), 3665);
    assert.equal(MM.parseTime("0:00"), null);
    assert.equal(MM.parseTime(0), null);
    assert.equal(MM.parseTime(42), 42);
    assert.equal(MM.parseTime("42"), 42);
    assert.equal(MM.parseTime("null"), null);
    assert.equal(MM.parseTime("32 seconds"), 32);
    assert.equal(MM.parseTime("1 minute and 5 seconds"), 65);
    assert.equal(MM.formatSeconds(65), "1:05");
    assert.equal(MM.formatSeconds(3665), "1:01:05");
    assert.equal(MM.formatSeconds(null), "—");
});

test("migrates v1 (m:ss strings) and v2 (Sonic raw seconds) data", () => {
    const solves = MM.migrate({
        puzzles: [
            { date: "8/21/2014", time: "1:05" },
            { date: "8/22/2014", time: 47 }, // v2 Sonic
            { date: "8/23/2014", time: 0 }, // v2 Sonic: unsolved
            { date: "8/24/2014", time: null },
            { date: "bad", time: "1:00" },
        ],
    });
    assert.deepEqual(Object.keys(solves).sort(), ["2014-08-21", "2014-08-22", "2014-08-23", "2014-08-24"]);
    assert.equal(solves["2014-08-21"].sec, 65);
    assert.equal(solves["2014-08-22"].sec, 47);
    assert.equal(solves["2014-08-23"].sec, null);
    assert.equal(solves["2014-08-24"].sec, null);
});

test("migrates the 2.1 multi-game branch format", () => {
    const data = {
        puzzles: [{ date: "6/1/2025", time: "0:47", star: "gold", usedAid: false, solvedOn: "2025-06-01" }],
        midiPuzzles: [{ date: "2/25/2026", time: "1:30", star: "blue", usedAid: true }],
        dailyPuzzles: [{ date: "1/1/2000", time: "1:02:03" }],
    };
    assert.equal(MM.migrate(data, "mini")["2025-06-01"].star, "gold");
    assert.equal(MM.migrate(data, "mini")["2025-06-01"].on, "2025-06-01");
    assert.equal(MM.migrate(data, "midi")["2026-02-25"].help, true);
    assert.equal(MM.migrate(data, "daily")["2000-01-01"].sec, 3723);
    // a 3.0 store keeps working
    assert.equal(MM.migrate({ solves: { "2020-01-02": { sec: 30, src: "api" } } }, "mini")["2020-01-02"].sec, 30);
});

test("merge rules", () => {
    const api = { sec: 40, src: "api", id: 1, star: "gold" };
    // unsolved reading never wipes a known time
    assert.equal(MM.mergeEntry(api, MM.cleanEntry({ sec: null, src: "api" })).sec, 40);
    // imports don't override verified data
    assert.equal(MM.mergeEntry(MM.cleanEntry(api), MM.cleanEntry({ sec: 99, src: "import" })).sec, 40);
    // page scrape doesn't override API
    assert.equal(MM.mergeEntry(MM.cleanEntry(api), MM.cleanEntry({ sec: 41, src: "page" })).sec, 40);
    // API overrides page scrape
    assert.equal(
        MM.mergeEntry(MM.cleanEntry({ sec: 41, src: "page" }), MM.cleanEntry({ sec: 40, src: "api" })).sec,
        40
    );
    const { solves, changed } = MM.mergeAll({}, { "1/2/2020": { sec: "0:30", src: "page" } });
    assert.equal(changed, 1);
    assert.equal(solves["2020-01-02"].sec, 30);
    assert.equal(MM.mergeAll(solves, { "2020-01-02": { sec: 30, src: "page" } }).changed, 0);
});

test("CSV round trip and legacy CSV import", () => {
    const solves = {
        "2020-01-02": MM.cleanEntry({ sec: 30, src: "api", star: "gold", id: 7 }),
        "2020-01-03": MM.cleanEntry({ sec: null, src: "api", pct: 50 }),
    };
    const daily = { "1999-05-05": MM.cleanEntry({ sec: 900, src: "api" }) };
    const csv = MM.toCSV({ mini: solves, midi: {}, daily });
    const back = MM.fromCSV(csv);
    assert.equal(back.updates.mini["2020-01-02"].sec, 30);
    assert.equal(back.updates.mini["2020-01-02"].star, "gold");
    assert.equal(back.updates.mini["2020-01-03"].sec, null);
    assert.equal(back.updates.daily["1999-05-05"].sec, 900);

    const legacy = MM.fromCSV("Date,Time\n1/2/2020,0:31\n1/3/2020,null\r\n\n");
    assert.equal(legacy.updates.mini["2020-01-02"].sec, 31);
    assert.equal(legacy.updates.mini["2020-01-03"].sec, null);
    // no Game column: goes to the game you're importing into
    assert.equal(MM.fromCSV("Date,Time\n1/2/2020,0:31", "midi").updates.midi["2020-01-02"].sec, 31);

    assert.throws(() => MM.fromCSV("foo,bar\n1,2"), /Date/);
    const quoted = MM.parseCSVRows('a,"b ""q"", c"\n1,2');
    assert.deepEqual(quoted[0], ["a", 'b "q", c']);
});

test("JSON backup round trip", () => {
    const solves = { "2020-01-02": MM.cleanEntry({ sec: 30, src: "api" }) };
    const back = MM.fromJSON(MM.toJSON({ mini: solves, midi: solves, daily: {} }, { autoSync: false }));
    assert.equal(back.updates.mini["2020-01-02"].sec, 30);
    assert.equal(back.updates.mini["2020-01-02"].src, "api");
    assert.equal(back.updates.midi["2020-01-02"].sec, 30);
    assert.equal(back.settings.autoSync, false);
});

test("summary statistics", () => {
    const s = MM.summarize([10, 20, 20, 50]);
    assert.equal(s.count, 4);
    assert.equal(s.mean, 25);
    assert.equal(s.median, 20);
    assert.equal(s.mode, 20);
    assert.equal(s.min, 10);
    assert.equal(s.max, 50);
    assert.equal(MM.summarize([]), null);
});

test("streaks", () => {
    const d = ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-05", "2025-01-06"];
    let st = MM.streaks(d, "2025-01-06");
    assert.equal(st.current, 2);
    assert.equal(st.longest, 3);
    assert.equal(st.longestStart, "2025-01-01");
    // Today not solved yet: yesterday's streak still counts.
    st = MM.streaks(d, "2025-01-07");
    assert.equal(st.current, 2);
    assert.equal(st.solvedToday, false);
    assert.equal(MM.streaks(d, "2025-01-08").current, 0);
});

test("possibleInLastDays counts Saturdays correctly", () => {
    // Week ending Sat 2025-01-11: exactly one Saturday.
    assert.equal(MM.possibleInLastDays(7, "2025-01-11", true), 1);
    assert.equal(MM.possibleInLastDays(7, "2025-01-11", false), 6);
    assert.equal(MM.possibleInLastDays(7, "2025-01-11", null), 7);
    assert.equal(MM.possibleInLastDays(14, "2025-01-11", true), 2);
    // Never before the first Mini.
    assert.equal(MM.possibleInLastDays(Infinity, "2014-08-23", null), 3);
    assert.equal(MM.possibleInLastDays(Infinity, "2014-08-23", true), 1);
    // per weekday, and for other games' start dates
    assert.equal(MM.possibleInLastDays(14, "2025-01-11", 0), 2); // Sundays
    assert.equal(MM.possibleInLastDays(Infinity, "2026-03-01", null, "2026-02-25"), 5);
});

test("histogram bins cover every value", () => {
    const times = [12, 19, 25, 25, 33, 61, 140];
    const h = MM.histogram(times);
    assert.equal(h.counts.reduce((a, b) => a + b, 0), times.length);
    assert.equal(MM.histogram([30, 30]).counts[0], 2);
});

test("rollingMean / linearTrend / personalBests", () => {
    assert.deepEqual(MM.rollingMean([2, 4, 6, 8], 2), [2, 3, 5, 7]);
    const t = MM.linearTrend([1, 2, 3]);
    assert.ok(Math.abs(t[0] - 1) < 1e-9 && Math.abs(t[2] - 3) < 1e-9);
    const pbs = MM.personalBests([
        { date: "a", sec: 50 },
        { date: "b", sec: 60 },
        { date: "c", sec: 30 },
    ]);
    assert.deepEqual(pbs.map((r) => r.date), ["a", "c"]);
});

test("NYT client: archive windows, split on cap, states batching, auth error", async () => {
    const calls = [];
    const day = (iso, id) => ({ id, print_date: iso, byline: "x" });
    const fetchImpl = async (url) => {
        calls.push(url);
        const u = new URL(url);
        let m;
        if ((m = u.pathname.match(/archive\/crossword_mini\/([\d-]+)\/([\d-]+)$/))) {
            const out = [];
            for (let d = m[1]; d <= m[2]; d = MM.addDays(d, 1)) out.push(day(d, 1000 + MM.diffDays("2020-01-01", d)));
            // a date with two puzzles (bonus) -> lowest id should win
            if (m[1] <= "2020-01-05" && m[2] >= "2020-01-05") out.push(day("2020-01-05", 99999));
            return json(out);
        }
        if (u.pathname.endsWith("/latests")) {
            const ids = u.searchParams.get("puzzle_ids").split(",");
            assert.ok(ids.length <= 30);
            return json({
                states: ids
                    .filter((id) => Number(id) % 2 === 0)
                    .map((id) => ({
                        puzzle_id: id,
                        game_data: { firstSolve: 1700000000, playTimeSeconds: 33, star: "gold", completionFraction: 1 },
                    })),
            });
        }
        return { ok: false, status: 404, text: async () => "", headers: new Map() };
    };
    const json = (body) => ({ ok: true, status: 200, json: async () => body, headers: new Map() });
    const client = MM.createClient({ fetchImpl, game: "mini" });
    const puzzles = await client.archive("2020-01-01", "2020-03-15");
    assert.equal(puzzles.length, 75);
    assert.equal(puzzles.find((p) => p.date === "2020-01-05").id, 1004);
    const states = await client.states(puzzles.map((p) => p.id));
    assert.equal(states.get(1000).sec, 33);
    assert.equal(states.get(1000).star, "gold");
    assert.equal(states.has(1001), false);

    const authClient = MM.createClient({
        fetchImpl: async () => ({ ok: false, status: 403, text: async () => "", headers: new Map() }),
    });
    await assert.rejects(authClient.states([1]), (e) => e.code === "auth");

    const futureClient = MM.createClient({
        fetchImpl: async () => ({
            ok: false,
            status: 400,
            text: async () => '{"error":"end before start"}',
            headers: new Map(),
        }),
    });
    assert.deepEqual(await futureClient.archive("2030-01-01", "2030-01-05"), []);
});

test("NYT client uses each game's API key", async () => {
    const seen = [];
    const fetchImpl = async (url) => {
        seen.push(url);
        return {
            ok: true,
            status: 200,
            headers: new Map(),
            json: async () =>
                url.includes("/latests")
                    ? { states: [{ game: "crossword_mini", puzzle_id: "5", game_data: { firstSolve: 1, playTimeSeconds: 9 } }] }
                    : [],
        };
    };
    const daily = MM.createClient({ fetchImpl, game: "daily" });
    await daily.archive("2000-01-01", "2000-01-02");
    const states = await daily.states([5]);
    assert.ok(seen[0].includes("/archive/crossword_daily/2000-01-01/2000-01-02"));
    assert.ok(seen[1].includes("/state/crossword_daily/latests?puzzle_ids=5"));
    assert.equal(states.size, 0); // a state for another game is ignored
});

test("parseGameData", () => {
    assert.deepEqual(MM.parseGameData({ firstSolve: 1700000000, playTimeSeconds: 45, star: "blue", firstSolveUsedAid: true }), {
        sec: 45,
        pct: 100,
        star: "blue",
        help: true,
        at: 1700000000,
        on: null,
        solved: true,
    });
    // NYT's rule: firstSolve set *and* a first-solve date
    assert.equal(MM.parseGameData({ firstSolve: 1, firstSolveDate: null, playTimeSeconds: 5 }).solved, false);
    assert.equal(MM.parseGameData({ firstSolve: 1, firstSolveDate: "2025-06-01", playTimeSeconds: 5 }).on, "2025-06-01");
    const unsolved = MM.parseGameData({ completionFraction: 0.4, playTimeSeconds: 80 });
    assert.equal(unsolved.sec, null);
    assert.equal(unsolved.pct, 40);
});
