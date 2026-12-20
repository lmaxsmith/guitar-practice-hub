# Guitar practice hub

A guitar fundamentals course and the web app that runs it. Every skill is scored on its own (G on the low E string, the C–G change, I–IV–V in E♭), and each day's session is generated from those scores: the most common skills you haven't settled yet, with new ones added only as earlier ones stick. See [docs/design.md](docs/design.md).

The app runs entirely in the browser. Run it on your own computer with `./start.sh` (any phone on the home network can use it), or publish `public/` + `curriculum/` as a claude.ai artifact, where a private database stores the log.

**Round 1** is a ~12-week course on what players pick up from lessons, covers and jamming: the neck map, movable chord shapes, common changes and progressions in every key, rhythm feels and odd meters, and the minor pentatonic.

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

- **Today** is a list longer than your daily minutes, most urgent first: whatever has waited longest and needs the most work. The top is the **core** (about 20 minutes, sized from how long each block has actually taken you); below the divider is extra for days you have time. Stop wherever you stop: what you skipped comes up first next time. Weekends run longer and add the song of the week, the bass-riff game and, once a month, a recording.
- **Barre chords are their own drills** (the E shape in week 1, the A shape in week 2). Until a barre drill gets an OK mark, the chord finder calls only power chords and the grips are played with power chords, since their point is finding the chords on the neck.
- **The practice clock** has Start and Stop on Today, and starting an exercise starts it. It shows above the menu while it runs. Forget it, and after 20 minutes with no taps, keys or click it stops itself and takes back the time since your last tap. Each block is timed from when you start (the end of the last one) to when you save it, and a click stops when its block is saved.
- **Note and chord finder:** press Space to mark a call missed (just after a new call appears, it counts for the one before). Tap mode has you tap the spot on the neck instead of playing it, for memorising. **Save and go again** saves and plans a new run from your latest results.
- **Tap any skill chip for its reference card:** a chord's shape and how to read its name (G5 on low E is a G power chord with its root on the low E string), a note on the neck, both chords of a pair, a progression spelled out in its key, or a drill's shapes and links.
- **★ marks a skill that's new today; ↻ a settled skill that's due for review.** The note finder, chord finder and key game run like flashcards: each call is picked from your answers so far. Anything new comes back in the run until you've got it 3 times (2 for anything you've started but don't know yet), with more calls in between as it sticks; a miss brings it back after one call and starts its count over. Reviews come once; things you already know only fill the gaps. Anything you ace on arrival counts as known, so a player who already knows the basics moves through them fast. Mastered skills keep coming back, at intervals that widen to every 3 months.
- **Every datapoint is logged with its time:** each note call, each chord pair's count, each tempo mark, and the start and end of each block. Progress over time can be charted from that (charts are next).
- **Note and chord finder:** a count to find it with the string lit up, then a count showing the answer. Tap *Missed it* when you didn't get there; fix any call at the end before saving.
- **Any underlined chord, scale or term** opens its diagram or definition. **Reference** has them all.
- **Progress** opens with a practice calendar from the day you started (a square per day, greener for more practice time, with averages per day and per practice day), then every skill: a heatmap of the neck, chord shapes by root, a triangle of chord changes per key that grows as pairs come in, progressions by key, and a tile per drill with its shapes or pattern, tempo against the goal and your marks over time.
- **Plan** shows what each week unlocks. A week only counts once it has 3 practice days, so missed weeks pause the plan instead of breaking it.

## The curriculum is data

Everything the course contains is JSON in `curriculum/`:

- `catalog.json`: chord voicings (as fret arrays), movable shapes, progressions, scales, drills, glossary terms, and the weights that say how common each thing is.
- `plan.json`: weeks: what each unlocks, how the daily minutes split, songs and listening; how many new skills each family takes at once.

Edit and reload the page. Skills are generated from the catalog, and your log keeps working when you add to it.

Song links are names and links only. The audio is fetched and stem-split locally (for example with a stem splitter) into `media/`, which is never committed.

## Development

```bash
npm test   # skill model and generator tests + a 3-week simulation
```

No build step and no dependencies. Front end and all logic: `public/` (plain ES modules). Server: `server/` (static files + a JSON log). Design: [docs/design.md](docs/design.md).

## License

Not chosen yet; add one before making the repo public. Lesson and song links point to their owners' sites; no third-party content is copied here.
