// --- popup.js ---
document.addEventListener("DOMContentLoaded", () => {
    const getDataButton = document.getElementById("getData");
    const goToStatisticsButton = document.getElementById("goToStatistics");
    const puzzleList = document.getElementById("puzzleList");
    const SonicScraperButton = document.getElementById("SonicScraper");

    // Helper: update UI for Get Data and SonicScraper buttons based on mode
    function refreshModeUI(mode) {
        // Get Data button: mode 1 is active
        getDataButton.innerHTML =
            mode === 1
                ? `<img src="assets/images/thinking_robot.gif" alt="Stop Getting Data">`
                : `<img src="assets/images/logo.png" alt="Get Data">`;
        getDataButton.title = mode === 1 ? "Stop Getting Data" : "Get Data";
        getDataButton.classList.toggle("collecting", mode === 1);
        // SonicScraper button: mode 2 is active
        SonicScraperButton.innerHTML =
            mode === 2
                ? `<img src="assets/images/sonic-rolling.gif" alt="SonicScraper On">`
                : `<img src="assets/images/sonic.png" alt="SonicScraper Off">`;
        SonicScraperButton.classList.toggle("active", mode === 2);
    }

    // Initialize mode UI
    chrome.storage.local.get({ mode: 0 }, (data) => {
        const mode = data.mode;
        if (mode === undefined) {
            chrome.storage.local.set({ mode: 0 });
        }
        refreshModeUI(mode ?? 0);
    });

    // Listen for mode changes and update buttons dynamically
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.mode) {
            refreshModeUI(changes.mode.newValue);
        }
    });

    // Toggle Get Data (mode 1) <-> off (mode 0)
    getDataButton.addEventListener("click", () => {
        chrome.storage.local.get({ mode: 0 }, (data) => {
            const newMode = data.mode === 1 ? 0 : 1;
            chrome.storage.local.set({ mode: newMode }, () => {
                // Update UI
                refreshModeUI(newMode);

                // notify content script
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
        chrome.storage.local.get({ mode: 0 }, (data) => {
            const newMode = data.mode === 2 ? 0 : 2;
            // atomically set mode and reset SonicScraper state if activating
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
                    // Update UI
                    refreshModeUI(newMode);

                    // notify content script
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

    // Removed local helper definitions for timeToSeconds and createPuzzleListItem (now in utils.js)

    // Function to update the displayed list of puzzles in storage
    function updatePuzzleList() {
        chrome.storage.local.get({ puzzles: [] }, (data) => {
            puzzleList.innerHTML = "";
            const puzzles = data.puzzles;
            if (!puzzles.length) {
                const li = document.createElement("li");
                li.textContent = "No puzzles saved.";
                puzzleList.appendChild(li);
            } else {
                // Sort puzzles sequentially:
                // First by date (newest first) then by solving time (in seconds).
                puzzles.sort((a, b) => {
                    const dateA = new Date(a.date);
                    const dateB = new Date(b.date);
                    if (dateB - dateA !== 0) {
                        return dateB - dateA;
                    }
                    const aTime = timeToSeconds(a.time);
                    const bTime = timeToSeconds(b.time);
                    if (aTime === null && bTime === null) return 0;
                    if (aTime === null) return 1;
                    if (bTime === null) return -1;
                    return aTime - bTime;
                });
                puzzles.forEach((puzzle) => {
                    puzzleList.appendChild(createPuzzleListItem(puzzle));
                });
            }
        });
    }

    // Function to update the statistics section
    function updateStatistics() {
        chrome.storage.local.get({ puzzles: [] }, (result) => {
            const puzzles = result.puzzles;
            const processed = puzzles.length;
            const startDate = new Date("2014-08-21");
            const today = getPublishedPuzzleDate();
            const totalDays =
                Math.floor((today - startDate) / (1000 * 60 * 60 * 24)) + 1;
            const percentage = ((processed / totalDays) * 100).toFixed(1);

            const popupStats = document.getElementById("statistics");
            if (popupStats) {
                popupStats.innerText = `Processed: ${processed} / ${totalDays} (${percentage}%)`;
            }
        });
    }

    updatePuzzleList();
    updateStatistics();

    // Listen for changes in chrome storage and update the puzzle list and statistics in realtime.
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "local" && changes.puzzles) {
            updatePuzzleList();
            updateStatistics();
        }
    });

    // Wire up the button to go to most recent unsolved puzzle
    const goBtn = document.getElementById("goToLatestNull");
    if (goBtn) {
        goBtn.addEventListener("click", () => {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                const tab = tabs[0];
                const baseUrl = "https://www.nytimes.com/crosswords/game/mini";
                // If not on a Mini Crossword URL, open base Mini page and then navigate
                if (!tab || !tab.url || !tab.url.startsWith(baseUrl)) {
                    chrome.tabs.create({ url: baseUrl }, (newTab) => {
                        if (newTab.id) {
                            chrome.tabs.sendMessage(newTab.id, {
                                action: "navigateCrossword",
                            });
                        }
                    });
                } else {
                    // Already on Mini page: send navigation message
                    chrome.tabs.sendMessage(tab.id, {
                        action: "navigateCrossword",
                    });
                }
            });
        });
    }
});
