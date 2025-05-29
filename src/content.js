// --- content.js ---
// Utility: wait for an element's text (optional, used in scraping mode)
function waitForTimerElement(selector, maxWait = 1500) {
    return new Promise((resolve) => {
        const intervalTime = 100; // check every 1ms
        let timeElapsed = 0;
        const interval = setInterval(() => {
            const element = document.querySelector(selector);
            if (element && element.innerText.trim() !== "0:00") {
                clearInterval(interval);
                resolve(element.innerText.trim()); // Resolve with the timer value
            }
            timeElapsed += intervalTime;
            if (timeElapsed >= maxWait) {
                clearInterval(interval);
                resolve(null); // Resolve with `null` if nothing is found
            }
        }, intervalTime);
    });
}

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

// State 1: Scraping mode (gathers data without auto-navigation)
function runScrape() {
    resetModes();
    console.log("Scrape mode active. Gathering puzzle data.");

    // Extract date parts from URL.
    const urlParts = window.location.pathname.split("/");
    if (urlParts.length < 7) {
        console.error("Unexpected URL structure; cannot extract date.");
        return;
    }
    const year = urlParts[4];
    const month = parseInt(urlParts[5], 10); // Converts "03" to 3
    const day = parseInt(urlParts[6], 10); // Converts "07" to 7
    const currentDate = `${month}/${day}/${year}`;

    waitForTimerElement(
        'button[aria-label="Timer Play Button"] .timer-count'
    ).then((solveTimeText) => {
        console.log("Solve Time:", solveTimeText);
        // Send the puzzle data to the background script for storage,
        // even if solveTimeText is null (for puzzles with a time of "0:00").
        chrome.runtime.sendMessage(
            { date: currentDate, time: solveTimeText },
            (response) => {
                // Puzzle data recorded; no further navigation for sonic scraper
            }
        );
    });
}

// State 2: SonicScraper mode function
function runSonicScraper() {
    if (sonicActive) return; // already running
    sonicActive = true;
    // --- Fetch-based SonicScraper ---
    (async () => {
        console.log("SonicScraper: fetch-based mode starting");
        // 1) fetch full archive with pagination
        const startDate = "2014-08-01";
        const endDate = new Date().toISOString().slice(0, 10);
        const archiveUrl =
            "https://www.nytimes.com/svc/crosswords/v3/puzzles.json";
        const paramsBase = {
            publish_type: "mini",
            sort_order: "asc",
            sort_by: "print_date",
            date_start: startDate,
            date_end: endDate,
        };
        const pageSize = 100;
        let pageNumber = 0;
        const archive = [];
        const seenIds = new Set();
        while (true) {
            const params = new URLSearchParams(paramsBase);
            params.set("page[size]", pageSize);
            params.set("page[number]", pageNumber);
            const resp = await fetch(`${archiveUrl}?${params.toString()}`, {
                credentials: "include",
                headers: { Accept: "application/json" },
            });
            const json = await resp.json();
            const chunk = json.results || [];
            let newCount = 0;
            for (const e of chunk) {
                const pid = e.puzzle_id;
                if (!seenIds.has(pid)) {
                    seenIds.add(pid);
                    archive.push(e);
                    newCount++;
                }
            }
            console.log(
                `SonicScraper: page ${pageNumber}: got ${chunk.length} entries, ${newCount} new`
            );
            // Stop pagination if no new entries (all puzzles fetched)
            if (newCount === 0) break;
            if (!chunk.length || chunk.length < pageSize) break;
            pageNumber++;
        }
        // 2) fetch personal stats and flatten each entry
        const rows = [];
        for (const entry of archive) {
            const entryFlat = flatten(entry);
            const pid = entry.puzzle_id;
            let gameJson = {};
            try {
                const gameRes = await fetch(
                    `https://www.nytimes.com/svc/crosswords/v6/game/${pid}.json`,
                    {
                        credentials: "include",
                        headers: { Accept: "application/json" },
                    }
                );
                if (gameRes.ok) gameJson = await gameRes.json();
                else
                    console.warn(
                        `SonicScraper: failed to fetch stats for ${pid}, status ${gameRes.status}`
                    );
            } catch (e) {
                console.warn("SonicScraper: error fetching stats for", pid, e);
            }
            const gameFlat = flatten(gameJson);
            rows.push({ ...entryFlat, ...gameFlat });
        }
        // 3) process and store parsed puzzles
        if (!rows.length) {
            console.warn("SonicScraper: no data to process");
            return;
        }
        const parsedPuzzles = rows.map(parseRow);
        chrome.storage.local.set({ puzzles: parsedPuzzles }, () => {
            console.log("SonicScraper: saved", parsedPuzzles.length, "entries");
            chrome.storage.local.set({ mode: 0 }, () => {
                console.log("SonicScraper: mode reset to default");
                chrome.runtime.sendMessage({ action: "updateMode", mode: 0 });
                sonicActive = false; // reset guard after completion
            });
        });
    })();
    return;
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
        chrome.storage.local.set({ mode: message.mode }, () => {
            chrome.runtime.sendMessage({
                action: "updateMode",
                mode: message.mode,
            });
        });
    }
    if (message.mode === 1) {
        runScrape();
    } else if (message.mode === 2) {
        runSonicScraper();
    } else {
        initAutoNavigation();
    }
});

// On initial load: choose mode or resume auto-navigation
chrome.storage.local.get({ mode: 0, autoNavActive: false }, (data) => {
    if (data.mode === 1) {
        runScrape();
    } else if (data.mode === 2) {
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
