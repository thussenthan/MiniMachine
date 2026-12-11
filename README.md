# MiniMachine

A Chrome extension for NYT crossword solvers: **the Mini, the Midi and the daily Crossword**. It syncs your solve times straight from your NYT Games account, tracks streaks and personal bests, charts your progress, and takes you to your next unsolved puzzle.

It works in Chrome and other Chromium-based browsers (Edge, Brave, Arc) and only runs on `https://www.nytimes.com/crosswords*`.

## Features

- **One-click sync (robot):** pulls your recent solves for all three games. Recent solves also auto-sync whenever you open an NYT crossword page.
- **Super Speed sync (Sonic):** pulls your *entire* history: every Mini since 2014-08-21, every Midi since 2026-02-25 and every Crossword since 1993-11-21.
- **Instant solve capture:** when you finish a puzzle, MiniMachine records your exact time from NYT and confirms it with an on-page pop-up (you can turn these off, or limit them to new personal bests, in Settings). If the API is unavailable, it falls back to reading the time from the page.
- **Next unsolved:** a floating button on Mini, Midi and Crossword pages, plus a popup button, jump to your newest unsolved puzzle. The floating button can be turned off in Settings. MiniMachine checks NYT as it searches, so the answer is always current.
- **Binge mode (optional):** automatically moves to the next unsolved puzzle after each solve, right away or after a delay you choose (2 seconds by default).
- **Popup:** Mini / Midi / Crossword tabs, each with today's puzzle, your streak, best time, 30-day average and recent solves.
- **Statistics page,** with a tab per game:
  - Fastest solves, plus mean, median, mode, spread and completion rate for the last week, month, year and all time.
  - The Mini and Midi split out Saturday. The Crossword gets a Monday-to-Sunday table, since difficulty rises through the week.
  - Line charts with a rolling average and trend line, plus histograms. Click any chart to zoom.
  - A past-year calendar heatmap, a day-of-week chart and table, monthly averages, a personal-best progression and milestones.
  - Gold/blue stars and check/reveal usage. You can optionally exclude assisted solves from the time stats.
  - A searchable table of every puzzle.
- **Streaks:** current and longest, plus a ✓ badge on the toolbar icon once today's Mini is solved.
- **Daily reminder (optional):** a notification if today's Mini isn't solved by the time you choose.
- **Light and dark mode:** follows your system by default, or pick Light or Dark in Settings. The on-page pop-ups match NYT's own light or dark page.
- **Backup & sharing:** CSV export/import covering all games, and a JSON backup. CSVs from older MiniMachine versions import too. "Share Stats" copies a summary to your clipboard.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (the one containing `manifest.json`).
4. Pin MiniMachine from the puzzle-piece menu.
5. Log in at [nytimes.com/crosswords](https://www.nytimes.com/crosswords). Then open the popup and click the robot (recent) or Sonic (everything).

After pulling new code, click the ↻ reload button on the extension's card in `chrome://extensions`. Data from older versions is migrated automatically.

## How it works

MiniMachine reads the same endpoints the NYT Games web app uses. `{game}` is `crossword_mini`, `crossword_midi` or `crossword_daily`.

| Purpose | Endpoint |
|---|---|
| Puzzle IDs by date (public) | `/svc/games/v1/archive/{game}/{start}/{end}` (≤31 per request) |
| Your saved games (needs login) | `/svc/games/state/{game}/latests?puzzle_ids=…` (≤30 per request) |

A puzzle counts as solved, as on NYT's own site, once `firstSolve` is set and it has a `firstSolveDate`. The time comes from `playTimeSeconds`. The older `/svc/crosswords/v3/…/puzzles.json` and `/svc/crosswords/v6/game/{id}.json` endpoints were retired by NYT (404 since December 2026).

Requests run inside an nytimes.com tab, so the browser sends your existing NYT login. You never paste a cookie, and MiniMachine stores no credentials. If no NYT tab is open, it opens one in the background and closes it afterwards. All data stays in your browser (`chrome.storage.local`).

New puzzles appear the evening before their date: 10 p.m. ET, or 6 p.m. ET for the Sunday Mini/Midi and for the Sunday and Monday Crossword.

## Development

```bash
npm test          # unit tests (dates & release schedules, storage/migration, CSV, stats, NYT client)
npm run package   # builds minimachine.zip for the Chrome Web Store
```

Code layout:
- `src/lib/`: shared modules (`dates` + game definitions, `store`, `stats`, `nyt` API client, `sync`).
- `src/background.js`: the single writer for storage, plus sync orchestration, badge and reminders.
- `src/content.js`: on-page features.
- `popup.html` / `statistics.html`: the UI.

## License

[MIT](LICENSE)
