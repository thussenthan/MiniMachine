// --- lib/stats.js ---
// Pure statistics helpers over solve lists ({ date, sec, ... }).
(function (root) {
    const MM = (root.MM = root.MM || {});

    function summarize(times) {
        const t = times.filter((x) => Number.isFinite(x));
        if (!t.length) return null;
        const sorted = [...t].sort((a, b) => a - b);
        const n = sorted.length;
        const mean = sorted.reduce((a, b) => a + b, 0) / n;
        const variance = sorted.reduce((a, x) => a + (x - mean) ** 2, 0) / n;
        const mid = Math.floor(n / 2);
        const median = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        const freq = new Map();
        let mode = sorted[0];
        let best = 0;
        for (const x of sorted) {
            const f = (freq.get(x) || 0) + 1;
            freq.set(x, f);
            if (f > best) {
                best = f;
                mode = x;
            }
        }
        const pct = (p) => sorted[Math.min(n - 1, Math.floor(p * n))];
        return {
            count: n,
            mean,
            stdDev: Math.sqrt(variance),
            median,
            mode,
            min: sorted[0],
            max: sorted[n - 1],
            p25: pct(0.25),
            p75: pct(0.75),
        };
    }

    // Solves on or after `days` days before `endDate` (inclusive window).
    function inLastDays(list, days, endDate = MM.latestPuzzleDate()) {
        if (!Number.isFinite(days)) return list.slice();
        const start = MM.addDays(endDate, -(days - 1));
        return list.filter((r) => r.date >= start && r.date <= endDate);
    }

    // Puzzles released in the window. `day` filters by weekday:
    // null = all, a number 0-6 = that weekday, true/false = Saturdays / not.
    function possibleInLastDays(
        days,
        endDate = MM.latestPuzzleDate(),
        day = null,
        firstDate = MM.MINI_START
    ) {
        let start = Number.isFinite(days) ? MM.addDays(endDate, -(days - 1)) : firstDate;
        if (start < firstDate) start = firstDate;
        const total = MM.diffDays(start, endDate) + 1;
        if (total <= 0) return 0;
        if (day === null) return total;
        const countDay = (wd) => {
            const offset = (wd - MM.weekday(start) + 7) % 7;
            return total > offset ? Math.floor((total - 1 - offset) / 7) + 1 : 0;
        };
        if (day === true) return countDay(6);
        if (day === false) return total - countDay(6);
        return countDay(day);
    }

    // Streaks of consecutive solved dates.
    function streaks(solvedDates, today = MM.latestPuzzleDate()) {
        const set = new Set(solvedDates);
        const sorted = [...set].sort();
        let longest = 0;
        let longestEnd = null;
        let run = 0;
        let prev = null;
        for (const d of sorted) {
            run = prev && MM.diffDays(prev, d) === 1 ? run + 1 : 1;
            if (run > longest) {
                longest = run;
                longestEnd = d;
            }
            prev = d;
        }
        // Current streak: today counts if solved; otherwise yesterday keeps it alive.
        let cursor = set.has(today) ? today : MM.addDays(today, -1);
        let current = 0;
        while (set.has(cursor)) {
            current++;
            cursor = MM.addDays(cursor, -1);
        }
        return {
            current,
            longest,
            longestStart: longestEnd ? MM.addDays(longestEnd, -(longest - 1)) : null,
            longestEnd,
            solvedToday: set.has(today),
        };
    }

    // Rolling mean over the previous `window` solves.
    function rollingMean(values, window) {
        const out = [];
        let sum = 0;
        const q = [];
        for (const v of values) {
            q.push(v);
            sum += v;
            if (q.length > window) sum -= q.shift();
            out.push(sum / q.length);
        }
        return out;
    }

    function linearTrend(values) {
        const n = values.length;
        if (n < 2) return values.slice();
        const mx = (n - 1) / 2;
        const my = values.reduce((a, b) => a + b, 0) / n;
        let num = 0;
        let den = 0;
        values.forEach((y, x) => {
            num += (x - mx) * (y - my);
            den += (x - mx) ** 2;
        });
        const slope = den ? num / den : 0;
        return values.map((_, x) => my + slope * (x - mx));
    }

    // Histogram with "nice" integer bin widths.
    function histogram(times, targetBins = 12) {
        if (!times.length) return { labels: [], counts: [] };
        const min = Math.min(...times);
        const max = Math.max(...times);
        const span = Math.max(1, max - min);
        const nice = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];
        const width = nice.find((w) => span / w <= targetBins) || Math.ceil(span / targetBins);
        const start = Math.floor(min / width) * width;
        const bins = Math.floor((max - start) / width) + 1;
        const counts = new Array(bins).fill(0);
        for (const t of times) counts[Math.floor((t - start) / width)]++;
        const labels = counts.map((_, i) => {
            const lo = start + i * width;
            return width === 1
                ? MM.formatSeconds(lo)
                : `${MM.formatSeconds(lo)}–${MM.formatSeconds(lo + width - 1)}`;
        });
        return { labels, counts, width, start };
    }

    function byWeekday(list) {
        const groups = Array.from({ length: 7 }, () => []);
        for (const r of list) if (r.sec != null) groups[MM.weekday(r.date)].push(r.sec);
        return groups.map((g) => summarize(g));
    }

    function byMonth(list) {
        const map = new Map();
        for (const r of list) {
            if (r.sec == null) continue;
            const k = r.date.slice(0, 7);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(r.sec);
        }
        return [...map.entries()]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([month, t]) => ({ month, ...summarize(t) }));
    }

    // Each time a solve beat every earlier solve (by puzzle date).
    function personalBests(list) {
        let best = Infinity;
        const out = [];
        for (const r of list) {
            if (r.sec != null && r.sec < best) {
                best = r.sec;
                out.push(r);
            }
        }
        return out;
    }

    Object.assign(MM, {
        summarize,
        inLastDays,
        possibleInLastDays,
        streaks,
        rollingMean,
        linearTrend,
        histogram,
        byWeekday,
        byMonth,
        personalBests,
    });
})(typeof globalThis !== "undefined" ? globalThis : this);
