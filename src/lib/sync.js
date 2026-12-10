// --- lib/sync.js ---
// Pulls solve data from NYT into storage. Runs in the content script.
(function (root) {
    const MM = (root.MM = root.MM || {});

    // Sync every Mini between two ISO dates. Reports progress through
    // onProgress({ phase, done, total }). Returns { puzzles, solved, changed }.
    async function syncRange(start, end, { signal, onProgress } = {}) {
        if (start < MM.MINI_START) start = MM.MINI_START;
        const latest = MM.latestPuzzleDate();
        if (end > latest) end = latest;
        if (start > end) return { puzzles: 0, solved: 0, changed: 0 };

        const client = MM.createClient({ signal });
        const windows = Math.ceil((MM.diffDays(start, end) + 1) / 31);
        let done = 0;
        const report = (phase, total) =>
            onProgress && onProgress({ phase, done, total });

        report("Finding puzzles", windows);
        const puzzles = await client.archive(start, end, {
            onWindow: () => {
                done++;
                report("Finding puzzles", windows);
            },
        });

        done = 0;
        report("Reading your solves", puzzles.length);
        const states = await client.states(
            puzzles.map((p) => p.id),
            {
                onBatch: (n) => {
                    done += n;
                    report("Reading your solves", puzzles.length);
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
                src: "api",
            };
            if (s && s.solved) solved++;
        }
        const res = await MM.mergeSolves(updates, {
            syncedRange: [start, end],
        });
        return { puzzles: puzzles.length, solved, changed: res ? res.changed : 0 };
    }

    // Newest unsolved Mini on or before `from`, checking NYT as it goes so
    // the answer is right even if the local data is stale.
    async function findUnsolved(from, { signal } = {}) {
        let end = from;
        while (end >= MM.MINI_START) {
            const start = MM.addDays(end, -30);
            await syncRange(start, end, { signal });
            const solves = await MM.loadSolves();
            for (let d = end; d >= start && d >= MM.MINI_START; d = MM.addDays(d, -1)) {
                if (!MM.isSolved(solves[d])) return d;
            }
            end = MM.addDays(start, -1);
        }
        return null; // every Mini ever is solved!
    }

    Object.assign(MM, { syncRange, findUnsolved });
})(typeof globalThis !== "undefined" ? globalThis : this);
