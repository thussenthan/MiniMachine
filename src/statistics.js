// --- statistics.js ---
document.addEventListener("DOMContentLoaded", () => {
    const MM = globalThis.MM;
    const $ = (id) => document.getElementById(id);
    // Chart colors come from theme.css so they follow light/dark mode.
    // readTheme() refreshes them before every render.
    const C = {};
    const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    function readTheme() {
        Object.assign(C, {
            accent: cssVar("--accent-color") || "#6493e6",
            gold: cssVar("--gold") || "#e6b800",
            big: cssVar("--chart-big"), // Saturday / big-day points
            grid: cssVar("--chart-grid"),
            text: cssVar("--chart-text"),
            point: cssVar("--chart-point"),
            line: cssVar("--chart-line"),
            trend: cssVar("--chart-trend"),
            empty: cssVar("--chart-empty"),
            subtle: cssVar("--subtle-bg"),
            heat: ["--heat-1", "--heat-2", "--heat-3", "--heat-4"].map(cssVar),
        });
        if (typeof Chart !== "undefined") {
            Chart.defaults.color = C.text;
            Chart.defaults.borderColor = C.grid;
        }
    }
    // Which game this page shows: statistics.html?game=mini|midi|daily
    const params = new URLSearchParams(location.search);
    const GAME = MM.GAMES[params.get("game")] ? params.get("game") : "mini";
    const G = MM.GAMES[GAME];
    const FIRST = G.firstDate;
    const big = (date) => MM.isBigDay(date, GAME);
    // "Fast" thresholds for the milestones, per game.
    const FAST = { mini: [30, 60], midi: [60, 120], daily: [600, 1200] }[GAME];
    document.title = `${G.label} Statistics - MiniMachine`;
    document.querySelectorAll("#gameTabs a").forEach((a) => {
        a.classList.toggle("active", a.dataset.game === GAME);
        a.href = `?game=${a.dataset.game}${location.hash}`;
    });
    const PERIODS = [
        { key: "7", days: 7, label: "last 7 days" },
        { key: "30", days: 30, label: "last 30 days" },
        { key: "365", days: 365, label: "last year" },
        { key: "All", days: Infinity, label: "all time" },
    ];

    $("year").textContent =
        new Date().getFullYear() > 2025 ? `2025–${new Date().getFullYear()}` : "2025";

    if (typeof Chart !== "undefined") {
        Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
        Chart.defaults.maintainAspectRatio = false;
    }

    // ---------------------------------------------------------------- helpers

    function el(tag, props = {}, ...children) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (k === "class") node.className = v;
            else if (k === "style") node.style.cssText = v;
            else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
            else node.setAttribute(k, v);
        }
        for (const c of children.flat()) {
            if (c == null || c === false) continue;
            node.append(c instanceof Node ? c : String(c));
        }
        return node;
    }

    const fmt = MM.formatSeconds;
    const puzzleLink = (date, text) =>
        el("a", { href: MM.puzzleUrl(date, GAME), target: "_blank", rel: "noopener noreferrer" }, text);

    function starMark(r) {
        if (!r.star) return null;
        return el(
            "span",
            { class: `star-${r.star}`, title: r.star === "gold" ? "Gold star" : "Blue star" },
            " ★"
        );
    }

    function download(filename, text, type) {
        const url = URL.createObjectURL(new Blob([text], { type }));
        const a = el("a", { href: url, download: filename });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // ---------------------------------------------------------------- state

    let state = { solves: {}, all: {}, settings: { ...MM.DEFAULT_SETTINGS } };

    async function load() {
        const [all, settings] = await Promise.all([MM.loadAllSolves(), MM.loadSettings()]);
        state = { solves: all[GAME], all, settings };
        render();
    }

    // ---------------------------------------------------------------- render

    function render() {
        // Apply the theme first so the charts pick up its colors.
        if (globalThis.MMTheme && state.settings) MMTheme.apply(state.settings.theme);
        readTheme();
        const today = MM.latestPuzzleDate(new Date(), GAME);
        const all = MM.toList(state.solves);
        const timed = all.filter(
            (r) => r.sec != null && !(state.settings.excludeAssisted && r.help)
        );
        const solvedDates = all.filter((r) => MM.isSolved(r)).map((r) => r.date);

        renderHeader(timed, solvedDates, today);
        renderBanner(all);
        for (const p of PERIODS) {
            const group = MM.inLastDays(timed, p.days, today);
            renderList(p, group);
            renderStats(p, group, today);
            renderLineChart(`line${p.key}`, group);
            renderHistogram(`hist${p.key}`, group.map((r) => r.sec));
        }
        renderReminder(timed, today);
        renderHeatmap(timed, today);
        renderWeekday(timed);
        renderWeekdayTable(timed, all, today);
        renderMonthly(timed);
        renderBests(timed, all);
        renderTable(all);
        renderSettings();
    }

    function renderHeader(timed, solvedDates, today) {
        const total = MM.totalPuzzles(GAME);
        const st = MM.streaks(solvedDates, today);
        const s = MM.summarize(timed.map((r) => r.sec));
        const sat = MM.summarize(timed.filter((r) => big(r.date)).map((r) => r.sec));
        const chip = (label, value, title) =>
            el("span", { class: "chip", title: title || "" }, `${label} `, el("b", {}, value));

        const latest = solvedDates.length ? solvedDates[solvedDates.length - 1] : null;
        const streakChip = st.current
            ? chip("Streak", `${st.current} day${st.current > 1 ? "s" : ""}`)
            : latest
            ? el("span", { class: "chip" }, "Latest ", el("b", {}, puzzleLink(latest, MM.toUSDate(latest))))
            : chip("Streak", "0");

        $("inlineStats").replaceChildren(
            chip(
                "Solved",
                `${solvedDates.length} (${((100 * solvedDates.length) / total).toFixed(1)}%)`,
                `${solvedDates.length} of ${total} ${G.label} puzzles since ${MM.toUSDate(FIRST)}`
            ),
            streakChip,
            chip(
                "Longest",
                `${st.longest}`,
                st.longestStart ? `${MM.toUSDate(st.longestStart)} – ${MM.toUSDate(st.longestEnd)}` : ""
            ),
            chip("Best", s ? fmt(s.min) : "N/A"),
            chip(`Best ${MM.WEEKDAYS[G.bigDay]}`, sat ? fmt(sat.min) : "N/A"),
            chip("Avg", s ? fmt(s.mean) : "N/A")
        );
    }

    function renderBanner(all) {
        const banner = $("banner");
        if (all.length) {
            banner.style.display = "none";
            return;
        }
        banner.style.display = "block";
        banner.replaceChildren(
            `No ${G.label} data yet. Open the MiniMachine popup and click the robot to sync your recent solves, `,
            "or Sonic to pull your entire history from NYT. You'll need to be signed in on nytimes.com."
        );
    }

    function renderList(p, group) {
        const list = $(`list${p.key}`);
        const sorted = [...group].sort((a, b) => a.sec - b.sec || (a.date < b.date ? 1 : -1));
        if (!sorted.length) {
            list.replaceChildren(el("li", {}, `No solves in the ${p.label}.`));
            return;
        }
        // Thousands of rows are fine, but cap the DOM for huge histories.
        const shown = sorted.slice(0, 1000);
        list.replaceChildren(
            ...[...shown.map((r, i) =>
                el(
                    "li",
                    { class: big(r.date) ? "saturday" : "" },
                    el("span", {}, `${i + 1}. `, puzzleLink(r.date, MM.prettyDate(r.date))),
                    el("span", {}, fmt(r.sec), starMark(r))
                )
            ),
            sorted.length > shown.length
                ? el("li", {}, `…and ${sorted.length - shown.length} more`)
                : null].filter(Boolean)
        );
    }

    function statsBlock(heading, group, possible, isSat) {
        const s = MM.summarize(group.map((r) => r.sec));
        const title = el("h3", { class: isSat ? "saturday" : "" }, heading);
        if (!s) return [title, el("ul", { class: "stats" }, el("li", {}, "No solves yet."))];
        const row = (k, v) => el("li", {}, el("span", {}, k), el("span", {}, v));
        const gold = group.filter((r) => r.star === "gold").length;
        return [
            title,
            el(
                "ul",
                { class: "stats" },
                row("Solved", `${s.count} / ${possible} (${((100 * s.count) / Math.max(1, possible)).toFixed(1)}%)`),
                row("Fastest", fmt(s.min)),
                row("Average", fmt(s.mean)),
                row("Median", fmt(s.median)),
                row("Std. deviation", fmt(s.stdDev)),
                row("Most common", fmt(s.mode)),
                row("Slowest", fmt(s.max)),
                gold ? row("Gold stars", `${gold}`) : null
            ),
        ];
    }

    function renderStats(p, group, today) {
        const possible = (day) => MM.possibleInLastDays(p.days, today, day, FIRST);
        const allBlock = statsBlock("All Puzzles", group, possible(null), false);
        if (GAME === "daily") {
            // Difficulty rises Mon→Sat, so the Crossword gets a per-weekday
            // table (below) instead of a two-way split.
            $(`stats${p.key}`).replaceChildren(...allBlock);
            return;
        }
        const bigOnes = group.filter((r) => big(r.date));
        const rest = group.filter((r) => !big(r.date));
        const bigCount = possible(G.bigDay);
        $(`stats${p.key}`).replaceChildren(
            ...statsBlock("Other days", rest, possible(null) - bigCount, false),
            ...statsBlock(G.bigLabel, bigOnes, bigCount, true),
            ...allBlock
        );
    }

    function renderReminder(timed, today) {
        const box = $("reminder");
        const week = MM.inLastDays(timed, 7, today);
        if (week.length >= 7) {
            box.replaceChildren();
            return;
        }
        const target = MM.findUnsolvedLocal(state.solves, today, GAME);
        box.replaceChildren(
            el(
                "div",
                { class: "reminder" },
                `Alright, you cheeky chappie: time to hop to it! Grab your cuppa, give those New York Times ${
                    GAME === "daily" ? "crosswords" : `${G.label} puzzles`
                } a go, and remember: `,
                el("i", {}, '"If you\'re going through hell, keep going."'),
                el("br"),
                "Now, show those puzzles who's boss!",
                el("br"),
                el("br"),
                "Blimey, get started already ",
                target ? puzzleLink(target, "here") : "here",
                " mate!"
            )
        );
    }

    // ------------------------------------------------------------- charts

    const zoomable = new Map(); // canvas id -> () => config

    function chartFor(id, config) {
        const canvas = $(id);
        if (!canvas || typeof Chart === "undefined") return;
        const prev = Chart.getChart(canvas);
        if (prev) prev.destroy();
        new Chart(canvas, config());
        zoomable.set(id, config);
    }

    function timeAxis(title = "Time") {
        return {
            title: { display: true, text: title },
            ticks: { callback: (v) => fmt(v) },
            grid: { color: C.grid },
            beginAtZero: false,
        };
    }

    function lineConfig(group) {
        const span = group.length ? MM.diffDays(group[0].date, group[group.length - 1].date) : 0;
        const labels = group.map((r) => shortDate(r.date, Math.abs(span) > 120));
        const data = group.map((r) => r.sec);
        const dense = group.length > 120;
        const windowSize = group.length > 365 ? 30 : 7;
        return () => ({
            type: "line",
            data: {
                labels,
                datasets: [
                    {
                        label: "Solve time",
                        data,
                        borderColor: C.line,
                        borderWidth: dense ? 0 : 1.5,
                        pointBackgroundColor: group.map((r) => (big(r.date) ? C.big : C.point)),
                        pointBorderColor: group.map((r) => (big(r.date) ? C.big : C.point)),
                        pointRadius: dense ? 1.5 : 3,
                        pointHoverRadius: 5,
                        showLine: !dense,
                        order: 3,
                    },
                    {
                        label: `${windowSize}-solve average`,
                        data: MM.rollingMean(data, windowSize),
                        borderColor: C.accent,
                        borderWidth: 2,
                        pointRadius: 0,
                        hidden: group.length < windowSize,
                        order: 2,
                    },
                    {
                        label: "Trend",
                        data: MM.linearTrend(data),
                        borderColor: C.trend,
                        borderWidth: 1.5,
                        borderDash: [6, 4],
                        pointRadius: 0,
                        order: 1,
                    },
                ],
            },
            options: {
                animation: dense ? false : undefined,
                interaction: { mode: "nearest", intersect: false, axis: "x" },
                scales: {
                    x: { ticks: { maxTicksLimit: 5, maxRotation: 0, autoSkipPadding: 12 }, grid: { color: C.grid } },
                    y: timeAxis(),
                },
                plugins: {
                    legend: {
                        reverse: true,
                        labels: {
                            boxWidth: 14,
                            boxHeight: 2,
                            font: { size: 11 },
                            filter: (item) => item.datasetIndex > 0,
                        },
                    },
                    tooltip: {
                        callbacks: {
                            title: (items) => (items.length ? MM.prettyDate(group[items[0].dataIndex].date) : ""),
                            label: (ctx) => {
                                const r = group[ctx.dataIndex];
                                if (ctx.datasetIndex === 0)
                                    return `${MM.WEEKDAYS[MM.weekday(r.date)]} · ${fmt(ctx.raw)}${
                                        r.star === "gold" ? " ★" : ""
                                    }`;
                                return `${ctx.dataset.label}: ${fmt(ctx.raw)}`;
                            },
                        },
                    },
                },
                onClick: (evt, els, chart) => {
                    // Shift-click a point to open that puzzle.
                    const hit = els.find((e) => e.datasetIndex === 0);
                    if (hit && evt.native && evt.native.shiftKey)
                        window.open(MM.puzzleUrl(group[hit.index].date, GAME), "_blank");
                },
            },
        });
    }

    function renderLineChart(id, group) {
        if (!group.length) return clearChart(id, "No solves yet");
        chartFor(id, lineConfig(group));
    }

    function renderHistogram(id, times) {
        if (!times.length) return clearChart(id, "");
        const h = MM.histogram(times);
        chartFor(id, () => ({
            type: "bar",
            data: {
                labels: h.labels,
                datasets: [{ label: "Solves", data: h.counts, backgroundColor: C.accent, borderRadius: 3 }],
            },
            options: {
                scales: {
                    x: { title: { display: true, text: "Solve time" }, ticks: { maxRotation: 45 }, grid: { display: false } },
                    y: { title: { display: true, text: "Solves" }, ticks: { precision: 0 }, grid: { color: C.grid } },
                },
                plugins: { legend: { display: false } },
            },
        }));
    }

    function clearChart(id, text) {
        const canvas = $(id);
        const prev = typeof Chart !== "undefined" && Chart.getChart(canvas);
        if (prev) prev.destroy();
        zoomable.delete(id);
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (text) {
            ctx.fillStyle = C.empty;
            ctx.font = "14px Segoe UI, sans-serif";
            ctx.textAlign = "center";
            ctx.fillText(text, canvas.width / 2, canvas.height / 2);
        }
    }

    function renderWeekday(timed) {
        const by = MM.byWeekday(timed);
        // Monday-first ordering reads more naturally.
        const order = [1, 2, 3, 4, 5, 6, 0];
        chartFor("weekdayChart", () => ({
            type: "bar",
            data: {
                labels: order.map((d) => MM.WEEKDAYS[d]),
                datasets: [
                    {
                        label: "Average",
                        data: order.map((d) => (by[d] ? by[d].mean : null)),
                        backgroundColor: C.accent,
                        borderRadius: 3,
                    },
                    {
                        label: "Best",
                        data: order.map((d) => (by[d] ? by[d].min : null)),
                        backgroundColor: C.gold,
                        borderRadius: 3,
                    },
                ],
            },
            options: {
                scales: { y: { ...timeAxis(), beginAtZero: true } },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const s = by[order[ctx.dataIndex]];
                                return `${ctx.dataset.label}: ${fmt(ctx.raw)}${
                                    s && ctx.datasetIndex === 0 ? ` (${s.count} solves)` : ""
                                }`;
                            },
                        },
                    },
                },
            },
        }));
    }

    // Per-weekday table: solved, best, median, average, gold-star rate.
    function renderWeekdayTable(timed, all, today) {
        const order = [1, 2, 3, 4, 5, 6, 0];
        const by = MM.byWeekday(timed);
        const head = el(
            "thead",
            {},
            el("tr", {}, ...["Day", "Solved", "Best", "Median", "Average", "Gold ★"].map((h) => el("th", {}, h)))
        );
        const rows = order.map((d) => {
            const s = by[d];
            const solved = all.filter((r) => MM.weekday(r.date) === d && MM.isSolved(r));
            const possible = MM.possibleInLastDays(Infinity, today, d, FIRST);
            const gold = solved.filter((r) => r.star === "gold").length;
            return el(
                "tr",
                { class: d === G.bigDay ? "saturday" : "" },
                el("td", {}, MM.WEEKDAYS_LONG[d]),
                el("td", {}, `${solved.length} / ${possible}`),
                el("td", {}, s ? fmt(s.min) : "—"),
                el("td", {}, s ? fmt(s.median) : "—"),
                el("td", {}, s ? fmt(s.mean) : "—"),
                el("td", {}, solved.length ? `${Math.round((100 * gold) / solved.length)}%` : "—")
            );
        });
        $("weekdayTable").replaceChildren(head, el("tbody", {}, ...rows));
    }

    function renderMonthly(timed) {
        const months = MM.byMonth(timed);
        if (!months.length) return clearChart("monthChart", "No solves yet");
        chartFor("monthChart", () => ({
            type: "line",
            data: {
                labels: months.map((m) => monthLabel(m.month)),
                datasets: [
                    {
                        label: "Average",
                        data: months.map((m) => m.mean),
                        borderColor: C.accent,
                        backgroundColor: "rgba(100,147,230,0.15)",
                        fill: true,
                        tension: 0.25,
                        pointRadius: months.length > 60 ? 0 : 3,
                    },
                    {
                        label: "Best",
                        data: months.map((m) => m.min),
                        borderColor: C.gold,
                        pointRadius: 0,
                        tension: 0.25,
                    },
                ],
            },
            options: {
                interaction: { mode: "index", intersect: false },
                scales: { x: { ticks: { maxTicksLimit: 8, maxRotation: 0 } }, y: timeAxis() },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (ctx) =>
                                `${ctx.dataset.label}: ${fmt(ctx.raw)}${
                                    ctx.datasetIndex === 0 ? ` (${months[ctx.dataIndex].count} solves)` : ""
                                }`,
                        },
                    },
                },
            },
        }));
    }

    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    // "Dec 11" for short ranges, "Dec '25" for long ones.
    function shortDate(iso, long) {
        const [y, m, d] = iso.split("-");
        return long ? `${MONTHS[m - 1]} '${y.slice(2)}` : `${MONTHS[m - 1]} ${+d}`;
    }
    function monthLabel(ym) {
        const [y, m] = ym.split("-");
        return `${MONTHS[m - 1]} '${y.slice(2)}`;
    }

    function renderHeatmap(timed, today) {
        const box = $("heatmap");
        const byDate = new Map(timed.map((r) => [r.date, r]));
        const s = MM.summarize(timed.map((r) => r.sec));
        // Faster = brighter. Buckets from the user's own quartiles.
        const shades = C.heat;
        const shade = (sec) =>
            !s ? shades[0] : sec <= s.p25 ? shades[3] : sec <= s.median ? shades[2] : sec <= s.p75 ? shades[1] : shades[0];
        // 53 columns ending this week; rows are Sun..Sat.
        let start = MM.addDays(today, -364);
        start = MM.addDays(start, -MM.weekday(start));
        const cells = [];
        for (let d = start; d <= MM.addDays(today, 6 - MM.weekday(today)); d = MM.addDays(d, 1)) {
            if (d > today || d < FIRST) {
                cells.push(el("div", { class: "empty" }));
                continue;
            }
            const r = byDate.get(d) || state.solves[d];
            const solved = r && r.sec != null;
            cells.push(
                el("div", {
                    title: `${MM.prettyDate(d)}: ${solved ? fmt(r.sec) : MM.isSolved(r) ? "solved" : "not solved"}`,
                    style: solved ? `background:${shade(r.sec)}` : "",
                })
            );
        }
        box.replaceChildren(...cells);
        // Month names above the first week column of each month.
        const months = [];
        for (let c = 0, d = start; c < 53; c++, d = MM.addDays(d, 7)) {
            const end = MM.addDays(d, 6);
            const first = end.slice(0, 8) + "01";
            const label = first >= d && first <= end ? MONTHS[+end.slice(5, 7) - 1] : "";
            months.push(el("span", {}, c < 51 ? label : ""));
        }
        $("heatmapMonths").replaceChildren(...months);
        $("heatmapLegend").replaceChildren(
            "Unsolved ",
            el("i", { style: `background:${C.subtle}` }),
            "  Slower ",
            ...shades.map((c) => el("i", { style: `background:${c}` })),
            " Faster"
        );
    }

    function renderBests(timed, all) {
        const pbs = MM.personalBests(timed).reverse();
        $("pbList").replaceChildren(
            ...(pbs.length
                ? pbs.map((r) =>
                      el(
                          "li",
                          { class: big(r.date) ? "saturday" : "" },
                          el("span", {}, puzzleLink(r.date, MM.prettyDate(r.date))),
                          el("span", {}, fmt(r.sec), starMark(r))
                      )
                  )
                : [el("li", {}, "No solves yet.")])
        );
        const count = (f) => timed.filter(f).length;
        const row = (k, v) => el("li", {}, el("span", {}, k), el("span", {}, v));
        const by = MM.byWeekday(timed);
        const fastestDay = by
            .map((s, d) => (s ? { d, mean: s.mean } : null))
            .filter(Boolean)
            .sort((a, b) => a.mean - b.mean)[0];
        $("milestones").replaceChildren(
            row(`Under ${fmt(FAST[0])}`, count((r) => r.sec < FAST[0])),
            row(`Under ${fmt(FAST[1])}`, count((r) => r.sec < FAST[1])),
            row("Gold stars", all.filter((r) => r.star === "gold").length),
            row("Solved with check/reveal", all.filter((r) => r.help && MM.isSolved(r)).length),
            row(
                "Started but unfinished",
                all.filter((r) => !MM.isSolved(r) && r.pct > 0).length
            ),
            row("Your fastest day", fastestDay ? MM.WEEKDAYS_LONG[fastestDay.d] : "—")
        );
    }

    function renderTable(all) {
        const filter = $("tableFilter").value.trim().toLowerCase();
        const rows = [...all].reverse().filter((r) => {
            if (!filter) return true;
            const hay = [
                r.date,
                MM.toUSDate(r.date),
                MM.WEEKDAYS_LONG[MM.weekday(r.date)],
                r.sec != null ? fmt(r.sec) : "unsolved",
                r.star || "",
                r.help ? "assisted" : "",
                r.src,
            ]
                .join(" ")
                .toLowerCase();
            return hay.includes(filter);
        });
        $("tableCount").textContent = `${rows.length} row${rows.length === 1 ? "" : "s"}`;
        const head = el(
            "thead",
            {},
            el("tr", {}, ...["Date", "Day", "Time", "Seconds", "Star", "Check/Reveal", "Source"].map((h) => el("th", {}, h)))
        );
        const shown = rows.slice(0, 2000);
        const body = el(
            "tbody",
            {},
            ...shown.map((r) =>
                el(
                    "tr",
                    { class: big(r.date) ? "saturday" : "" },
                    el("td", {}, puzzleLink(r.date, MM.toUSDate(r.date))),
                    el("td", {}, MM.WEEKDAYS[MM.weekday(r.date)]),
                    el("td", {}, r.sec != null ? fmt(r.sec) : MM.isSolved(r) ? "solved" : r.pct ? `${r.pct}% filled` : "—"),
                    el("td", {}, r.sec ?? ""),
                    el("td", {}, r.star ? el("span", { class: `star-${r.star}` }, `★ ${r.star}`) : ""),
                    el("td", {}, r.help ? "yes" : ""),
                    el("td", {}, r.src)
                )
            ),
            rows.length > shown.length
                ? el("tr", {}, el("td", { colspan: "7" }, `…${rows.length - shown.length} more (use the filter)`))
                : null
        );
        $("rawDataTable").replaceChildren(
            ...(all.length ? [head, body] : [el("tbody", {}, el("tr", {}, el("td", {}, "No raw data available.")))])
        );
    }

    function renderSettings() {
        for (const input of document.querySelectorAll("[data-setting]")) {
            const key = input.dataset.setting;
            if (input.type === "checkbox") input.checked = !!state.settings[key];
            else input.value = state.settings[key] ?? "";
        }
        document.querySelector('[data-setting="reminderTime"]').disabled = !state.settings.reminder;
        document.querySelector('[data-setting="bingeDelay"]').disabled = !state.settings.autoAdvance;
        const pbOnly = document.querySelector('[data-setting="toastsPbOnly"]');
        pbOnly.disabled = !state.settings.showToasts;
        pbOnly.closest("label").classList.toggle("disabled", pbOnly.disabled);
    }

    // ------------------------------------------------------------- zoom view

    function openZoom(id) {
        const config = zoomable.get(id);
        if (!config) return;
        const canvas = el("canvas");
        const panel = el("div", { class: "panel" }, canvas, el("div", { class: "hint" }, "Scroll or drag to zoom · double-click to reset · Esc to close"));
        const overlay = el("div", { class: "overlay" }, panel);
        document.body.appendChild(overlay);
        const cfg = config();
        cfg.options = cfg.options || {};
        cfg.options.plugins = {
            ...cfg.options.plugins,
            legend: { display: true },
            zoom: {
                zoom: {
                    wheel: { enabled: true },
                    drag: { enabled: true, backgroundColor: "rgba(100,147,230,0.2)" },
                    mode: "x",
                },
                pan: { enabled: true, mode: "x", modifierKey: "shift" },
            },
        };
        const chart = new Chart(canvas, cfg);
        canvas.addEventListener("dblclick", () => chart.resetZoom && chart.resetZoom());
        const close = () => {
            chart.destroy();
            overlay.remove();
            document.removeEventListener("keydown", onKey);
        };
        const onKey = (e) => e.key === "Escape" && close();
        document.addEventListener("keydown", onKey);
        overlay.addEventListener("click", (e) => e.target === overlay && close());
    }

    document.querySelectorAll(".chart-box canvas").forEach((c) =>
        c.addEventListener("click", (e) => {
            if (!e.shiftKey) openZoom(c.id);
        })
    );

    // ------------------------------------------------------------- actions

    $("tableFilter").addEventListener("input", () => renderTable(MM.toList(state.solves)));

    document.querySelectorAll("[data-setting]").forEach((input) =>
        input.addEventListener("change", async () => {
            const key = input.dataset.setting;
            const value =
                input.type === "checkbox" ? input.checked : key === "bingeDelay" ? Number(input.value) : input.value;
            await MM.saveSettings({ [key]: value });
        })
    );

    function status(text, isError) {
        const s = $("importStatus");
        s.textContent = text;
        s.className = isError ? "err" : "ok";
        clearTimeout(status.t);
        status.t = setTimeout(() => (s.textContent = ""), 8000);
    }

    $("exportCSV").addEventListener("click", () => {
        if (!MM.GAME_IDS.some((g) => Object.keys(state.all[g] || {}).length))
            return status("Nothing to export yet.", true);
        download(`minimachine-${MM.latestPuzzleDate()}.csv`, MM.toCSV(state.all), "text/csv");
    });

    $("exportJSON").addEventListener("click", () => {
        download(
            `minimachine-backup-${MM.latestPuzzleDate()}.json`,
            MM.toJSON(state.all, state.settings),
            "application/json"
        );
    });

    $("importButton").addEventListener("click", () => $("importFile").click());

    $("importFile").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        e.target.value = "";
        if (!file) return;
        try {
            const text = await file.text();
            const isJSON = /\.json$/i.test(file.name) || /^\s*\{/.test(text);
            // CSVs without a Game column go to the game this page shows.
            const parsed = isJSON ? MM.fromJSON(text) : MM.fromCSV(text, GAME);
            let n = 0;
            let changed = 0;
            for (const g of MM.GAME_IDS) {
                const rows = Object.keys(parsed.updates[g] || {}).length;
                if (!rows) continue;
                n += rows;
                changed += (await MM.mergeSolves(g, parsed.updates[g])).changed;
            }
            if (!n) throw new Error("No puzzle rows found in that file.");
            if (parsed.settings) await MM.saveSettings(parsed.settings);
            status(
                `Imported ${n} rows (${changed} new or updated)${
                    parsed.skipped ? `, skipped ${parsed.skipped} unreadable` : ""
                }.`
            );
        } catch (err) {
            status(`Import failed: ${err.message}`, true);
        }
    });

    $("clearData").addEventListener("click", async () => {
        if (
            !window.confirm(
                "Delete all saved solve data (Mini, Midi and Crossword)?\nThis can't be undone. (Your times on NYT are not affected and can be synced again.)"
            )
        )
            return;
        await MM.sendToBackground({ type: "replaceSolves", games: {} });
        status("All data cleared.");
    });

    $("shareStats").addEventListener("click", async () => {
        const today = MM.latestPuzzleDate(new Date(), GAME);
        const all = MM.toList(state.solves);
        const timed = all.filter((r) => r.sec != null);
        const solvedDates = all.filter((r) => MM.isSolved(r)).map((r) => r.date);
        const st = MM.streaks(solvedDates, today);
        const s = MM.summarize(timed.map((r) => r.sec));
        const m30 = MM.summarize(MM.inLastDays(timed, 30, today).map((r) => r.sec));
        const t = state.solves[today];
        const text = [
            `🧩 My NYT ${G.label} stats (via MiniMachine)`,
            MM.isSolved(t) ? `Today: ${fmt(t.sec)}${t.star === "gold" ? " ⭐" : ""}` : null,
            `🔥 Streak: ${st.current} (longest ${st.longest})`,
            `✅ Solved: ${solvedDates.length} ${G.label} puzzles`,
            s ? `⚡ Best: ${fmt(s.min)} · Avg: ${fmt(s.mean)}` : null,
            m30 ? `📅 Last 30 days avg: ${fmt(m30.mean)}` : null,
        ]
            .filter(Boolean)
            .join("\n");
        try {
            await navigator.clipboard.writeText(text);
            status("Stats copied to clipboard. Paste them anywhere!");
        } catch (e) {
            window.prompt("Copy your stats:", text);
        }
    });

    // ------------------------------------------------------------- live updates

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (changes[MM.STORAGE_KEYS[GAME]] || changes.settings) load();
    });

    // Redraw charts when the system switches light/dark ("Match system").
    matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => state.settings && render());

    if (location.hash === "#settings") {
        setTimeout(() => $("settings").scrollIntoView({ behavior: "smooth" }), 300);
    }

    load();
});
