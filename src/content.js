// --- content.js ---
// Utility: wait for an element's text (optional, used in scraping mode)
// Removed local waitForTimerElement; using global one from utils.js

// Helper: Remove any existing navigation button
function removeNavButton() {
    const existingBtn = document.getElementById("navBtn");
    if (existingBtn) {
        existingBtn.remove();
    }
}

var navObserver; // track the auto-nav observer
var sonicActive = false; // guard to prevent multiple SonicScraper runs

function resetModes() {
    removeNavButton();
    if (navObserver) {
        navObserver.disconnect();
        navObserver = null;
    }
    // any other cleanup (timers, intervals) can go here
}

// State 0: Auto-navigation functionality.
function initAutoNavigation() {
    resetModes();
    // Only show navigation button on NYT Mini crossword pages
    if (
        !window.location.href.startsWith(
            "https://www.nytimes.com/crosswords/game/mini"
        )
    ) {
        return;
    }

    // Extract the date from the URL (YYYY/MM/DD)
    const url = window.location.href;
    const datePattern = /(\d{4})\/(\d{2})\/(\d{2})/;
    const dateMatch = url.match(datePattern);
    let currentDate;
    let isBaseUrl = false;
    if (dateMatch) {
        currentDate = new Date(
            `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
        );
    } else {
        // Treat base URL (no date) as today's puzzle
        currentDate = getPublishedPuzzleDate();
        isBaseUrl = true;
    }

    // Create a navigation button and attach it to the page
    const button = document.createElement("button");
    button.id = "navBtn";
    button.textContent = "Next Puzzle";
    button.style.position = "fixed";
    button.style.top = "10px";
    button.style.right = "10px";
    button.style.padding = "10px 20px";
    button.style.backgroundColor = "#000";
    button.style.color = "#fff";
    button.style.border = "none";
    button.style.borderRadius = "5px";
    button.style.cursor = "pointer";
    button.style.zIndex = "9999";

    const closeBtn = document.createElement("span");
    closeBtn.textContent = "×";
    // style the close icon
    closeBtn.style.position = "absolute";
    closeBtn.style.top = "0";
    closeBtn.style.right = "0";
    closeBtn.style.transform = "translate(50%, -50%)";
    closeBtn.style.width = "16px";
    closeBtn.style.height = "16px";
    closeBtn.style.lineHeight = "16px";
    closeBtn.style.textAlign = "center";
    closeBtn.style.padding = "0";
    closeBtn.style.borderRadius = "50%";
    closeBtn.style.backgroundColor = "rgba(0, 0, 0, 0.6)";
    closeBtn.style.color = "#fff";
    closeBtn.style.fontSize = "12px";
    closeBtn.style.cursor = "pointer";
    closeBtn.style.display = "none";
    closeBtn.style.zIndex = "10000";
    // ensure button container can show overflow
    button.style.position = "fixed";
    button.style.overflow = "visible";
    button.appendChild(closeBtn);
    button.addEventListener("mouseover", () => {
        closeBtn.style.display = "block";
    });
    button.addEventListener("mouseout", () => {
        closeBtn.style.display = "none";
    });
    closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        button.style.display = "none";
    });

    chrome.storage.local.get({ puzzles: [] }, (data) => {
        const puzzles = data.puzzles;
        // Use shared helper to find the latest unsolved puzzle date
        const latest = getLatestUnsolvedFromDate(puzzles, currentDate);
        const [m, d, y] = latest.split("/");
        const mm = String(m).padStart(2, "0");
        const dd = String(d).padStart(2, "0");
        const targetStr = `${y}/${mm}/${dd}`;
        // Navigate to the computed last unsolved puzzle URL
        let prevUrl;
        if (isBaseUrl) {
            prevUrl = `https://www.nytimes.com/crosswords/game/mini/${targetStr}`;
        } else {
            prevUrl = url.replace(datePattern, targetStr);
        }
        // set up click handler to navigate immediately to nearest unsolved
        button.addEventListener("click", () => {
            chrome.storage.local.get({ puzzles: [] }, (data) => {
                const puzzles = data.puzzles;
                const url = window.location.href;
                const datePattern = /(\d{4})\/(\d{2})\/(\d{2})/;
                const match = url.match(datePattern);
                const pageDate = match
                    ? new Date(
                          parseInt(match[1], 10),
                          parseInt(match[2], 10) - 1,
                          parseInt(match[3], 10)
                      )
                    : getPublishedPuzzleDate();
                const currentDateStr = `${
                    pageDate.getMonth() + 1
                }/${pageDate.getDate()}/${pageDate.getFullYear()}`;
                const searchDate = new Date(pageDate);
                searchDate.setDate(searchDate.getDate() - 1);
                let nextDateStr = getLatestUnsolvedFromDate(
                    puzzles,
                    searchDate
                );
                if (nextDateStr === currentDateStr) {
                    handleFallbackNavigation(pageDate, url, datePattern, false);
                    return;
                }
                // Proceed with normal navigation logic
                chrome.storage.local.set({ autoNavActive: true }, () => {
                    startAutoNavigationLoop();
                });
            });
        });
        document.body.appendChild(button);
        console.log("Navigation button added.");
        // Always watch for any timer update to record solve time (treat '0:00' as null)
        waitForTimerElement(
            'button[aria-label="Timer Play Button"] .timer-count'
        ).then((timeStr) => {
            const recordedTime =
                !timeStr || timeStr === "0:00" ? null : timeStr;
            const dateStr = `${
                currentDate.getMonth() + 1
            }/${currentDate.getDate()}/${currentDate.getFullYear()}`;
            chrome.storage.local.get({ puzzles: [] }, (data) => {
                const puzzles = data.puzzles;
                const idx = puzzles.findIndex((p) => p.date === dateStr);
                if (idx > -1) puzzles[idx].time = recordedTime;
                else puzzles.push({ date: dateStr, time: recordedTime });
            });
        });
        // Observe the congrats modal and navigate on completion
        observeSolveAndNavigate(currentDate, isBaseUrl);
    });
}

