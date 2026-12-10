// --- content.js ---
// Runs on nytimes.com/crosswords pages. Syncs solve data through NYT's own
// API (so it survives page redesigns), detects solves on Mini, Midi and
// Crossword pages, and
// adds a "Next unsolved" button and optional binge-mode auto-advance.
(() => {
    if (window.__miniMachineLoaded) return;
    window.__miniMachineLoaded = true;

    const MM = globalThis.MM;
    const alive = () => !!(chrome.runtime && chrome.runtime.id);

    // -----------------------------------------------------------------------
    // Sync

    let syncAbort = null;

    async function writeStatus(status) {
        if (!alive()) return;
        await MM.storageSet({ syncStatus: { ...status, updatedAt: Date.now() } });
    }

    async function quickRange(game) {
        const latest = MM.latestPuzzleDate(new Date(), game);
        const { lastSync } = await MM.storageGet("lastSync");
        const last = lastSync && lastSync[game];
        let start = MM.addDays(latest, last ? -30 : -60);
        if (last && last.end && last.end < start) {
            start = MM.addDays(last.end, -3); // catch up on a long gap
        }
        return [start, latest];
    }

    // Syncs each enabled game in turn ("quick" = recent, "full" = everything).
    async function runSync(kind, games) {
        if (syncAbort) return;
        syncAbort = new AbortController();
        const settings = await MM.loadSettings();
        games = (games || settings.syncGames || MM.GAME_IDS).filter((g) => MM.GAMES[g]);
        let lastWrite = 0;
        const summary = [];
        try {
            await writeStatus({ running: true, kind, phase: "Starting", done: 0, total: 0 });
            for (const game of games) {
                const [start, end] =
                    kind === "full"
                        ? [MM.GAMES[game].firstDate, MM.latestPuzzleDate(new Date(), game)]
                        : await quickRange(game);
                const res = await MM.syncRange(game, start, end, {
                    signal: syncAbort.signal,
                    onProgress: (p) => {
                        const now = Date.now();
                        if (now - lastWrite < 250 && p.done < p.total) return;
                        lastWrite = now;
                        writeStatus({ running: true, kind, ...p });
                    },
                });
                summary.push(`${MM.GAMES[game].label} ${res.solved}/${res.puzzles}`);
            }
            await writeStatus({
                running: false,
                kind,
                finished: true,
                message: `Synced (solved/puzzles): ${summary.join(" · ")}`,
            });
        } catch (e) {
            const cancelled = e && e.code === "cancelled";
            await writeStatus({
                running: false,
                kind,
                cancelled,
                error: cancelled ? null : e.message,
                code: e.code || null,
            });
        } finally {
            syncAbort = null;
            if (alive()) MM.sendToBackground({ type: "syncFinished" }).catch(() => {});
        }
    }

    async function maybeAutoSync() {
        const settings = await MM.loadSettings();
        if (!settings.autoSync) return;
        const { lastSync, syncStatus } = await MM.storageGet(["lastSync", "syncStatus"]);
        if (syncStatus && syncStatus.running && Date.now() - (syncStatus.updatedAt || 0) < 60000)
            return;
        const stale = (settings.syncGames || MM.GAME_IDS).filter((g) => {
            const last = lastSync && lastSync[g];
            return !last || Date.now() - last.at > 30 * 60 * 1000;
        });
        if (stale.length) runSync("quick", stale);
    }

    // -----------------------------------------------------------------------
    // Navigation to unsolved puzzles

    async function goToUnsolved(game, from) {
        game = MM.GAMES[game] ? game : "mini";
        const label = MM.GAMES[game].label;
        from = from || MM.latestPuzzleDate(new Date(), game);
        toast(`Looking for your next unsolved ${label}…`);
        let target;
        try {
            target = await MM.findUnsolved(game, from);
        } catch (e) {
            // Signed out / offline: fall back to what we have stored.
            target = MM.findUnsolvedLocal(await MM.loadSolves(game), from, game);
            if (e.code === "auth") toast("Not signed in to NYT, so using saved data.", 2500);
        }
        if (!target) {
            toast(`You've solved every ${label} ever. Legend! 🏆`, 6000);
            return { done: true };
        }
        const url = MM.puzzleUrl(target, game);
        if (location.href.split(/[?#]/)[0] === url) {
            toast(`This is your latest unsolved ${label}. Go get it!`, 3000);
        } else {
            location.href = url;
        }
        return { target };
    }

    // -----------------------------------------------------------------------
    // On-page UI (in a shadow root so NYT styles can't touch it)

    let ui = null;
    function getUI() {
        if (ui && document.body.contains(ui.host)) return ui;
        const host = document.createElement("div");
        host.id = "minimachine-root";
        host.style.cssText = "all: initial; position: fixed; z-index: 2147483000; right: 16px; bottom: 16px;";
        const shadow = host.attachShadow({ mode: "open" });
        shadow.innerHTML = `
            <style>
                :host { font-family: "Segoe UI", system-ui, sans-serif; }
                .wrap { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
                .toast {
                    background: #121212; color: #e0e0e0; border: 1px solid #333;
                    border-left: 3px solid #6493e6; border-radius: 8px;
                    padding: 10px 14px; font-size: 14px; max-width: 320px;
                    box-shadow: 0 4px 16px rgba(0,0,0,.35);
                    display: flex; gap: 10px; align-items: center;
                }
                .toast button { margin-left: auto; }
                button {
                    font: inherit; font-size: 14px; cursor: pointer;
                    background: #121212; color: #fff; border: 1px solid #333;
                    border-radius: 999px; padding: 9px 16px;
                    box-shadow: 0 4px 16px rgba(0,0,0,.35);
                    transition: background .2s, border-color .2s;
                }
                button:hover { background: #6493e6; border-color: #6493e6; }
                .next { position: relative; display: flex; align-items: center; gap: 8px; }
                .next img { width: 18px; height: 18px; }
                .close {
                    position: absolute; top: -6px; right: -6px; width: 18px; height: 18px;
                    padding: 0; border-radius: 50%; font-size: 12px; line-height: 16px;
                    display: none; box-shadow: none;
                }
                .next:hover .close { display: block; }
                .hidden { display: none !important; }
            </style>
            <div class="wrap">
                <div class="toasts"></div>
                <button class="next hidden">
                    <img alt="" src="${chrome.runtime.getURL("assets/images/logo.png")}">
                    <span>Next unsolved ›</span>
                    <span class="close" title="Hide">×</span>
                </button>
            </div>`;
        document.body.appendChild(host);
        ui = {
            host,
            toasts: shadow.querySelector(".toasts"),
            next: shadow.querySelector(".next"),
            close: shadow.querySelector(".close"),
        };
        return ui;
    }

    function toast(text, ms = 4000, action) {
        const { toasts } = getUI();
        toasts.textContent = "";
        const el = document.createElement("div");
        el.className = "toast";
        const span = document.createElement("span");
        span.textContent = text;
        el.appendChild(span);
        if (action) {
            const b = document.createElement("button");
            b.textContent = action.label;
            b.addEventListener("click", () => {
                el.remove();
                action.onClick();
            });
            el.appendChild(b);
        }
        toasts.appendChild(el);
        if (ms) setTimeout(() => el.remove(), ms);
        return el;
    }

    // -----------------------------------------------------------------------
    // Mini page: record the solve the moment it happens

    let page = null; // { game, date, observer, solvedAtLoad, handled }

    function visible(el) {
        return !!(el && el.getClientRects().length);
    }

    // NYT has changed its congrats UI several times; look for any of them.
    const CONGRATS_SELECTORS = [
        ".xwd__congrats-modal",
        '[class*="congrats-modal--message"]',
        '[class*="congrats" i]',
        '[data-testid*="congrats" i]',
        '[class*="victory" i]',
        '[class*="success-modal" i]',
    ].join(",");
    const CONGRATS_TEXT = /congratulations|you solved|solved (?:the|today'?s) mini|you did it/i;

    function findCongrats() {
        for (const el of document.querySelectorAll(CONGRATS_SELECTORS)) {
            if (visible(el)) return el;
        }
        for (const el of document.querySelectorAll('[role="dialog"], [class*="modal" i]')) {
            if (visible(el) && CONGRATS_TEXT.test(el.textContent || "")) return el;
        }
        return null;
    }

    function timeFromPage(modal) {
        const text = (modal && modal.textContent) || "";
        const m =
            text.match(/\bin\s+((?:\d+\s*(?:hours?|minutes?|seconds?)[\s,]*(?:and\s+)?)+)/i) ||
            text.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
        const fromModal = m ? MM.parseTime(m[1]) : null;
        if (fromModal) return fromModal;
        const timer = document.querySelector(
            'button[aria-label^="Timer"] .timer-count, .timer-count, [class*="timer" i] [class*="count" i]'
        );
        return timer ? MM.parseTime(timer.textContent) : null;
    }

    async function recordSolve(game, date, modal) {
        // NYT saves the solve a moment after the modal appears; poll briefly.
        for (let attempt = 0; attempt < 5; attempt++) {
            await new Promise((r) => setTimeout(r, attempt ? 2000 : 1200));
            try {
                await MM.syncRange(game, date, date);
                const solves = await MM.loadSolves(game);
                if (MM.isSolved(solves[date])) return solves[date].sec;
            } catch (e) {
                if (e.code === "auth" || e.code === "cancelled") break;
            }
        }
        const sec = timeFromPage(modal);
        if (sec) await MM.mergeSolves(game, { [date]: { sec, src: "page" } });
        return sec;
    }

    async function onSolved(modal) {
        if (!page || page.handled) return;
        page.handled = true;
        const { game, date } = page;
        const sec = await recordSolve(game, date, modal);
        const settings = await MM.loadSettings();
        const msg = sec
            ? `Saved: ${MM.GAMES[game].label} ${MM.prettyDate(date)} in ${MM.formatSeconds(sec)}`
            : "Solved! (Couldn't read the time; it'll sync later.)";
        if (settings.autoAdvance && !page.solvedAtLoad) {
            let cancelled = false;
            toast(`${msg}. Next unsolved in 4s…`, 4500, {
                label: "Stay",
                onClick: () => (cancelled = true),
            });
            setTimeout(() => {
                if (!cancelled && page && page.date === date)
                    goToUnsolved(game, MM.addDays(date, -1));
            }, 4000);
        } else {
            toast(msg, 6000, {
                label: "Next ›",
                onClick: () => goToUnsolved(game, MM.addDays(date, -1)),
            });
        }
    }

    async function initMiniPage() {
        teardownMiniPage();
        const parsed = MM.parsePuzzleUrl(location.href);
        if (!parsed || parsed.date < MM.GAMES[parsed.game].firstDate) return;
        const { game, date } = parsed;
        page = { game, date, observer: null, solvedAtLoad: false, handled: false };
        const current = page;

        const settings = await MM.loadSettings();
        if (settings.showNextButton) {
            const { next, close } = getUI();
            next.classList.remove("hidden");
            next.title = `Jump to the next older ${MM.GAMES[game].label} you haven't solved`;
            next.onclick = () => goToUnsolved(game, MM.addDays(date, -1));
            close.onclick = (e) => {
                e.stopPropagation();
                next.classList.add("hidden");
            };
        }

        // Was it already solved when we arrived? (Don't auto-advance away
        // from a puzzle someone is just reviewing.)
        try {
            await MM.syncRange(game, date, date);
        } catch (e) {
            /* signed out or offline; detection below still works */
        }
        if (page !== current) return;
        const solves = await MM.loadSolves(game);
        current.solvedAtLoad = MM.isSolved(solves[date]);
        if (current.solvedAtLoad && findCongrats()) current.handled = true;

        let pending = false;
        current.observer = new MutationObserver(() => {
            if (pending || current.handled) return;
            pending = true;
            setTimeout(() => {
                pending = false;
                const modal = findCongrats();
                if (modal && page === current) onSolved(modal);
            }, 400);
        });
        current.observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style", "aria-hidden"],
        });
    }

    function teardownMiniPage() {
        if (page && page.observer) page.observer.disconnect();
        page = null;
        if (ui) ui.next.classList.add("hidden");
    }

    // NYT navigates client-side in places; re-init when the URL changes.
    let lastHref = location.href;
    setInterval(() => {
        if (!alive()) return;
        if (location.href !== lastHref) {
            lastHref = location.href;
            initMiniPage();
        }
    }, 1000);

    // -----------------------------------------------------------------------
    // Messages from popup / background

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        switch (msg && msg.action) {
            case "ping":
                sendResponse({ pong: true });
                return false;
            case "sync":
                runSync(msg.kind);
                sendResponse({ started: true });
                return false;
            case "cancelSync":
                if (syncAbort) syncAbort.abort();
                sendResponse({ ok: true });
                return false;
            case "goToUnsolved":
                goToUnsolved(msg.game, msg.from).then(sendResponse, (e) =>
                    sendResponse({ error: e.message })
                );
                return true;
        }
        return false;
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.settings && alive()) {
            const o = changes.settings.oldValue || {};
            const n = changes.settings.newValue || {};
            if (o.showNextButton !== n.showNextButton) initMiniPage();
        }
    });

    if (window.top === window) {
        initMiniPage();
        maybeAutoSync();
    }
})();
