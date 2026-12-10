// --- popup.js ---
document.addEventListener("DOMContentLoaded", () => {
    const MM = globalThis.MM;
    const $ = (id) => document.getElementById(id);

    const quickBtn = $("quickSync");
    const fullBtn = $("fullSync");
    const statusEl = $("status");
    const pill = $("syncPill");

    const IMG = {
        quickIdle: "assets/images/logo.png",
        quickBusy: "assets/images/thinking_robot.gif",
        fullIdle: "assets/images/sonic.png",
        fullBusy: "assets/images/sonic-rolling.gif",
    };

    let syncStatus = null;
    let currentGame = "mini";

    function setImg(btn, src) {
        const img = btn.querySelector("img");
        if (!img.src.endsWith(src)) img.src = src;
    }

    function renderSync(status, lastSync) {
        syncStatus = status;
        const running = !!(status && status.running && Date.now() - (status.updatedAt || 0) < 60000);
        const quick = running && status.kind !== "full";
        const full = running && status.kind === "full";

        quickBtn.classList.toggle("active", quick);
        fullBtn.classList.toggle("active", full);
        setImg(quickBtn, quick ? IMG.quickBusy : IMG.quickIdle);
        setImg(fullBtn, full ? IMG.fullBusy : IMG.fullIdle);
        quickBtn.title = quick ? "Stop syncing" : "Sync recent solves";
        pill.classList.toggle("active", quick);
        pill.title = quick ? "Stop syncing" : "Sync recent solves";
        $("pillLabel").textContent = quick ? "Stop" : "Sync";
        fullBtn.title = full ? "Stop Super Speed sync" : "Super Speed: sync your entire history";
        $("fullLabel").textContent = full ? "Stop" : "Full sync";

        statusEl.className = "";
        statusEl.textContent = "";
        if (running) {
            const pct = status.total ? Math.round((100 * status.done) / status.total) : 0;
            statusEl.append(
                `${status.phase || "Syncing"}${status.total ? ` · ${status.done}/${status.total}` : "…"}`
            );
            const bar = document.createElement("div");
            bar.className = "progress";
            const fill = document.createElement("div");
            fill.style.width = `${pct}%`;
            bar.appendChild(fill);
            statusEl.appendChild(bar);
        } else if (status && status.error) {
            statusEl.className = "error";
            statusEl.textContent =
                status.code === "auth"
                    ? "Sign in to nytimes.com, then sync again."
                    : `Sync failed: ${status.error}`;
        } else if (status && status.finished && Date.now() - status.updatedAt < 120000) {
            statusEl.textContent = `✓ ${status.message}`;
        }

        $("lastSync").textContent = quick
            ? "syncing…"
            : lastSync && lastSync.at
            ? timeAgo(lastSync.at)
            : "never";
    }

    function timeAgo(ms) {
        const s = Math.round((Date.now() - ms) / 1000);
        if (s < 60) return "just now";
        if (s < 3600) return `${Math.floor(s / 60)}m ago`;
        if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
        return `${Math.floor(s / 86400)}d ago`;
    }

    function renderData(solves, settings, game) {
        const G = MM.GAMES[game];
        const list = MM.toList(solves);
        const today = MM.latestPuzzleDate(new Date(), game);
        document.querySelectorAll("#gameTabs button").forEach((b) =>
            b.classList.toggle("active", b.dataset.game === game)
        );
        $("openUnsolved").title = `Go to your latest unsolved ${G.label}`;
        const solvedList = list.filter((r) => r.sec != null && !(settings.excludeAssisted && r.help));
        const solvedDates = list.filter((r) => MM.isSolved(r)).map((r) => r.date);

        // Today card
        const todayEl = $("today");
        todayEl.textContent = "";
        const info = document.createElement("div");
        const label = document.createElement("div");
        label.className = "label";
        label.textContent = `Today's ${G.label} · ${MM.prettyDate(today)}`;
        const value = document.createElement("div");
        value.className = "value";
        const t = solves[today];
        if (MM.isSolved(t)) {
            value.textContent = `Solved in ${MM.formatSeconds(t.sec)}`;
            if (t.star) {
                const star = document.createElement("span");
                star.className = `star-${t.star}`;
                star.textContent = " ★";
                star.title = t.star === "gold" ? "Gold star" : "Blue star";
                value.appendChild(star);
            }
        } else {
            value.textContent = t && t.pct ? `In progress (${t.pct}%)` : "Not solved yet";
        }
        info.append(label, value);
        todayEl.appendChild(info);
        if (!MM.isSolved(t)) {
            const play = document.createElement("a");
            play.href = MM.puzzleUrl(today, game);
            play.textContent = "Play ›";
            play.addEventListener("click", (e) => {
                e.preventDefault();
                chrome.tabs.create({ url: MM.puzzleUrl(today, game) });
            });
            todayEl.appendChild(play);
        }

        // Tiles
        const { current, longest } = MM.streaks(solvedDates, today);
        $("streak").textContent = current > 0 ? `🔥 ${current}` : "0";
        $("streakLabel").textContent = longest > current ? `Streak · best ${longest}` : "Streak";
        const all = MM.summarize(solvedList.map((r) => r.sec));
        $("best").textContent = all ? MM.formatSeconds(all.min) : "—";
        const last30 = MM.summarize(MM.inLastDays(solvedList, 30, today).map((r) => r.sec));
        $("avg30").textContent = last30 ? MM.formatSeconds(last30.mean) : "—";

        // Recent solves
        const recent = $("recent");
        recent.textContent = "";
        const recentSolves = list.filter((r) => r.sec != null).slice(-25).reverse();
        if (!recentSolves.length) {
            const li = document.createElement("li");
            li.textContent = `No ${G.label} solves yet. Click Sync to pull them from NYT.`;
            recent.appendChild(li);
        }
        for (const r of recentSolves) {
            const li = document.createElement("li");
            if (MM.isBigDay(r.date, game)) li.classList.add("saturday");
            const d = document.createElement("span");
            d.textContent = MM.prettyDate(r.date);
            const time = document.createElement("span");
            time.textContent = MM.formatSeconds(r.sec);
            if (r.star === "gold") {
                const star = document.createElement("span");
                star.className = "star-gold";
                star.textContent = " ★";
                time.appendChild(star);
            }
            li.append(d, time);
            li.title = "Open this puzzle";
            li.addEventListener("click", () => chrome.tabs.create({ url: MM.puzzleUrl(r.date, game) }));
            recent.appendChild(li);
        }

        const total = MM.totalPuzzles(game);
        $("processed").textContent = `${solvedDates.length} / ${total} solved (${(
            (100 * solvedDates.length) /
            total
        ).toFixed(1)}%)`;
    }

    async function refresh() {
        const settings = await MM.loadSettings();
        currentGame = MM.GAMES[settings.popupGame] ? settings.popupGame : "mini";
        const [solves, data] = await Promise.all([
            MM.loadSolves(currentGame),
            MM.storageGet(["syncStatus", "lastSync"]),
        ]);
        renderData(solves, settings, currentGame);
        renderSync(data.syncStatus, data.lastSync && data.lastSync[currentGame]);
    }

    function isRunning(kind) {
        return (
            syncStatus &&
            syncStatus.running &&
            Date.now() - (syncStatus.updatedAt || 0) < 60000 &&
            (kind === "full") === (syncStatus.kind === "full")
        );
    }

    async function toggleSync(kind) {
        try {
            if (isRunning(kind)) {
                await MM.sendToBackground({ type: "cancelSync" });
            } else {
                if (syncStatus && syncStatus.running) await MM.sendToBackground({ type: "cancelSync" });
                await MM.sendToBackground({ type: "startSync", kind });
            }
        } catch (e) {
            statusEl.className = "error";
            statusEl.textContent = e.message;
        }
    }

    quickBtn.addEventListener("click", () => toggleSync("quick"));
    pill.addEventListener("click", () => toggleSync("quick"));
    $("openSettings").addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL(`statistics.html?game=${currentGame}#settings`) });
    });
    fullBtn.addEventListener("click", () => toggleSync("full"));

    $("openStats").addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL(`statistics.html?game=${currentGame}`) });
    });

    document.querySelectorAll("#gameTabs button").forEach((b) =>
        b.addEventListener("click", () => MM.saveSettings({ popupGame: b.dataset.game }))
    );

    $("openUnsolved").addEventListener("click", async () => {
        statusEl.className = "";
        statusEl.textContent = `Finding your latest unsolved ${MM.GAMES[currentGame].label}…`;
        try {
            await MM.sendToBackground({ type: "openUnsolved", game: currentGame });
            window.close();
        } catch (e) {
            statusEl.className = "error";
            statusEl.textContent = e.message;
        }
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (
            changes.solves ||
            changes.midiSolves ||
            changes.dailySolves ||
            changes.settings ||
            changes.syncStatus ||
            changes.lastSync
        )
            refresh();
    });

    refresh();
});