// Constants and helpers for SonicScraper (from test.py)
const V3_URL =
    "https://www.nytimes.com/svc/crosswords/v3/36569100/puzzles.json";
const V6_GAME = (id) =>
    `https://www.nytimes.com/svc/crosswords/v6/game/${id}.json`;

// State 2: SonicScraper mode function (rewritten with concurrency and correct parser)
async function runSonicScraper() {
    // prevent multiple concurrent scrapers
    if (sonicActive) return;
    sonicActive = true;

    const startDate = "2014-08-21";
    const endDate = new Date().toISOString().slice(0, 10);
    const ranges = generateQuarters(startDate, endDate);
    let metas = [];
    // fetch metadata ranges sequentially
    for (const [start, end] of ranges) {
        try {
            // include publish_type and correct param names to match API
            const params = new URLSearchParams({
                publish_type: "mini",
                date_start: start,
                date_end: end,
            });
            const resp = await fetch(`${V3_URL}?${params.toString()}`);
            const json = await resp.json();
            // API returns list under 'results'
            metas = metas.concat(json.results || []);
        } catch (e) {
            console.error("Error fetching V3 metadata:", e);
        }
    }

    // dedupe and sort metadata by puzzle_id
    const byId = {};
    metas.forEach((m) => {
        const pid = m.puzzle_id || m.id;
        byId[pid] = m;
    });
    const metaList = Object.values(byId).sort((a, b) =>
        a.print_date.localeCompare(b.print_date)
    );

    // fetch games with limited concurrency
    const rows = [];
    const concurrency = 10;
    let idx = 0;
    async function worker() {
        while (idx < metaList.length && sonicActive) {
            const m = metaList[idx++];
            const pid = m.puzzle_id || m.id;
            try {
                // fetch full game data by puzzle_id
                const resp = await fetch(V6_GAME(pid));
                const data = await resp.json();
                const stats = parseGameStats(data);
                // convert print_date (YYYY-MM-DD) to M/D/YYYY
                const [y, mm, dd] = m.print_date.split("-");
                const dateStr = `${parseInt(mm)}/${parseInt(dd)}/${parseInt(
                    y
                )}`;
                // store secondsSpent as time value
                rows.push({ date: dateStr, time: stats.secondsSpent });
            } catch (e) {
                console.error("Error fetching game", m.id, e);
            }
        }
    }
    // launch workers
    await Promise.all(Array(concurrency).fill().map(worker));

    // merge rows into existing puzzles, ensuring unique by date
    chrome.storage.local.get({ puzzles: [] }, (data) => {
        const existing = data.puzzles;
        rows.forEach((r) => {
            const i = existing.findIndex((p) => p.date === r.date);
            if (i >= 0) existing[i].time = r.time;
            else existing.push(r);
        });
        chrome.storage.local.set({ puzzles: existing }, () => {
            sonicActive = false;
        });
    });
}

// Listen for messages from the popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("Content.js onMessage:", message);
    if (message.action === "showNavButton") {
        resetModes();
        initAutoNavigation();
        return;
    }
    if (message.action === "navigateCrossword") {
        console.log(
            "Popup requested crossword navigation: starting crossword navigation loop"
        );
        chrome.storage.local.set({ autoNavActive: true }, () => {
            // Use shared helper in utils.js
            navigateCrossword();
        });
        return;
    }
    if (message.action === "updateMode") {
        if (message.mode === 2) {
            runSonicScraper();
        } else {
            // stop any ongoing SonicScraper
            sonicActive = false;
        }
    }
    if (message.mode === 2) {
        runSonicScraper();
    } else {
        initAutoNavigation();
    }
});

// On initial load: choose mode or resume auto-navigation
chrome.storage.local.get({ mode: 0, autoNavActive: false }, (data) => {
    if (data.mode === 2) {
        runSonicScraper();
    } else {
        if (data.autoNavActive) {
            resetModes();
            startAutoNavigationLoop();
        } else {
            initAutoNavigation();
        }
    }
});
