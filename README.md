# Guitar practice hub

A guitar fundamentals course and the web app that runs it. Open it on your phone or computer and it tells you today's homework: a few drills, then a game. You mark each one *nailed / OK / struggled* (plus a tempo or count), and a spaced-repetition scheduler decides what comes back and when.

It's built for one player on a home network: it runs on one always-on computer, and every phone and laptop in the house uses it in a browser. No accounts, no cloud, no dependencies beyond Node.js.

**Round 1** is a ~12-week course on the things players pick up from lessons, covers and jamming: progressions as numbers, movable chord shapes, a stock of rhythm patterns and riffs, feel and odd meters, and the minor pentatonic. Week 1 is fully written. Weeks 2–12 are outlined and get filled in as the course goes.

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer (`brew install node` on a Mac).

```bash
git clone <this repo> guitar-practice-hub
cd guitar-practice-hub
./start.sh
```

It prints the addresses to open:

```
Practice hub running.
  This computer:  http://localhost:5150
  On your network: http://192.168.1.23:5150
```

Open the network address on your phone (same Wi-Fi). On a Mac you can also use `http://<computer-name>.local:5150`. The first time, pick your start date; that's day one of the plan.

On macOS, the first run may ask whether Node can accept incoming connections. Say yes, or phones can't reach it.

Tip: on iPhone, open the address in Safari, tap Share, then **Add to Home Screen**. It opens like an app.

### Keep it running (Mac)

```bash
./scripts/install-macos-service.sh
```

This makes the hub start at login and restart if it ever stops. Undo with `./scripts/install-macos-service.sh uninstall`. The computer must not sleep: System Settings → Energy → *Prevent automatic sleeping*.

### Other options

- Different port: `PORT=8080 ./start.sh`
- Different data folder: `DATA_DIR=/path/to/data ./start.sh`

## What lives where (three piles)

| Pile | Where | In git? |
|---|---|---|
| App code and curriculum | `server/`, `public/`, `curriculum/`, `config/` | Yes |
| Media: songs, stems, recordings | `media/` | **No** (git-ignored) |
| Your practice log and settings | `data/` | **No** (git-ignored) |

The repo holds nothing personal, so it can be public. `.gitignore` enforces the split, including audio file types anywhere in the tree.

**Back up `data/`.** It's two small files: `log.jsonl` (every mark and session, append-only) and `settings.json`. Copy the folder anywhere. Every view in the hub is rebuilt from the log, so the log is all you need.

## Using it

- **Today** is the session. Daily sessions are ~20 minutes: drills in two interleaved rounds, then a game. Weekends are an hour: review, applying the week's material, the bass-riff game, listening, and the monthly recording.
- **Mark everything.** *Nailed* sends an item further out; *OK* keeps its interval; *Struggled* brings it back tomorrow. Put the tempo or count in the box first; it's how progress is tracked.
- **The timer** logs session minutes, or type them in.
- **Games** open full screen with a click and a bass note on each change. Chord names stay hidden until you reveal them; working them out from the numbers is the point.
- **Plan** shows the whole course; **History** shows minutes by week, every item's box and tempo trend, and each day's marks.
- **Settings** changes the schedule, the spaced-repetition intervals and the catch-up rule. Changes apply to history too, since everything is recomputed from the log.

Missed a day? Nothing breaks. See [docs/design.md](docs/design.md) for the catch-up rule.

## The curriculum is data

Everything the course contains is JSON in `curriculum/`:

- `items.json`: drills and games: instructions, what to measure, tempo targets, which on-page tool to use, video links.
- `plan.json`: weeks → lesson slots → which items each slot introduces, weekend templates, songs and listening.
- `progressions.json`: progressions the key-caller game can call.

Edit, then restart the hub (or `curl -X POST localhost:5150/api/reload`). The server refuses to start if the curriculum references something that doesn't exist, and says what. You can add items at any time; your log keeps working.

Song links are names and links only. The audio is fetched and stem-split locally (for example with a stem splitter) into `media/`, which is never committed.

## Development

```bash
npm test             # scheduler tests + a missed-days simulation
npm run check-links  # confirm every curriculum link is live (needs internet)
```

No build step and no dependencies. Server: `server/` (Node `http`). Front end: `public/` (plain ES modules). Design notes: [docs/design.md](docs/design.md).

## License

Not chosen yet; add one before making the repo public. Lesson and song links point to their owners' sites; no third-party content is copied here.
