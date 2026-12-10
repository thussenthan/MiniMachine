// --- background.js ---
// Service worker: the single writer for solve data, sync coordinator,
// toolbar badge, and daily reminder.
importScripts("lib/dates.js", "lib/store.js", "lib/stats.js");

const MM = globalThis.MM;
const NYT_TAB_URL = "https://www.nytimes.com/crosswords";
const CONTENT_FILES = [
    "src/lib/dates.js",
    "src/lib/store.js",
    "src/lib/nyt.js",
    "src/lib/sync.js",
    "src/content.js",
];

// ---------------------------------------------------------------------------
// Serialized writes (content scripts, popup and stats page all write here)

let writeQueue = Promise.resolve();
function serialized(fn) {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.catch(() => {});
    return run;
}

function mergeSolves(game, updates, syncedRange) {
    game = MM.STORAGE_KEYS[game] ? game : "mini";
    const key = MM.STORAGE_KEYS[game];
    return serialized(async () => {
        const solves = await MM.loadSolves(game);
        const res = MM.mergeAll(solves, updates || {});
        const patch = { [key]: res.solves };
        // Single-puzzle refreshes (opening a puzzle page) don't count as a sync.
        if (syncedRange && syncedRange[0] !== syncedRange[1]) {
            const { lastSync } = await MM.storageGet("lastSync");
            const all = lastSync && typeof lastSync === "object" ? lastSync : {};
            const prev = all[game] || {};
            patch.lastSync = {
                ...all,
                [game]: {
                    at: Date.now(),
                    start: prev.start && prev.start < syncedRange[0] ? prev.start : syncedRange[0],
                    end: prev.end && prev.end > syncedRange[1] ? prev.end : syncedRange[1],
                    full: prev.full || syncedRange[0] <= MM.game(game).firstDate,
                },
            };
        }
        await MM.storageSet(patch);
        return { changed: res.changed };
    });
}

// Replace stored data; byGame holds the games to overwrite ({} clears them).
function replaceSolves(byGame) {
    return serialized(async () => {
        const patch = { schema: MM.SCHEMA, lastSync: null };
        for (const g of MM.GAME_IDS) patch[MM.STORAGE_KEYS[g]] = (byGame && byGame[g]) || {};
        await MM.storageSet(patch);
        return { ok: true };
    });
}

// ---------------------------------------------------------------------------
// Finding / opening an nytimes.com tab to run requests from (the API needs
// the user's NYT cookies, which only a page on nytimes.com sends).

function waitForTabComplete(tabId, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            reject(new Error("Timed out loading nytimes.com"));
        }, timeoutMs);
        function listener(id, info) {
            if (id === tabId && info.status === "complete") {
                clearTimeout(timer);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        }
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tabId, (t) => {
            if (t && t.status === "complete") {
                clearTimeout(timer);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        });
    });
}

async function findNytTab() {
    const tabs = await chrome.tabs.query({ url: "https://www.nytimes.com/*" });
    return (
        tabs.find((t) => t.active && t.url.includes("/crosswords")) ||
        tabs.find((t) => t.url.includes("/crosswords")) ||
        tabs[0] ||
        null
    );
}

async function ensureNytTab() {
    const existing = await findNytTab();
    if (existing) return { tab: existing, owned: false };
    const tab = await chrome.tabs.create({ url: NYT_TAB_URL, active: false });
    await waitForTabComplete(tab.id);
    return { tab, owned: true };
}

function sendToTab(tabId, msg) {
    return new Promise((resolve, reject) => {
        chrome.tabs.sendMessage(tabId, msg, (res) => {
            if (chrome.runtime.lastError)
                reject(new Error(chrome.runtime.lastError.message));
            else resolve(res);
        });
    });
}

// Sends a message, injecting the content script first if the tab doesn't
// have it (e.g. it was open before the extension was installed).
async function messageTab(tabId, msg) {
    try {
        return await sendToTab(tabId, msg);
    } catch (e) {
        await chrome.scripting.executeScript({
            target: { tabId },
            files: CONTENT_FILES,
        });
        return sendToTab(tabId, msg);
    }
}

async function setSyncStatus(status) {
    await MM.storageSet({ syncStatus: { ...status, updatedAt: Date.now() } });
}

async function startSync(kind) {
    const { syncStatus } = await MM.storageGet("syncStatus");
    if (
        syncStatus &&
        syncStatus.running &&
        Date.now() - (syncStatus.updatedAt || 0) < 60000
    ) {
        return { alreadyRunning: true };
    }
    await setSyncStatus({ running: true, kind, phase: "Connecting to NYT", done: 0, total: 0 });
    try {
        const { tab, owned } = await ensureNytTab();
        await chrome.storage.session.set({ syncTab: { id: tab.id, owned } });
        await messageTab(tab.id, { action: "sync", kind });
        return { started: true };
    } catch (e) {
        await setSyncStatus({ running: false, kind, error: e.message });
        return { error: e.message };
    }
}

async function cancelSync() {
    const { syncTab } = await chrome.storage.session.get("syncTab");
    if (syncTab) {
        try {
            await sendToTab(syncTab.id, { action: "cancelSync" });
        } catch (e) {
            /* tab is gone */
        }
    }
    await setSyncStatus({ running: false, cancelled: true });
    await finishSync();
}

