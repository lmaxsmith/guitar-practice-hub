# Design: per-skill scoring, the session generator and the practice log (v3)

v1 scheduled whole drills ("one-minute changes: ok"). That can't tell G–C from Am–Em, or G on the low E string from G on the A string. v2 scores the smallest useful unit, a **skill**, and builds each day's session from those scores with plain code (no LLM at run time).

## 1. Skills

Generated from `curriculum/catalog.json` by `public/lib/skills.js`. Every skill has a family, tags (for the plan's unlocks), a **priority** (how common it is in real music, 0..1 within its family) and a scoring kind.

| Family | Skill id | Count | Priority from | Kind |
|---|---|---|---|---|
| notes | `note:G@6` (G on the low E string) | 72 | note weight × string weight; open-string notes ×0.3; lower fret breaks ties | hit |
| chords | `chord:G/E` (G, E-shape barre), `chord:C5/5` | 72 | key weight of the root × shape weight; 12th-fret roots ×0.4 | hit |
| changes | `change:C/open~G/open` | ~40 | how often the pair is adjacent in the common progressions in the common open-chord keys | value (changes/min ÷ 100) |
| progs | `prog:I-IV-V-I@Eb` | 96 | progression weight × key weight | hit |
| tech, scales | `tech:downstroke-8ths`, `scale:minpent-1` | 12 | set by hand | rated (½ self-mark + ½ tempo ÷ target) |
| grips | `grip:I-V-vi-IV` (a progression as one hand position, both root strings) | 5 | set by hand | rated |
| songs | `song:paranoid` (weekend only, one at a time) | 5 | by week | rated |
| apply | `apply:bass-riff`, `apply:monthly-recording` | 2 | – | value / rated |

The weights live in the catalog, so "what's common" is data to argue with, not code. The change-pair priority is computed: for each progression and key in `pairKeys`, every adjacent pair of open chords (counted once per progression and key) adds `progressionWeight × keyWeight`. That puts C–G, D–G, A–D and A–E on top, and the seventh-chord pairs unlock with the 12-bar in week 4.

Strum and pick patterns are data too (`rhythms` in the catalog: counts, strokes, accents) and render as a grid wherever a drill or chip names one. Chord changes that need the small F unlock separately (week 5), as do 7th-chord pairs (week 4).

Voicings are explicit: every chord a drill names resolves to one fret array (`G/open` = 320003; `G/rock` = 320033; `A5/open` = x022xx). Every chord, scale and term in the text is a chip that opens its diagram or definition.

## 2. Scoring

Each observation becomes `s` in [0,1]:

```
hit:    got = 1, missed = 0
value:  min(1, measured / target)
rated:  0.5 × {nailed 1, ok 0.6, struggled 0.2} + 0.5 × min(1, tempo / target)
```

Per skill, `m` is an exponentially weighted average of `s` (α = 0.35 for hits, 0.5 for the rest), so recent sessions count most.

```
status = new        no observations
       | mastered   m ≥ 0.92 on 3+ different days
       | solid      m ≥ 0.80, 3+ observations (2+ for value/rated), on 2+ different days
       | learning   otherwise
```

The day count matters: one great session can't settle a skill; it has to survive a night's sleep.

**Mastered never means gone.** Every skill has a review interval and comes back when it's due:

```
interval(m, streak) = 1 day    m < 0.6
                    | 2 days   m < 0.8
                    | 4 days   m < 0.9
                    | 7 days   m < 0.95
                    | 14 × 2^max(0, streak − 3) days, capped at 90   otherwise
streak = consecutive most recent practice days on this skill averaging ≥ 0.85
```

So a mastered note comes back after 2 weeks, then 4, 8, and then every 3 months for good. A bad review resets the streak and pulls it back in. A skill also has to survive a night's sleep: whatever its score, it comes back within 2 days after its first day and within 7 after its second.

## 3. The generator (`public/lib/generator.js`)

Assume the player won't finish. The list is longer than the daily minutes on purpose; the top of it is the **core** and it is ordered so that whatever was skipped today comes up first tomorrow.

**Known, challenging, new.** A started skill scoring `knownAt` (0.85) or better right now is *known*, however recently it was introduced; below that it is *challenging*; a skill never seen is *new*.

**Call drills are flashcard runs** (`public/lib/queue.js`). There is no fixed share of new material any more. An earlier version held new and challenging material to 20% of the core (the educator's 80/20), which in practice meant a new note got one or two calls in a block of familiar ones: not enough to stick, and the familiar ones got boring. The note finder, chord finder and key caller now schedule each call from the answers so far, the way flashcard software does:

- **Learn to a criterion, then relearn in later sessions** (successive relearning; Rawson & Dunlosky). In a run, a note or chord shape that's new today comes back until it's been right 3 times; one that's started but not yet known, 2 times. A miss starts its count over. Reviews that have come due are asked once; a missed review goes back to learning. Across days, the review intervals in `mastery.js` do the relearning (1, 2, 4, 7 days and widening, capped at 2 days after the first day).
- **Gaps that widen inside the run.** 1 call in between after a miss, 2 after the first right answer, 5 after the second (like Anki's learning steps). Close together at first, so it can be got right; spread out as it holds, so each retrieval takes some effort. Equal and expanding gaps retain about equally well over the long run (Karpicke & Roediger 2007); widening ones get it right more often early, which suits a beginner (the challenge point idea: low interference while it's new).
- **A small working set.** At most 3 learning items at once (2 keys for the key caller). The next comes in as one sticks, so a run takes on as many new skills as you actually learn in it.
- **Known material only fills gaps.** Known skills come in only where the spacing needs a gap and nothing is due, least recently asked first. Skills that stuck earlier in the run fill gaps too. Mixing a few known items in keeps the run moving (incremental rehearsal's idea), but here they're the minority.
- **Leeches are set aside.** An item asked 7 times without sticking (4 for keys) is put aside for the day so it can't eat the run; it's still challenging and comes back next time.
- **Ends when done.** After `n` calls (the block's minutes at the measured pace) nothing new comes in; the run ends once what's started has stuck (or 12 calls later). It ends earlier when there's nothing left to learn or review. Going again plans a new run from the results so far, so what stuck makes room for the next new skills at once.
- **Acing a new skill places it.** A new skill that scores ≥ 0.85 on its first day is known at once and frees its capacity slot. It still comes back within 2 days to confirm (then within 7, then the normal intervals).
- **Hardness per family.** Each family tracks how many of its last 6 new skills were below 0.85 on their first day (starting from one imagined hard skill, so a single easy one doesn't open the gates), at least 0.15. When fewer than half turn out hard, capacity (how many skills can be in progress at once) grows by `0.5 / hardness` (up to 3.3×). So a player who already knows the basics moves through them as fast as they can show it, and a struggling player gets a few new skills at a time.
- **Prerequisites.** A skill can need another: every barre-chord shape needs its barre drill (`tech:barre-E` for E shapes, `tech:barre-A` for A shapes). It stays out of the pool until that drill scores `rules.prereqAt` (0.6, an OK mark). So the chord finder calls power chords until the barre chords ring, and the grips are played with power chords: their goal is the location, not chord strength.
- **Nothing starves.** A family's urgency grows faster than linearly with the practice days it has waited, so whatever was skipped comes up first.

```
states  = replay(log, before = today)            # frozen for the day: reloading never reshuffles
week    = 1 + completed calendar weeks with ≥ 3 practice days
pool[F] = skills of family F whose tags the plan has unlocked by `week`

1. per family F:
    introduced  = pool[F] with observations
    challenging = introduced with m < knownAt;   known = introduced with m ≥ knownAt
    hardness(F) = (hard among the last 6 introduced + 1) / (count + 1), at least 0.15
    capacity    = capacity[F] × max(1, 0.5 / hardness(F))
    fresh       = next skills of pool[F] by priority, while |challenging| + |fresh| < capacity
    due         = introduced skills whose review interval has passed (mastered ones included)
    weight(a)   = priority(a) × (need(a) + 0.05) × (1.5 if due)
    the most overdue review is put first, so it always makes the block
    urgency(F)  = staleness(d) × mean weight of the top 5 × √(plan minutes / 3)
    staleness(d) = 1 + 0.5d + 0.15d²,  d = practice days since F was last practised + 1 (7 if never, capped at 10)
2. sort families by urgency                           # waiting grows faster than linearly: nothing sits at the bottom
3. blocks, in urgency order:
    notes, chords, progs: a flashcard run (queue.js), its order picked call by call from the answers:
        learning = challenging skills (due first, then by weight), then fresh ones by priority
        reviews  = known skills that are due;   fillers = the other known skills
        criterion: notes and chords 3 right if new, 2 if started; keys 2 and 1
        gaps after the 1st and 2nd right answer: 2 and 5 calls (keys 1); after a miss: 1
        working set 3 (keys 2); put aside after 7 tries (keys 4)
        n = block minutes ÷ minutes per call (measured); after n nothing new; hard stop at n + 12
        the plan stores the run's inputs; the preview (and the time estimate) is a likely run:
        new skills right as often as this family's new skills have been, started ones at their score
    changes: challenging pairs, then new, then due known, then known; shown in weight order
    tech, scales, grips: the same order, one block per drill;  songs: the song of the week
4. estimate each block: call drills = 34 s + minutes per call (median of the last 5 runs, else 8 beats
   at 60 bpm) × the likely run's calls; other blocks: median of the last 5 runs, else a formula
   (80 s per changes pair, 4 min a drill, 15 min a song)
5. core = blocks from the top while the total fits the daily minutes (always at least one);
   a call drill with nothing to learn or review becomes a short review of the weakest known ones, as an extra
weekend: the same blocks × 1.25 with a 60-minute core, plus the song of the week (fixed 15 min),
the bass-riff game and (once a month) the recording
```

The simulation in `npm test` plays 4 weeks of 20-minute days, runs each call drill through the queue with a simulated player, and never touches the extras. A typical run: 48 new notes and chord shapes, each called 5.8 times on average on the day it arrived (never fewer than 3); 391 calls on skills still being learned against 99 on known ones (reviews and gaps); no family waits more than 6 practice days. Checked across 4 random seeds. Separately, a player who aces everything starts 24 notes in 6 days; one who struggles starts 8.

## 4. Exercises

- **Note finder / chord finder:** N beats to find it with the string lit up on a fretboard, then N beats showing the answer (dot on the fret, plus the chord box for chords). Different click sound for the two phases. "Missed it" toggles the current call; at the end, every call is listed for correction, then saved per skill.
- **Key caller:** rounds drawn from the active progression × key skills; count-in, bass root on the changes, chord names hidden. Per-round got/missed.
- **Changes:** each pair shown as two chord boxes, a 60-second timer, a count per pair.
- **Drills:** the exact shapes as chord boxes (or the scale on a fretboard), steps with chips, a metronome, a tempo and a self-mark.

## 5. Storage (`public/lib/storage.js`)

The app runs entirely in the browser; storage is one interface (`load`, `append`, `saveSettings`, `subscribe`) with three backends:

| Where it runs | Storage |
|---|---|
| claude.ai artifact | the artifact's private database: `days/<date>_<pageLoad>` documents holding that load's events (no two devices write the same document), `settings/main`; both owner-only |
| `./start.sh` on a home computer | the hub server's API → `data/log.jsonl` and `data/settings.json` (git-ignored) |
| anything else | this browser's localStorage, with a warning |

### The log (record format v3, `public/lib/records.js`)

Every datapoint is its own line item, so practice effort, sessions, families and single skills can all be charted over time. Three kinds of record:

```
block    one run of one exercise block
         {v:3, k:'block', id, session, date, block, ex, fam, start, end, sec, src, bpm?, beats?, bars?, startGuessed?}
obs      one datapoint for one skill: a note call, a chord pair's count, a tempo mark
         {v:3, k:'obs', id, session, date, t, block, ex, a, fam, hit? | value?, unit? | rate?, bpm?, s, src}
session  time logged with the timer or typed in
         {v:3, k:'session', id, session, date, start, end, minutes, src}
```

- `t`, `start`, `end` are ISO timestamps. `date` is the player's local calendar day.
- `hit`, `value` + `unit`, `rate` are the raw results; `s` is the score as computed when it was recorded. Mastery is always recomputed from the raw fields.
- `session` groups a sitting: blocks on one device less than two hours apart share an id.
- **Timing** (`public/lib/activity.js`): the practice clock has Start and Stop, and starting any exercise starts it. While it runs it counts, touched or not (playing along doesn't need the screen). If it's forgotten, meaning 20 minutes with no touch, key, scroll, click or caller, it stops itself at the last interaction and takes back the time after it. A block runs from the end of the previous block (or, with the clock running, from when it started; without it, from the first interaction after 10 idle minutes) to when it's saved. A drill saved less than 20 seconds into that is given a guessed start from its estimate (`startGuessed`). The callers stamp each call, and the changes panel each count, as they happen.
- The clock's total for the day is saved as a `session` record (`src: timer`) on Stop, on each block save and when the page is hidden; a clock new to a device carries on from the day's saved total. A day's time is a total you typed (`src: manual`, the latest wins), else the larger of the clock's total and the time inside blocks.
- **Tap mode** (note and chord finder): tap the note, or the chord's root, on the lit string before the count runs out. Those datapoints carry `mode: 'tap'` and the time to answer (`ms`), and move mastery half as much as playing it (they train memory, not hands).

**Corrections** are copies of records with the same id and a higher `rev`, kept in a doc of their own (for example `days/2026-12-17_fix-barre`, which moved a mark Logan gave the I–IV–V grip to the barre drill, because the barre chords were what they struggled with). The highest `rev` wins however the docs are read back, so a page still open with the old copy can't undo a correction.

Older entries (`{t, date, block, ex, obs[]}` and `{type:'session', minutes}`) are converted on load with deterministic ids (`m:<t>:<block>[:<i>]`), so an old copy and its converted copy never count twice. A converted block starts where the previous one ended that day (within 45 minutes), otherwise its guessed length before it ended, and its datapoints are spread evenly through it.

The first chart is the **practice calendar** on Progress (`public/lib/calendar.js`): a square per day, Monday on top, greener for more time, starting on the player's start date (or first practice, if earlier) and growing a column a week. A day's time is the larger of the minutes logged with the timer and the time inside exercise blocks; the levels are under half the daily goal, under the goal, under twice it, and twice or more. Above it: total, average per calendar day (today counts once you've practised), average per practice day, days practised and streaks. Tapping a day shows its minutes, datapoints and families.

**Chord changes by key** (`public/lib/charts.js`): one lower triangle per key, chord names (with roman numerals) down the diagonal, each cell the pair where its row and column meet, colored by mastery and showing the last count per minute. The key's relative minor shares its chart (A minor lives in C; the minor-key pairs Am–Dm, C–Dm and so on all fit). The 12-bar's dominant 7ths get a triangle per key (I7, IV7, V7). A chord appears once a pair it belongs to is started or next in line (the changes frontier), so charts start at one cell and grow; a key appears with its first pair. Every drilled pair fits at least one key (tested). Neighbouring keys share chords, so a pair can appear in two keys with the same value; that's deliberate, since each chart answers "how ready am I to jam in this key". Dashed cells are pairs the catalog doesn't drill.

**Drill tiles**: technique, grips, scales and songs each get a tile with the drill's own picture (its rhythm grid, the grip's chord boxes, the scale box on the fretboard, the song's shapes), a tempo bar from the starting tempo to the goal filled to the best in the heat color with a tick at the last, a dot per mark in heat colors, and tempo by day as a sparkline against the goal. Unlocked drills not yet started show faded.

Other charts over time aren't built yet. Everything they need is in the log: datapoints per skill over time (`obs.a`, `obs.t`, `obs.s`), time on task per family and day (`block.fam`, `block.sec`), and sessions (`session` records and `obs.session`).

## 6. Open questions

- **Listening to the playing** would make the note finder self-grading. Artifacts can't use the microphone, so it would only work in the self-hosted version.
- **Targets:** 100 changes/min for open-chord pairs is a guess calibrated on one evening's numbers (70–117). Tune `targets.changes`.
- **Self-marking honesty:** default is "got it" unless you tap "Missed it". If that inflates scores, flip the default.
- **Not yet in the catalog (weeks 6 and later):** triads and CAGED (week 8), more scale positions, the blues-scale riffs (week 10), barre-chord changes, arpeggios inside shapes. Each is a catalog entry plus a tag in the plan.
- **Charts over time** are the next step: per skill (m over time), per family (time on task and settled count per week), per session.
- **The criteria and gaps are starting points.** 3 right for a new note and 2 for one in progress follow the successive-relearning studies (they recommend 3 on first learning, then 1 per later session; 2 here because Logan asked for more repetition on what hasn't stuck). If runs feel long, drop `relearn` to 1; if new notes still don't stick, raise `fresh` or the second gap. All in `QUEUE` (generator.js), overridable per family under `rules.queue` in plan.json.
- **Repeats in a run all count toward the score.** The first try of a session is the honest test of memory; later ones in the same run are partly short-term. The score treats them all the same for now, so a skill learned to criterion reads as known that day and comes back as a review in 1–2 days to confirm.
- **The 0.85 line is a guess.** It decides what counts as known, what counts as aced on arrival, and the capacity rule. Tune `rules.knownAt`.
- **Week focus is unlock-only.** A new week's skills enter as earlier ones in the same family settle; they aren't pushed to the front. If a week's material shows up too slowly, the fix is a focus multiplier per week (not built).
- **Weights** are judgment calls. Edit them, and the order of everything changes with no code change.
