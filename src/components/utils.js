// Shared helper for finding the latest unsolved puzzle date
// puzzles: Array of { date: "M/D/YYYY", time: string }
// startDate: JS Date object (defaults to Aug 21, 2014)

// Add helper to compute actual puzzle publish date based on EST availability
function getPublishedPuzzleDate() {
    // Get current time in Eastern Time
    const nowET = new Date(
        new Date().toLocaleString("en-US", { timeZone: "America/New_York" })
    );
    const day = nowET.getDay(); // 0=Sunday, ...,6=Saturday
    const hour = nowET.getHours();
    const pubDate = new Date(nowET);
    if (day === 6) {
        // Saturday: Sunday puzzle available from Saturday 18:00 ET
        if (hour >= 18) pubDate.setDate(pubDate.getDate() + 1);
    } else {
        // Other days: next puzzle available at 22:00 ET
        if (hour >= 22) pubDate.setDate(pubDate.getDate() + 1);
    }
    // Zero out time component so comparators only care about calendar date
    pubDate.setHours(0, 0, 0, 0);
    return pubDate;
}

function getLatestUnsolvedFromDate(
    puzzles,
    date = getPublishedPuzzleDate(),
    firstDate = new Date("2014-08-21")
) {
    let d = new Date(date);
    d.setHours(0, 0, 0, 0);
    while (d >= firstDate) {
        const dateStr = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
        const entry = puzzles.find((p) => p.date === dateStr);
        if (
            !entry ||
            !entry.time ||
            entry.time.trim() === "" ||
            entry.time.trim().toLowerCase() === "null"
        ) {
            return dateStr;
        }
        d.setDate(d.getDate() - 1);
    }
    // fallback to provided date
    return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

// Helper: returns a safe URL, redirecting to main crosswords page if before threshold date 8/21/14
function safeUrl(url) {
    // Only redirect to main crosswords page if URL date is before Mini launch (Aug 21, 2014)
    const threshold = new Date("2014-08-21");
    const datePattern = /(\d{4})\/(\d{2})\/(\d{2})/;
    const match = url.match(datePattern);
    if (match) {
        const [, year, month, day] = match;
        const dateObj = new Date(`${year}-${month}-${day}`);
        if (dateObj < threshold) {
            return "https://www.nytimes.com/crosswords";
        }
    }
    return url;
}

// Helper: navigates window to a safe URL
function safeNavigate(url) {
    window.location.href = safeUrl(url);
}

// Helper: handle fallback navigation when nextDateStr equals currentDateStr
function handleFallbackNavigation(pageDate, url, datePattern, isBaseUrl) {
    const backDate = new Date(pageDate);
    backDate.setDate(backDate.getDate() - 1);
    const m1 = String(backDate.getMonth() + 1).padStart(2, "0");
    const d1 = String(backDate.getDate()).padStart(2, "0");
    const y1 = backDate.getFullYear();
    const target = `${y1}/${m1}/${d1}`;
    const nextUrl = isBaseUrl
        ? `https://www.nytimes.com/crosswords/game/mini/${target}`
        : url.replace(datePattern, target);
    window.location.href = nextUrl;
}

// Shared helper: navigate to nearest unsolved puzzle, recording solved puzzles and stopping at first unsolved
function navigateToNearestUnsolved(startDate, puzzles, isBaseUrl = false) {
    const url = window.location.href;
    const datePattern = /(\d{4})\/(\d{2})\/(\d{2})/;
    // Derive the actual page date from URL instead of using startDate directly
    const match = url.match(datePattern);
    // If triggered as base URL (crossword button), always use startDate; otherwise use URL date if present
    const pageDate =
        !isBaseUrl && match
            ? new Date(
                  parseInt(match[1], 10),
                  parseInt(match[2], 10) - 1,
                  parseInt(match[3], 10)
              )
            : new Date(startDate);
    const currentDateStr = `${
        pageDate.getMonth() + 1
    }/${pageDate.getDate()}/${pageDate.getFullYear()}`;
    // Wait for timer element (or timeout) to capture solve time on this page
    waitForTimerElement(
        'button[aria-label="Timer Play Button"] .timer-count',
        2000
    ).then((timeStr) => {
        // Record time if solved
        if (timeStr && timeStr !== "0:00") {
            const idx = puzzles.findIndex((p) => p.date === currentDateStr);
            if (idx > -1) puzzles[idx].time = timeStr;
            else puzzles.push({ date: currentDateStr, time: timeStr });
            chrome.storage.local.set({ puzzles });
        }
        // Determine next unsolved puzzle date (backward) starting from the day before
        const searchDate = new Date(pageDate);
        searchDate.setDate(searchDate.getDate() - 1);
        let nextDateStr = getLatestUnsolvedFromDate(puzzles, searchDate);
        // Handle fallback navigation if nextDateStr equals currentDateStr
        if (!isBaseUrl && nextDateStr === currentDateStr) {
            handleFallbackNavigation(pageDate, url, datePattern, isBaseUrl);
            return;
        }
        // If this page is unsolved (0:00 or no entry), stop loop
        if (!timeStr || timeStr === "0:00") {
            chrome.storage.local.set({ autoNavActive: false }, () => {
                if (typeof initAutoNavigation === "function")
                    initAutoNavigation();
            });
            return;
        }
        // Else navigate to nextDateStr
        const [m, d, y] = nextDateStr.split("/");
        const mm = m.padStart(2, "0");
        const dd = d.padStart(2, "0");
        const target = `${y}/${mm}/${dd}`;
        const nextUrl = isBaseUrl
            ? `https://www.nytimes.com/crosswords/game/mini/${target}`
            : url.replace(datePattern, target);
        window.location.href = nextUrl;
    });
}

// Helper: Observe the congrats modal, record solve time, and auto-navigate to the next unsolved puzzle
function observeSolveAndNavigate(currentDate, isBaseUrl = false) {
    // Observe the solve modal; track in navObserver for cleanup
    navObserver = new MutationObserver(() => {
        const solveTimeElements = document.querySelectorAll(
            "div.mini__congrats-modal--message span.xwd__bold"
        );
        if (solveTimeElements.length > 1) {
            let solveTimeText = solveTimeElements[1].innerText.trim();
            console.log(
                "observeSolveAndNavigate: congrats modal found, time=",
                solveTimeText
            );
            if (solveTimeText.toLowerCase().includes("second")) {
                const seconds = parseInt(solveTimeText);
                if (!isNaN(seconds)) {
                    const minutes = Math.floor(seconds / 60);
                    const remSeconds = seconds % 60;
                    solveTimeText = `${minutes}:${String(remSeconds).padStart(
                        2,
                        "0"
                    )}`;
                }
            }
            const puzzleDateStr = `${
                currentDate.getMonth() + 1
            }/${currentDate.getDate()}/${currentDate.getFullYear()}`;
            chrome.storage.local.get({ puzzles: [] }, (data) => {
                const puzzles = data.puzzles;
                const idx = puzzles.findIndex((p) => p.date === puzzleDateStr);
                if (idx > -1) puzzles[idx].time = solveTimeText;
                else puzzles.push({ date: puzzleDateStr, time: solveTimeText });
                chrome.storage.local.set({ puzzles }, () => {
                    // After recording solve time, start the auto-navigation loop
                    chrome.storage.local.set({ autoNavActive: true }, () => {
                        // slight delay to ensure modal has closed
                        setTimeout(() => {
                            startAutoNavigationLoop();
                        }, 500);
                    });
                });
            });
            navObserver.disconnect();
        }
    });
    // Start observing the page for the congrats modal
    navObserver.observe(document.body, { childList: true, subtree: true });
}

// Helper: Start the auto-navigation loop by navigating to the next unsolved puzzle
function startAutoNavigationLoop() {
    // Ensure auto-navigation flag is set
    chrome.storage.local.set({ autoNavActive: true }, () => {
        // Determine current puzzle date from URL
        const url = window.location.href;
        const datePattern = /(\d{4})\/(\d{2})\/(\d{2})/;
        const match = url.match(datePattern);
        const currentDate = match
            ? new Date(
                  parseInt(match[1], 10),
                  parseInt(match[2], 10) - 1,
                  parseInt(match[3], 10)
              )
            : getPublishedPuzzleDate();
        const isBaseUrl = !match;
        const currentDateStr = `${
            currentDate.getMonth() + 1
        }/${currentDate.getDate()}/${currentDate.getFullYear()}`;
        // Fetch stored puzzles and navigate backwards until an unsolved puzzle is found
        chrome.storage.local.get({ puzzles: [] }, (data) => {
            navigateToNearestUnsolved(currentDate, data.puzzles, isBaseUrl);
        });
    });
}

// Helper: Navigate backwards from today's date for crossword button
function navigateCrossword() {
    // Start full auto-navigation loop from today's puzzle
    startAutoNavigationLoop();
}

// Helper: Convert "m:ss" to seconds.
function timeToSeconds(timeString) {
    if (!timeString) return null;
    const parts = timeString.split(":");
    if (parts.length !== 2) return null;
    const minutes = parseInt(parts[0].trim(), 10);
    const seconds = parseInt(parts[1].trim(), 10);
    return minutes * 60 + seconds;
}

// Helper: Create a list item for a puzzle, bolding it if the date is a Saturday.
function createPuzzleListItem(puzzle) {
    const li = document.createElement("li");
    const puzzleDate = new Date(puzzle.date);
    if (puzzleDate.getDay() === 6) {
        li.classList.add("saturday");
        li.innerHTML = `<strong>Date: ${puzzle.date}, Time: ${puzzle.time}</strong>`;
    } else {
        li.textContent = `Date: ${puzzle.date}, Time: ${puzzle.time}`;
    }
    return li;
}

// Helper: Filters puzzles by weekday (Saturday vs non-Saturday).
function filterPuzzleData(puzzles, saturdaysOnly) {
    return puzzles.filter((p) => {
        const dateObj = new Date(p.date);
        return saturdaysOnly ? dateObj.getDay() === 6 : dateObj.getDay() !== 6;
    });
}

// Helper: Filters puzzles to only those within the last 'days' days.
function filterPuzzlesByDays(puzzles, days) {
    const today = getPublishedPuzzleDate();
    const startDate = new Date(today);
    startDate.setDate(today.getDate() - days);
    return puzzles.filter((p) => new Date(p.date) >= startDate);
}

// Helper: Create a zoomable chart overlay using Chart.js zoom plugin.
function zoomChart(chartType, data, options) {
    const overlay = document.createElement("div");
    overlay.style.position = "fixed";
    overlay.style.top = "0";
    overlay.style.left = "0";
    overlay.style.width = "100vw";
    overlay.style.height = "100vh";
    overlay.style.backgroundColor = "rgba(0, 0, 0, 0.8)";
    overlay.style.display = "flex";
    overlay.style.alignItems = "center";
    overlay.style.justifyContent = "center";
    overlay.style.zIndex = "10000";

    const container = document.createElement("div");
    container.style.width = "75vw";
    container.style.height = "75vh";
    container.style.backgroundColor = "#000";
    container.style.padding = "10px";
    container.style.boxSizing = "border-box";

    const fullCanvas = document.createElement("canvas");
    fullCanvas.width = container.clientWidth;
    fullCanvas.height = container.clientHeight;

    container.appendChild(fullCanvas);
    overlay.appendChild(container);
    document.body.appendChild(overlay);

    const zoomOptions = {
        plugins: {
            zoom: {
                zoom: {
                    wheel: { enabled: true },
                    pinch: { enabled: true },
                    mode: "x",
                },
                pan: { enabled: true, mode: "x" },
            },
        },
    };
    options.plugins = Object.assign({}, options.plugins, zoomOptions.plugins);

    new Chart(fullCanvas, {
        type: chartType,
        data,
        options: Object.assign({}, options, {
            scales: {
                x: {
                    title: { display: false, text: "", color: "#fff" },
                    grid: { color: "rgba(255,255,255,0.2)" },
                    ticks: { color: "#fff" },
                },
                y: {
                    title: {
                        display: true,
                        text: options.scales?.y?.title?.text || "Time (sec)",
                        color: "#fff",
                    },
                    grid: { color: "rgba(255,255,255,0.2)" },
                    ticks: { color: "#fff" },
                },
            },
        }),
    });

    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) document.body.removeChild(overlay);
    });
}

