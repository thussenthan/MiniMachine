// --- popup.js ---
document.addEventListener("DOMContentLoaded", () => {
    const getDataButton = document.getElementById("getData");
    const goToStatisticsButton = document.getElementById("goToStatistics");
    const puzzleList = document.getElementById("puzzleList");
    const SonicScraperButton = document.getElementById("SonicScraper");

    console.log("Popup loaded.");

    // Check current mode and update the button label and icon accordingly
    chrome.storage.local.get({ mode: 0 }, (data) => {
        if (data.mode === undefined) {
            chrome.storage.local.set({ mode: 0 }); // Set to auto-navigation (0) by default
        }
        getDataButton.innerHTML =
            data.mode === 1
                ? `<img src="assets/images/thinking_robot.gif" alt="Stop Getting Data">`
                : `<img src="assets/images/logo.png" alt="Get Data">`;
        getDataButton.title =
            data.mode === 1 ? "Stop Getting Data" : "Get Data";
        // Add or remove collecting class based on mode
        getDataButton.classList.toggle("collecting", data.mode === 1);

        if (data.mode === 2) {
            SonicScraperButton.innerHTML = `<img src="assets/images/sonic-rolling.gif" alt="SonicScraper On">`;
        } else {
            SonicScraperButton.innerHTML = `<img src="assets/images/sonic.png" alt="SonicScraper Off">`;
        }
        // Toggle active class for SonicScraper
        SonicScraperButton.classList.toggle("active", data.mode === 2);
    });

    // Listen for mode changes and update buttons dynamically
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.mode) {
            const newMode = changes.mode.newValue;
            // Update SonicScraper button
            if (newMode === 2) {
                SonicScraperButton.innerHTML = `<img src="assets/images/sonic-rolling.gif" alt="SonicScraper On">`;
            } else {
                SonicScraperButton.innerHTML = `<img src="assets/images/sonic.png" alt="SonicScraper Off">`;
            }
            SonicScraperButton.classList.toggle("active", newMode === 2);
            // Ensure Get Data button off when mode is not 1
            if (newMode !== 1) {
                getDataButton.innerHTML = `<img src="assets/images/logo.png" alt="Get Data">`;
                getDataButton.title = "Get Data";
                getDataButton.classList.remove("collecting");
            }
        }
    });

    // Toggle Get Data (mode 1) <-> off (mode 0)
    getDataButton.addEventListener("click", () => {
        chrome.storage.local.get({ mode: 0 }, (data) => {
            const newMode = data.mode === 1 ? 0 : 1;
            chrome.storage.local.set({ mode: newMode }, () => {
                getDataButton.innerHTML =
                    newMode === 1
                        ? `<img src="assets/images/thinking_robot.gif" alt="Stop Getting Data">`
                        : `<img src="assets/images/logo.png" alt="Get Data">`;
                getDataButton.title =
                    newMode === 1 ? "Stop Getting Data" : "Get Data";
                // Toggle collecting class
                getDataButton.classList.toggle("collecting", newMode === 1);

                // always turn SonicScraper off
                SonicScraperButton.innerHTML = `<img src="assets/images/sonic.png" alt="SonicScraper Off">`;
                SonicScraperButton.classList.remove("active");
                // notify content
                chrome.tabs.query(
                    { active: true, currentWindow: true },
                    (tabs) => {
                        const tab = tabs[0];
                        if (
                            !tab ||
                            !tab.url.startsWith(
                                "https://www.nytimes.com/crosswords/"
                            )
                        ) {
                            console.warn(
                                "Get Data can only be used on NYT crossword pages."
                            );
                            return;
                        }
                        chrome.tabs.sendMessage(
                            tab.id,
                            { action: "updateMode", mode: newMode },
                            (response) => {
                                if (chrome.runtime.lastError) {
                                    console.error(
                                        "Message sending failed:",
                                        chrome.runtime.lastError.message
                                    );
                                }
                            }
                        );
                    }
                );
            });
        });
    });

    // Toggle SonicScraper (mode 2) <-> off (mode 0)
    SonicScraperButton.addEventListener("click", () => {
        console.log("Popup: SonicScraper button clicked");
        chrome.storage.local.get({ mode: 0 }, (data) => {
            const newMode = data.mode === 2 ? 0 : 2;
            // atomically set mode and, if activating, reset SonicScraper state
            chrome.storage.local.set(
                {
                    mode: newMode,
                    ...(newMode === 2 && {
                        sonicPhase: "start",
                        archiveYear: 2014,
                        archiveMonth: 8,
                        sonicPending: [],
                        sonicAll: [],
                    }),
                },
                () => {
                    if (newMode === 2) {
                        SonicScraperButton.innerHTML = `<img src="assets/images/sonic-rolling.gif" alt="SonicScraper On">`;
                    } else {
                        SonicScraperButton.innerHTML = `<img src="assets/images/sonic.png" alt="SonicScraper Off">`;
                    }
                    // Toggle active class for SonicScraper
                    SonicScraperButton.classList.toggle(
                        "active",
                        newMode === 2
                    );
                    // always turn Get Data off
                    getDataButton.innerHTML = `<img src="assets/images/logo.png" alt="Get Data">`;
                    getDataButton.title = "Get Data";
                    // Ensure collecting class removed when not collecting
                    getDataButton.classList.remove("collecting");
                    chrome.tabs.query(
                        { active: true, currentWindow: true },
                        (tabs) => {
                            const tab = tabs[0];
                            if (
                                !tab ||
                                !tab.url.startsWith(
                                    "https://www.nytimes.com/crosswords/"
                                )
                            ) {
                                console.warn(
                                    "SonicScraper can only be used on NYT crossword pages."
                                );
                                return;
                            }
                            chrome.tabs.sendMessage(
                                tab.id,
                                { action: "updateMode", mode: newMode },
                                (response) => {
                                    if (chrome.runtime.lastError) {
                                        console.error(
                                            "Message sending failed:",
                                            chrome.runtime.lastError.message
                                        );
                                    }
                                }
                            );
                        }
                    );
                }
            );
        });
    });

    // Go to Statistics page: Open the stats page in a new tab
    goToStatisticsButton.addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("statistics.html") });
    });

    // Update puzzle list and statistics on load
    function updatePuzzleList() {
        chrome.storage.local.get({ puzzles: [] }, (data) => {
            puzzleList.innerHTML = "";
            const puzzles = data.puzzles;
            if (!puzzles.length) {
                const li = document.createElement("li");
                li.textContent = "No puzzles saved.";
                puzzleList.appendChild(li);
            } else {
                puzzles.sort((a, b) => {
                    const dateA = new Date(a.date);
                    const dateB = new Date(b.date);
                    if (dateB - dateA !== 0) return dateB - dateA;
                    const aSec = window.timeToSeconds(a.time);
                    const bSec = window.timeToSeconds(b.time);
                    if (aSec === null && bSec === null) return 0;
                    if (aSec === null) return 1;
                    if (bSec === null) return -1;
                    return aSec - bSec;
                });
                puzzles.forEach((puzzle) => {
                    puzzleList.appendChild(window.createPuzzleListItem(puzzle));
                });
            }
        });
    }

    function updateStatistics() {
        chrome.storage.local.get({ puzzles: [] }, (result) => {
            const puzzles = result.puzzles;
            const processed = puzzles.length;
            const startDate = new Date("2014-08-21");
            const today = window.getPublishedPuzzleDate();
            const totalDays =
                Math.floor((today - startDate) / (1000 * 60 * 60 * 24)) + 1;
            const percentage = ((processed / totalDays) * 100).toFixed(1);

            const statsEl = document.getElementById("statistics");
            if (statsEl) {
                statsEl.innerText = `Processed: ${processed} / ${totalDays} (${percentage}%)`;
            }
        });
    }

    // Initial update
    updatePuzzleList();
    updateStatistics();

    // Listen for storage changes
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && (changes.puzzles || changes.mode)) {
            updatePuzzleList();
            updateStatistics();
        }
    });

    // Wire up Latest Unsolved button (goToLatestNull)
    const goBtn = document.getElementById("goToLatestNull");
    if (goBtn) {
        goBtn.addEventListener("click", () => {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                const tab = tabs[0];
                const baseUrl = "https://www.nytimes.com/crosswords/game/mini";
                if (!tab || !tab.url || !tab.url.startsWith(baseUrl)) {
                    chrome.tabs.create({ url: baseUrl }, (newTab) => {
                        if (newTab.id)
                            chrome.tabs.sendMessage(newTab.id, {
                                action: "navigateCrossword",
                            });
                    });
                } else {
                    chrome.tabs.sendMessage(tab.id, {
                        action: "navigateCrossword",
                    });
                }
            });
        });
    }
});
