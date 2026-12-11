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
        // Compare by puzzle, not URL: today's puzzle is also served at the
        // undated /crosswords/game/mini.
        const here = MM.parsePuzzleUrl(location.href);
        if (here && here.game === game && here.date === target) {
            toast(`You're on your next unsolved ${label}. Go get it!`, 3000);
        } else {
            location.href = MM.puzzleUrl(target, game);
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
        const logo = chrome.runtime.getURL("assets/images/logo.png");
        shadow.innerHTML = `
            <style>
                .wrap {
                    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
                    display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
                    color: #e0e0e0; font-size: 14px; line-height: 1.3;
                }
                img.logo { width: 22px; height: 22px; object-fit: contain; object-view-box: inset(0 3px 1px 2px); flex: none; }
                .toast {
                    position: relative; overflow: hidden;
                    background: #1e1e1e; border: 1px solid #333; border-radius: 12px;
                    padding: 10px 12px; max-width: 340px; min-width: 220px;
                    box-shadow: 0 8px 24px rgba(0,0,0,.35);
                    display: flex; gap: 10px; align-items: center;
                    animation: in .22s ease-out;
                }
                .toast.out { animation: out .2s ease-in forwards; }
                .toast .text { min-width: 0; }
                .toast b { display: block; color: #fff; font-weight: 600; }
                .toast b span { color: #6493e6; }
                .toast small { display: block; color: #9a9a9a; font-size: 12px; margin-top: 1px; }
                .toast .pb { color: #e6b800; }
                .toast b .gold { color: #e6b800; }
                .toast .bar {
                    position: absolute; left: 0; bottom: 0; height: 3px; width: 100%;
                    background: #6493e6; transform-origin: left;
                }
                button {
                    font: inherit; font-size: 13px; cursor: pointer; margin: 0;
                    background: #2a2a2a; color: #fff; border: 1px solid #3a3a3a;
                    border-radius: 999px; padding: 6px 12px;
                    transition: background .15s, border-color .15s;
                }
                button:hover { background: #6493e6; border-color: #6493e6; }
                button:focus-visible { outline: 2px solid #6493e6; outline-offset: 2px; }
                .toast button { margin-left: auto; flex: none; }
                .nextwrap { position: relative; display: flex; }
                .next {
                    display: flex; align-items: center; gap: 8px;
                    background: #1e1e1e; border-color: #333; font-size: 14px;
                    padding: 8px 16px 8px 10px; box-shadow: 0 8px 24px rgba(0,0,0,.35);
                }
                /* One line of text so "Next unsolved", the game and the chevron
                   share a baseline; trimmed to cap height so it centers
                   optically against the logo. */
                .next .label {
                    display: block; white-space: nowrap; line-height: 1;
                    text-box: trim-both cap alphabetic;
                }
                .next b { font-weight: 600; }
                .next small { color: #9a9a9a; font-size: 12px; margin-left: 4px; }
                .next .chev { margin-left: 4px; }
                .next:hover { background: #262c38; border-color: #6493e6; }
                .next:hover small { color: #c9d6f2; }
                .hide {
                    position: absolute; top: -7px; right: -7px; width: 20px; height: 20px;
                    padding: 0; font-size: 13px; line-height: 18px; text-align: center;
                    border-radius: 50%; background: #2a2a2a; color: #bbb;
                    opacity: 0; transition: opacity .15s;
                }
                .nextwrap:hover .hide, .hide:focus-visible { opacity: 1; }
                .hidden { display: none !important; }
                /* Light variant, used when NYT's page itself is light. */
                .wrap.light { color: #1f2328; }
                .light .toast, .light .next {
                    background: #ffffff; border-color: #d5d9df;
                    box-shadow: 0 8px 24px rgba(16,24,40,.14);
                }
                .light .toast b { color: #0d1117; }
                .light .toast b span { color: #3c6fd8; }
                .light .toast small, .light .next small { color: #5f6772; }
                .light .toast .pb, .light .toast b .gold { color: #b88700; }
                .light .toast .bar { background: #3c6fd8; }
                .light button { background: #f1f3f6; color: #1f2328; border-color: #d5d9df; }
                .light button:hover { background: #3c6fd8; border-color: #3c6fd8; color: #fff; }
                .light .next:hover { background: #eef3fd; border-color: #3c6fd8; color: #1f2328; }
                .light .next:hover small { color: #3c6fd8; }
                .light .hide { background: #f1f3f6; color: #5f6772; }
                @keyframes in { from { opacity: 0; transform: translateY(8px); } }
                @keyframes out { to { opacity: 0; transform: translateY(8px); } }
                @keyframes drain { to { transform: scaleX(0); } }
                @media (prefers-reduced-motion: reduce) {
                    .toast, .toast.out { animation: none; }
                }
            </style>
            <div class="wrap">
                <div class="toasts" role="status" aria-live="polite"></div>
                <div class="nextwrap hidden">
                    <button class="next">
                        <img class="logo" alt="" src="${logo}">
                        <span class="label"><b>Next unsolved</b><small class="nextGame"></small><span class="chev">›</span></span>
                    </button>
                    <button class="hide" title="Hide for now (turn it off in Settings)" aria-label="Hide Next unsolved button">×</button>
                </div>
            </div>`;
        document.body.appendChild(host);
        ui = {
            host,
            logo,
            wrap: shadow.querySelector(".wrap"),
            toasts: shadow.querySelector(".toasts"),
            nextWrap: shadow.querySelector(".nextwrap"),
            next: shadow.querySelector(".next"),
            nextGame: shadow.querySelector(".nextGame"),
            close: shadow.querySelector(".hide"),
        };
        matchPage();
        return ui;
    }

    // Match NYT's own light/dark mode by sampling the page background.
    function pageIsDark() {
        for (const node of [document.body, document.documentElement]) {
            if (!node) continue;
            const m = getComputedStyle(node).backgroundColor.match(/[\d.]+/g);
            if (!m || (m.length > 3 && +m[3] === 0)) continue; // transparent
            const [r, g, b] = m.map(Number);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
        }
        return false; // browsers default to a white page
    }
    function matchPage() {
        if (ui) ui.wrap.classList.toggle("light", !pageIsDark());
    }

    // toast("text") for a one-liner, or toast({ title, detail, pb, gold,
    // countdown }) for a solve card. `countdown` (ms) drains a bar along the
    // bottom and counts the seconds down in `detail` ("{s}" placeholder).
    let toastsOn = true; // settings.showToasts, kept current below
    function toast(content, ms = 4000, action) {
        const c = typeof content === "string" ? { title: content } : content;
        // The binge-mode countdown always shows: it's the only way to "Stay".
        if (!toastsOn && !c.countdown) return null;
        const { toasts, logo } = getUI();
        matchPage();
        toasts.textContent = "";
        const el = document.createElement("div");
        el.className = "toast";
        const img = document.createElement("img");
        img.className = "logo";
        img.alt = "";
        img.src = logo;
        const text = document.createElement("div");
        text.className = "text";
        const title = document.createElement("b");
        title.textContent = c.title;
        if (c.gold) {
            const star = document.createElement("span");
            star.className = "gold";
            star.textContent = " ★";
            title.appendChild(star);
        }
        text.appendChild(title);
        let detail = null;
        if (c.pb) {
            const pb = document.createElement("small");
            pb.className = "pb";
            pb.textContent = "🏆 New personal best!";
            text.appendChild(pb);
        }
        if (c.detail) {
            detail = document.createElement("small");
            text.appendChild(detail);
        }
        el.append(img, text);
        if (action) {
            const b = document.createElement("button");
            b.textContent = action.label;
            b.addEventListener("click", () => {
                clearInterval(tick);
                el.remove();
                action.onClick();
            });
            el.appendChild(b);
        }
        let tick = null;
        const setDetail = (left) => {
            if (detail) detail.textContent = c.detail.replace("{s}", Math.max(1, Math.ceil(left / 1000)));
        };
        setDetail(c.countdown || 0);
        if (c.countdown) {
            const bar = document.createElement("div");
            bar.className = "bar";
            bar.style.animation = `drain ${c.countdown}ms linear forwards`;
            el.appendChild(bar);
            const end = Date.now() + c.countdown;
            tick = setInterval(() => setDetail(end - Date.now()), 250);
        }
        toasts.appendChild(el);
        if (ms)
            setTimeout(() => {
                clearInterval(tick);
                el.classList.add("out");
                setTimeout(() => el.remove(), 220);
            }, ms);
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
        const G = MM.GAMES[game];
        // Snapshot the previous best before this solve lands.
        const before = MM.toList(await MM.loadSolves(game)).filter((r) => r.sec != null && r.date !== date);
        const prevBest = before.length ? Math.min(...before.map((r) => r.sec)) : null;
        const sec = await recordSolve(game, date, modal);
        const entry = (await MM.loadSolves(game))[date];
        const settings = await MM.loadSettings();
        const card = sec
            ? {
                  title: `${G.label} solved in ${MM.formatSeconds(sec)}`,
                  gold: !!(entry && entry.star === "gold"),
                  pb: prevBest != null && sec < prevBest,
                  detail: MM.prettyDate(date),
              }
            : { title: "Solved!", detail: "Couldn't read the time; it'll sync later." };
        const next = () => goToUnsolved(game, MM.addDays(date, -1));
        if (settings.autoAdvance && !page.solvedAtLoad) {
            const delay = Math.min(30, Math.max(0, Number(settings.bingeDelay ?? 2) || 0)) * 1000;
            if (!delay) {
                toast({ ...card, detail: `${card.detail} · Opening the next unsolved…` }, 0);
                next();
                return;
            }
            let cancelled = false;
            toast({ ...card, detail: `${card.detail} · Next unsolved in {s}s`, countdown: delay }, delay + 500, {
                label: "Stay",
                onClick: () => (cancelled = true),
            });
            setTimeout(() => {
                if (!cancelled && page && page.date === date) next();
            }, delay);
        } else if (!settings.toastsPbOnly || card.pb) {
            toast(card, 7000, { label: "Next ›", onClick: next });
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
            const { next, nextWrap, nextGame, close } = getUI();
            nextWrap.classList.remove("hidden");
            nextGame.textContent = MM.GAMES[game].label;
            next.title = `Jump to the next older ${MM.GAMES[game].label} you haven't solved`;
            // Start from this puzzle: if it's still unsolved, it *is* the next one.
            next.onclick = () => goToUnsolved(game, date);
            close.onclick = () => nextWrap.classList.add("hidden");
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
        if (ui) ui.nextWrap.classList.add("hidden");
    }

    // NYT navigates client-side in places; re-init when the URL changes.
    let lastHref = location.href;
    setInterval(() => {
        if (!alive()) return;
        matchPage();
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
            if (o.showToasts !== n.showToasts) {
                toastsOn = n.showToasts !== false;
                if (!toastsOn && ui) ui.toasts.textContent = "";
            }
        }
    });

    if (window.top === window) {
        MM.loadSettings().then((st) => (toastsOn = st.showToasts !== false));
        initMiniPage();
        maybeAutoSync();
    }
})();