// Helper: wait for an element's text (optional, used in scraping mode)
function waitForTimerElement(selector, maxWait = 1500) {
    return new Promise((resolve) => {
        const intervalTime = 100; // check every 100ms
        let timeElapsed = 0;
        const interval = setInterval(() => {
            const element = document.querySelector(selector);
            if (element && element.innerText.trim() !== "0:00") {
                clearInterval(interval);
                const text = element.innerText.trim();
                resolve(text.toLowerCase() === "null" ? null : text);
                return;
            }
            timeElapsed += intervalTime;
            if (timeElapsed >= maxWait) {
                clearInterval(interval);
                resolve(null);
            }
        }, intervalTime);
    });
}

// Helper: generate list of [start,end] date strings in 100-day increments
function generateQuarters(start, end) {
    const ranges = [];
    let current = new Date(start);
    const endDate = new Date(end);
    while (current <= endDate) {
        const rangeStart = current.toISOString().slice(0, 10);
        let next = new Date(current);
        next.setDate(next.getDate() + 99);
        if (next > endDate) next = endDate;
        const rangeEnd = next.toISOString().slice(0, 10);
        ranges.push([rangeStart, rangeEnd]);
        current = new Date(next);
        current.setDate(current.getDate() + 1);
    }
    return ranges;
}