async function finishSync() {
    const { syncTab } = await chrome.storage.session.get("syncTab");
    await chrome.storage.session.remove("syncTab");
    if (syncTab && syncTab.owned) chrome.tabs.remove(syncTab.id).catch(() => {});
}

async function openUnsolved(game, from) {
    game = MM.STORAGE_KEYS[game] ? game : "mini";
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    let tabId;
    if (active && active.url && active.url.startsWith("https://www.nytimes.com/")) {
        tabId = active.id;
    } else {
        const tab = await chrome.tabs.create({
            url: `https://www.nytimes.com/crosswords/game/${MM.game(game).path}`,
            active: true,
        });
        await waitForTabComplete(tab.id);
        tabId = tab.id;
    }
    return messageTab(tabId, { action: "goToUnsolved", game, from });
}

// ---------------------------------------------------------------------------
// Badge & reminders

async function updateBadge() {
    const [settings, solves] = await Promise.all([MM.loadSettings(), MM.loadSolves("mini")]);
    const today = MM.latestPuzzleDate();
    const solvedDates = Object.keys(solves).filter((d) => MM.isSolved(solves[d]));
    const { current, solvedToday } = MM.streaks(solvedDates, today);
    const todayEntry = solves[today];
    chrome.action.setTitle({
        title: solvedToday
            ? `MiniMachine: today's Mini solved in ${MM.formatSeconds(todayEntry.sec)} · streak ${current}`
            : `MiniMachine: today's Mini is waiting${current ? ` · streak ${current}` : ""}`,
    });
    if (!settings.badge) {
        chrome.action.setBadgeText({ text: "" });
        return;
    }
    chrome.action.setBadgeBackgroundColor({ color: "#3a9d5d" });
    chrome.action.setBadgeText({ text: solvedToday ? "✓" : "" });
}

function nextReminderTime(hhmm) {
    const [h, m] = (hhmm || "20:00").split(":").map(Number);
    const when = new Date();
    when.setHours(h, m || 0, 0, 0);
    if (when.getTime() <= Date.now()) when.setDate(when.getDate() + 1);
    return when.getTime();
}

async function scheduleAlarms() {
    const settings = await MM.loadSettings();
    chrome.alarms.create("tick", { periodInMinutes: 15 });
    await chrome.alarms.clear("reminder");
    if (settings.reminder) {
        chrome.alarms.create("reminder", {
            when: nextReminderTime(settings.reminderTime),
            periodInMinutes: 24 * 60,
        });
    }
}

async function remind() {
    const solves = await MM.loadSolves("mini");
    const today = MM.easternParts().iso;
    if (MM.isSolved(solves[today])) return;
    const solvedDates = Object.keys(solves).filter((d) => MM.isSolved(solves[d]));
    const { current } = MM.streaks(solvedDates, today);
    chrome.notifications.create(`mini-${today}`, {
        type: "basic",
        iconUrl: "assets/images/logo.png",
        title: "Today's Mini is waiting",
        message: current
            ? `Keep your ${current}-day streak alive. It only takes a minute!`
            : "It only takes a minute. Go show it who's boss!",
        priority: 1,
    });
}

chrome.notifications.onClicked.addListener((id) => {
    const m = id.match(/^mini-(\d{4}-\d{2}-\d{2})$/);
    if (m) chrome.tabs.create({ url: MM.miniUrl(m[1]) });
    chrome.notifications.clear(id);
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "reminder") remind();
    if (alarm.name === "tick") updateBadge();
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.solves) updateBadge();
    if (changes.schema) updateBadge();
    if (changes.settings) {
        const o = changes.settings.oldValue || {};
        const n = changes.settings.newValue || {};
        if (o.reminder !== n.reminder || o.reminderTime !== n.reminderTime) scheduleAlarms();
        if (o.badge !== n.badge) updateBadge();
    }
});

chrome.runtime.onInstalled.addListener(async () => {
    await MM.migrateStorage(); // moves data from older versions
    await chrome.storage.local.set({ syncStatus: null });
    await scheduleAlarms();
    updateBadge();
});

chrome.runtime.onStartup.addListener(() => {
    scheduleAlarms();
    updateBadge();
});

// ---------------------------------------------------------------------------
// Messages

const handlers = {
    mergeSolves: (msg) => mergeSolves(msg.game, msg.updates, msg.syncedRange),
    replaceSolves: (msg) => replaceSolves(msg.games || {}),
    startSync: (msg) => startSync(msg.kind === "full" ? "full" : "quick"),
    cancelSync: () => cancelSync(),
    syncFinished: () => finishSync().then(() => ({ ok: true })),
    openUnsolved: (msg) => openUnsolved(msg.game, msg.from),
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const handler = msg && handlers[msg.type];
    if (!handler) return false;
    Promise.resolve()
        .then(() => handler(msg, sender))
        .then(
            (res) => sendResponse(res || { ok: true }),
            (err) => sendResponse({ error: err.message || String(err) })
        );
    return true; // async response
});
