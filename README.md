# MiniMachine

A Chrome/Chromium extension that syncs your **NYT Mini crossword** solve times straight from your NYT Games account, tracks streaks and personal bests, charts your progress, and takes you to your next unsolved puzzle.

## Features

- **One-click sync (robot):** pulls your recent solves from NYT. Recent solves also auto-sync whenever you open an NYT crossword page.
- **Super Speed sync (Sonic):** pulls your *entire* Mini history, back to the first Mini on Aug 21, 2014, in about a minute.
- **Instant solve capture:** when you finish a Mini, MiniMachine records your exact time from NYT and confirms it with an on-page toast.
- **Next unsolved:** a floating button on Mini pages and a popup button that jump to your newest unsolved puzzle. MiniMachine checks NYT as it searches, so the answer is always current.
- **Binge mode (optional):** automatically moves to the next unsolved Mini a few seconds after each solve.
- **Statistics page:**
  - Fastest solves, plus mean, median, mode, spread and completion rate for the last week, month, year and all time, split into Saturday (7×7) and other days.
  - Line charts with a rolling average and trend line, plus histograms. Click any chart to zoom.
  - A past-year calendar heatmap, a day-of-week breakdown, monthly averages, a personal-best progression and milestones.
  - Gold/blue stars and check/reveal usage. You can optionally exclude assisted solves from the time stats.
  - A searchable table of every puzzle.
- **Streaks:** current and longest streak, plus a ✓ badge on the toolbar icon once today's Mini is solved.
- **Daily reminder (optional):** a notification if today's Mini isn't solved by the time you choose.
- **Backup & sharing:** export CSV or a JSON backup and import them again; CSVs from older MiniMachine versions also import. "Share Stats" copies a summary to your clipboard.

## Install (developer mode)

1. Download or clone this repository.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick this folder.
3. Sign in at [nytimes.com](https://www.nytimes.com/crosswords), open the MiniMachine popup, and click the robot (recent) or Sonic (everything).

## How it works

MiniMachine reads the same endpoints the NYT Games website uses, with your existing nytimes.com session:

| Purpose | Endpoint |
|---|---|
| Puzzle IDs by date | `/svc/games/v1/archive/crossword_mini/{start}/{end}` (≤31 per request) |
| Your saved games | `/svc/games/state/crossword_mini/latests?puzzle_ids=…` (≤30 per request) |

The older `/svc/crosswords/v3/…/puzzles.json` and `/svc/crosswords/v6/game/{id}.json` endpoints were retired by NYT (the v3 list returns 404 as of December 2026). These endpoints are undocumented and can change. If a sync fails, the popup shows the error.

Requests run inside an nytimes.com tab, so your login cookie is sent. If no NYT tab is open, MiniMachine opens one in the background and closes it again afterwards. Your data stays in your browser (`chrome.storage.local`) and is never sent anywhere else.

Upgrading from v1/v2 migrates your saved times automatically.

## Development

```bash
npm test          # unit tests (dates, storage/migration, CSV, stats, NYT client)
npm run package   # builds minimachine.zip for the Chrome Web Store
```

Code layout:
- `src/lib/`: shared modules (`dates`, `store`, `stats`, `nyt` API client, `sync`).
- `src/background.js`: the single writer for storage, plus sync orchestration, badge and reminders.
- `src/content.js`: on-page features.
- `popup.html` / `statistics.html`: the UI.

Enjoy and happy solving!