// Helper: parse game stats from NYT crossword API response
function parseGameStats(data) {
    const cells = data.board?.cells || [];
    const calcs = data.calcs || {};
    const firsts = data.firsts || {};
    const solved = calcs.solved || false;
    const secondsSpent = calcs.secondsSpentSolving || 0;
    const openTs = firsts.opened || 0;
    const solveTs = firsts.solved || 0;
    const timeToFirstReveal = solveTs - openTs;
    const totalGuesses = cells.filter((c) => !c.blank).length;
    const correctGuesses = cells.filter((c) => c.confirmed).length;
    const wrongGuesses = totalGuesses - correctGuesses;
    const firstCheckTs = firsts.checked;
    const timeToFirstCheck =
        firstCheckTs == null ? null : firstCheckTs - openTs;
    const reveals = cells.filter((c) => c.revealed).length;
    const checks = cells.filter((c) => c.checked).length;
    return {
        solved,
        secondsSpent,
        timeToFirstCheck,
        timeToFirstReveal,
        totalGuesses,
        correctGuesses,
        wrongGuesses,
        reveals,
        checks,
        lastSolve: solveTs,
    };
}

// Helper: Counts number of days of week in past 'days' days (including today). If isSaturday is true, counts Saturdays; otherwise non-Saturdays.
function countDaysOfWeekInRange(days, isSaturday) {
    const today = getPublishedPuzzleDate();
    const startDate = new Date(today);
    startDate.setDate(today.getDate() - days + 1);
    let count = 0;
    for (let d = new Date(startDate); d <= today; d.setDate(d.getDate() + 1)) {
        if ((d.getDay() === 6) === isSaturday) {
            count++;
        }
    }
    return count;
}

// Expose helpers globally
window.getPublishedPuzzleDate = getPublishedPuzzleDate;
window.getLatestUnsolvedFromDate = getLatestUnsolvedFromDate;
window.safeUrl = safeUrl;
window.safeNavigate = safeNavigate;
window.handleFallbackNavigation = handleFallbackNavigation;
window.navigateToNearestUnsolved = navigateToNearestUnsolved;
window.observeSolveAndNavigate = observeSolveAndNavigate;
window.startAutoNavigationLoop = startAutoNavigationLoop;
window.navigateCrossword = navigateCrossword;
window.timeToSeconds = timeToSeconds;
window.createPuzzleListItem = createPuzzleListItem;
window.filterPuzzleData = filterPuzzleData;
window.filterPuzzlesByDays = filterPuzzlesByDays;
window.zoomChart = zoomChart;
window.waitForTimerElement = waitForTimerElement;
window.generateQuarters = generateQuarters;
window.parseGameStats = parseGameStats;
window.countDaysOfWeekInRange = countDaysOfWeekInRange;
