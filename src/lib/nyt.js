// --- lib/nyt.js ---
// Client for the NYT Games endpoints MiniMachine relies on. These are
// undocumented; this matches how nytimes.com itself loads the Mini archive
// as of December 2026 (the old /svc/crosswords/v3/puzzles.json list and
// /svc/crosswords/v6/game/{id}.json endpoints were retired).
//
//   Archive (puzzle ids):  /svc/games/v1/archive/{apiKey}/{start}/{end}
//                          public; at most 31 puzzles per response
//   Saved games (you):     /svc/games/state/{apiKey}/latests?puzzle_ids=..
//                          at most 30 ids per request, needs the NYT-S cookie
//
// apiKey is crossword_mini, crossword_midi or crossword_daily.
// Must run on https://www.nytimes.com (a content script) so the user's
// session cookie is sent.
(function (root) {
    const MM = (root.MM = root.MM || {});

    const BASE = "https://www.nytimes.com";
    const ARCHIVE_DAYS = 31;
    const STATE_BATCH = 30;

    class NYTError extends Error {
        constructor(message, status, code) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    function createClient({ fetchImpl, signal, game = "mini" } = {}) {
        const apiKey = MM.game(game).apiKey;
        const doFetch = fetchImpl || ((...a) => root.fetch(...a));

        async function request(path, { allow400 = false } = {}) {
            for (let attempt = 0; ; attempt++) {
                if (signal && signal.aborted) throw new NYTError("Cancelled", 0, "cancelled");
                let res;
                try {
                    res = await doFetch(BASE + path, {
                        credentials: "include",
                        headers: { Accept: "application/json" },
                        signal,
                    });
                } catch (e) {
                    if (signal && signal.aborted)
                        throw new NYTError("Cancelled", 0, "cancelled");
                    if (attempt < 3) {
                        await sleep(500 * 2 ** attempt);
                        continue;
                    }
                    throw new NYTError(`Network error: ${e.message}`, 0, "network");
                }
                if (res.ok) return res.json();
                if ((res.status === 429 || res.status >= 500) && attempt < 3) {
                    const retry = Number(res.headers.get("Retry-After"));
                    await sleep(retry > 0 ? retry * 1000 : 800 * 2 ** attempt);
                    continue;
                }
                const body = await res.text().catch(() => "");
                if (res.status === 400 && allow400 && /end before start/i.test(body)) {
                    return [];
                }
                if (res.status === 401 || res.status === 403) {
                    throw new NYTError(
                        "Not signed in to NYT Games. Sign in on nytimes.com and try again.",
                        res.status,
                        "auth"
                    );
                }
                throw new NYTError(
                    `NYT answered ${res.status} for ${path.split("?")[0]}`,
                    res.status,
                    res.status === 404 ? "not_found" : "http"
                );
            }
        }

        // One archive window; splits itself if the 31-result cap may have cut it.
        async function archiveWindow(start, end) {
            const data = await request(
                `/svc/games/v1/archive/${apiKey}/${start}/${end}`,
                { allow400: true }
            );
            const list = Array.isArray(data)
                ? data
                : Array.isArray(data && data.results)
                ? data.results
                : null;
            if (!list) throw new NYTError("Unexpected archive response", 200, "parse");
            if (list.length < ARCHIVE_DAYS || start === end) return list;
            const mid = MM.addDays(start, Math.floor(MM.diffDays(start, end) / 2));
            const [a, b] = await Promise.all([
                archiveWindow(start, mid),
                archiveWindow(MM.addDays(mid, 1), end),
            ]);
            return a.concat(b);
        }

        // Every puzzle between two ISO dates: [{ id, date }], oldest first.
        // On dates with two puzzles, the lowest id (the regular Mini) wins.
        async function archive(start, end, { concurrency = 4, onWindow } = {}) {
            const windows = [];
            for (let s = start; s <= end; s = MM.addDays(s, ARCHIVE_DAYS)) {
                const e = MM.addDays(s, ARCHIVE_DAYS - 1);
                windows.push([s, e < end ? e : end]);
            }
            const byDate = new Map();
            await pool(windows, concurrency, async ([s, e]) => {
                for (const p of await archiveWindow(s, e)) {
                    const date = MM.normalizeDate(p.print_date);
                    const id = Number(p.id ?? p.puzzle_id);
                    if (!date || !Number.isFinite(id)) continue;
                    const prev = byDate.get(date);
                    if (!prev || id < prev.id) byDate.set(date, { id, date });
                }
                onWindow && onWindow();
            });
            return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
        }

        // Saved game states for puzzle ids: Map<id, Entry-like>.
        async function states(ids, { concurrency = 3, onBatch } = {}) {
            const batches = [];
            for (let i = 0; i < ids.length; i += STATE_BATCH)
                batches.push(ids.slice(i, i + STATE_BATCH));
            const out = new Map();
            await pool(batches, concurrency, async (batch) => {
                const data = await request(
                    `/svc/games/state/${apiKey}/latests?puzzle_ids=${batch.join(",")}`
                );
                for (const s of (data && data.states) || []) {
                    if (s.game && s.game !== apiKey) continue;
                    out.set(Number(s.puzzle_id), parseGameData(s.game_data || {}));
                }
                onBatch && onBatch(batch.length);
            });
            return out;
        }

        return { request, archive, archiveWindow, states };
    }

    // Same rule the NYT web app uses: solved once firstSolve is set and
    // there's a first-solve date (older states may omit the date field).
    function parseGameData(g) {
        const solved =
            (g.firstSolve || 0) > 0 && (!("firstSolveDate" in g) || g.firstSolveDate != null);
        const sec = solved ? MM.parseTime(g.playTimeSeconds) : null;
        return {
            sec,
            pct: solved
                ? 100
                : g.completionFraction != null
                ? Math.round(100 * g.completionFraction)
                : null,
            star: g.star || null,
            help: !!(g.firstSolveUsedAid || g.revealed || g.usedHelp),
            at: typeof g.firstSolve === "number" && g.firstSolve > 1e9 ? g.firstSolve : null,
            on: solved ? MM.normalizeDate(g.firstSolveDate) : null,
            solved,
        };
    }

    async function pool(items, size, fn) {
        let i = 0;
        const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
            while (i < items.length) await fn(items[i++]);
        });
        await Promise.all(workers);
    }

    Object.assign(MM, { NYTError, createClient, parseGameData });
})(typeof globalThis !== "undefined" ? globalThis : this);
