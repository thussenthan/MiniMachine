// --- lib/dates.js ---
// Date helpers. Puzzle dates are always ISO strings ("YYYY-MM-DD") and all
// arithmetic happens in UTC so local timezones and DST can never shift a day.
(function (root) {
    const MM = (root.MM = root.MM || {});

    // Supported NYT crosswords. Puzzles come out the evening before their
    // date: 22:00 ET, or 18:00 ET on the weekdays in earlyRelease (the day
    // *before* the puzzle's date: 6 = Saturday evening for Sunday's puzzle).
    const GAMES = {
        mini: {
            id: "mini",
            label: "Mini",
            apiKey: "crossword_mini",
            path: "mini",
            firstDate: "2014-08-21",
            earlyRelease: [6],
            bigDay: 6, // Saturday Minis are the bigger 7x7 grid
            bigLabel: "Saturday (7×7)",
        },
        midi: {
            id: "midi",
            label: "Midi",
            apiKey: "crossword_midi",
            path: "midi",
            firstDate: "2026-02-25",
            earlyRelease: [6],
            bigDay: 6,
            bigLabel: "Saturday",
        },
        daily: {
            id: "daily",
            label: "Crossword",
            apiKey: "crossword_daily",
            path: "daily",
            firstDate: "1993-11-21",
            earlyRelease: [6, 0], // Sunday's and Monday's come out at 18:00
            bigDay: 0, // the Sunday 21x21
            bigLabel: "Sunday",
        },
    };
    const GAME_IDS = Object.keys(GAMES);
    const game = (g) => GAMES[g] || (g && g.id && GAMES[g.id]) || GAMES.mini;

    const MINI_START = GAMES.mini.firstDate; // first NYT Mini
    const DAY_MS = 86400000;
    const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const WEEKDAYS_LONG = [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
    ];

    const pad = (n) => String(n).padStart(2, "0");

    function isISODate(s) {
        return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
    }

    function toUTC(iso) {
        const [y, m, d] = iso.split("-").map(Number);
        return Date.UTC(y, m - 1, d);
    }

    function fromUTC(ms) {
        const d = new Date(ms);
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(
            d.getUTCDate()
        )}`;
    }

    function addDays(iso, n) {
        return fromUTC(toUTC(iso) + n * DAY_MS);
    }

    // Whole days from a to b (b - a).
    function diffDays(a, b) {
        return Math.round((toUTC(b) - toUTC(a)) / DAY_MS);
    }

    // 0 = Sunday ... 6 = Saturday
    function weekday(iso) {
        return new Date(toUTC(iso)).getUTCDay();
    }

    function isSaturday(iso) {
        return weekday(iso) === 6;
    }

    // Accepts "YYYY-MM-DD", "M/D/YYYY", "YYYY/MM/DD"; returns ISO or null.
    function normalizeDate(input) {
        if (input == null) return null;
        const s = String(input).trim();
        let m;
        if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/))) {
            return validate(+m[1], +m[2], +m[3]);
        }
        if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
            return validate(+m[3], +m[1], +m[2]);
        }
        return null;
    }

    function validate(y, m, d) {
        if (m < 1 || m > 12 || d < 1 || d > 31) return null;
        const iso = `${y}-${pad(m)}-${pad(d)}`;
        return fromUTC(toUTC(iso)) === iso ? iso : null;
    }

    // Current wall-clock time in New York.
    function easternParts(now = new Date()) {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: "America/New_York",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            hourCycle: "h23",
        }).formatToParts(now);
        const get = (t) => Number(parts.find((p) => p.type === t).value);
        return {
            iso: `${get("year")}-${pad(get("month"))}-${pad(get("day"))}`,
            hour: get("hour") % 24,
        };
    }

    // The newest puzzle of a game that has been released.
    function latestPuzzleDate(now = new Date(), g = "mini") {
        const { iso, hour } = easternParts(now);
        const releaseHour = game(g).earlyRelease.includes(weekday(iso)) ? 18 : 22;
        return hour >= releaseHour ? addDays(iso, 1) : iso;
    }

    function totalPuzzles(g = "mini", now = new Date()) {
        return diffDays(game(g).firstDate, latestPuzzleDate(now, g)) + 1;
    }

    function isBigDay(iso, g = "mini") {
        return weekday(iso) === game(g).bigDay;
    }

    // "2025-01-03" -> "1/3/2025"
    function toUSDate(iso) {
        const [y, m, d] = iso.split("-").map(Number);
        return `${m}/${d}/${y}`;
    }

    // "2025-01-03" -> "Fri, Jan 3, 2025"
    function prettyDate(iso, opts = { weekday: "short" }) {
        return new Date(toUTC(iso)).toLocaleDateString("en-US", {
            timeZone: "UTC",
            month: "short",
            day: "numeric",
            year: "numeric",
            ...opts,
        });
    }

    function puzzleUrl(iso, g = "mini") {
        return `https://www.nytimes.com/crosswords/game/${game(g).path}/${iso.replace(
            /-/g,
            "/"
        )}`;
    }
    const miniUrl = (iso) => puzzleUrl(iso, "mini");

    // { game, date } for a puzzle page URL (no date = latest), else null.
    function parsePuzzleUrl(url, now = new Date()) {
        const m = String(url).match(
            /\/crosswords\/game\/(mini|midi|daily)(?:\/(\d{4})\/(\d{2})\/(\d{2}))?(?:[/?#]|$)/
        );
        if (!m) return null;
        const date = m[2] ? validate(+m[2], +m[3], +m[4]) : latestPuzzleDate(now, m[1]);
        return date ? { game: m[1], date } : null;
    }

    // Back-compat: the date of a Mini URL.
    function dateFromMiniUrl(url, now = new Date()) {
        const p = parsePuzzleUrl(url, now);
        return p && p.game === "mini" ? p.date : null;
    }

    // Seconds -> "m:ss" (or "h:mm:ss").
    function formatSeconds(sec) {
        if (sec == null || !Number.isFinite(sec)) return "—";
        sec = Math.round(sec);
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    }

    // "1:05", "0:01:05", "65", 65, "65 seconds", "1 minute 5 seconds" -> 65
    function parseTime(value) {
        if (value == null) return null;
        if (typeof value === "number")
            return Number.isFinite(value) && value > 0
                ? Math.round(value)
                : null;
        const s = String(value).trim().toLowerCase();
        if (!s || s === "null" || s === "undefined") return null;
        if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
            const total = s
                .split(":")
                .map(Number)
                .reduce((acc, n) => acc * 60 + n, 0);
            return total > 0 ? total : null;
        }
        if (/^\d+(\.\d+)?$/.test(s)) {
            const n = Math.round(parseFloat(s));
            return n > 0 ? n : null;
        }
        const h = s.match(/(\d+)\s*h(?:ours?|rs?)?\b/);
        const m = s.match(/(\d+)\s*m(?:inutes?|ins?)?\b/);
        const sec = s.match(/(\d+)\s*s(?:econds?|ecs?)?\b/);
        if (h || m || sec) {
            const total =
                (h ? +h[1] * 3600 : 0) + (m ? +m[1] * 60 : 0) + (sec ? +sec[1] : 0);
            return total > 0 ? total : null;
        }
        return null;
    }

    Object.assign(MM, {
        GAMES,
        GAME_IDS,
        game,
        MINI_START,
        WEEKDAYS,
        WEEKDAYS_LONG,
        isISODate,
        addDays,
        diffDays,
        weekday,
        isSaturday,
        normalizeDate,
        easternParts,
        latestPuzzleDate,
        totalPuzzles,
        isBigDay,
        toUSDate,
        prettyDate,
        puzzleUrl,
        miniUrl,
        parsePuzzleUrl,
        dateFromMiniUrl,
        formatSeconds,
        parseTime,
    });
})(typeof globalThis !== "undefined" ? globalThis : this);
