// --- lib/sync.js ---
// Pulls solve data from NYT into storage. Runs in the content script.
(function (root) {
    const MM = (root.MM = root.MM || {});

    // Sync every puzzle of `game` between two ISO dates. Reports progress
    // through onProgress({ phase, done, total }).
    // Returns { puzzles, solved, changed }.
    async function syncRange(game, start, end, { signal, onProgress } = {}) {
        const g = MM.game(game);
        if (start < g.firstDate) start = g.firstDate;
        const latest = MM.latestPuzzleDate(new Date(), g.id);
        if (end > latest) end = latest;
        if (start > end) return { puzzles: 0, solved: 0, changed: 0 };

        const client = MM.createClient({ signal, game: g.id });
        const windows = Math.ceil((MM.diffDays(start, end) + 1) / 31);
        let done = 0;
        const report = (phase, total) =>
            onProgress && onProgress({ phase: `${g.label}: ${phase}`, done, total });

        report("finding puzzles", windows);
        const puzzles = await client.archive(start, end, {
            onWindow: () => {
                done++;
                report("finding puzzles", windows);
            },
        });

        done = 0;
        report("reading your solves", puzzles.length);
        const states = await client.states(
            puzzles.map((p) => p.id),
            {
                onBatch: (n) => {
                    done += n;
                    report("reading your solves", puzzles.length);
                },
            }
        );

        const updates = {};
        let solved = 0;
        for (const p of puzzles) {
            const s = states.get(p.id);
            updates[p.date] = {
                id: p.id,
                sec: s ? s.sec : null,
                pct: s ? s.pct : null,
                star: s ? s.star : null,
                help: s ? s.help : false,
                at: s ? s.at : null,
                on: s ? s.on : null,
                src: "api",
            };
            if (s && s.solved) solved++;
        }
        const res = await MM.mergeSolves(g.id, updates, { syncedRange: [start, end] });
        return { puzzles: puzzles.length, solved, changed: res ? res.changed : 0 };
    }

    // Newest unsolved puzzle on or before `from`, checking NYT as it goes so
    // the answer is right even if the local data is stale.
    async function findUnsolved(game, from, { signal } = {}) {
        const first = MM.game(game).firstDate;
        let end = from;
        while (end >= first) {
            const start = MM.addDays(end, -30);
            await syncRange(game, start, end, { signal });
            const solves = await MM.loadSolves(game);
            for (let d = end; d >= start && d >= first; d = MM.addDays(d, -1)) {
                if (!MM.isSolved(solves[d])) return d;
            }
            end = MM.addDays(start, -1);
        }
        return null; // every puzzle ever is solved!
    }

    Object.assign(MM, { syncRange, findUnsolved });
})(typeof globalThis !== "undefined" ? globalThis : this);
