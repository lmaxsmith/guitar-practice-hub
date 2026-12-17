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

So a mastered note comes back after 2 weeks, then 4, 8, and then every 3 months for good. A bad review resets the streak and pulls it back in.

## 3. The generator (`public/lib/generator.js`)

Assume the player won't finish. The list is longer than the daily minutes on purpose; the top of it is the **core** and it is ordered so that whatever was skipped today comes up first tomorrow.

```
states  = replay(log, before = today)            # frozen for the day: reloading never reshuffles
week    = 1 + completed calendar weeks with ≥ 3 practice days
pool[F] = skills of family F whose tags the plan has unlocked by `week`

1. per family F:
    introduced = pool[F] with observations
    learning   = introduced with status 'learning'
    fresh      = next skills of pool[F] by priority, while |learning| + |fresh| < capacity[F]
    due        = introduced skills whose review interval has passed (mastered ones included)
    weight(a)  = priority(a) × (need(a) + 0.05) × (1.5 if due)
    need(a)    = 0.8 × (1 − m) + 0.2 × min(1, daysSince / interval) + overdue bonus
    the most overdue review is put first, so it always makes the block
    urgency(F) = staleness(d) × mean weight of the top 5 × √(plan minutes / 3)
    staleness(d) = 1 + 0.5d + 0.15d²,  d = days since F was last practised (7 if never, capped at 10)

2. sort families by urgency                           # waiting grows faster than linearly: nothing sits at the bottom
3. new material (after the warm-up, rules.warmupDays = 5 practice days):
    tentative core = families from the top whose blocks fit the daily minutes
    budget = rules.newShare (0.2) × core minutes      # and separately 0.2 × the extras
    new items take turns, one per family per round, starting with the family
    that has gone longest without anything new, until the budget runs out
    the song of the week applies known skills, so it doesn't count as new
4. blocks, in urgency order:
    notes, chords: N calls, weighted sample of introduced skills; each allowed new skill twice; every due review at least once
    progs:         ~6 rounds, same rules, a new key once
    changes:       top ⌈minutes / 1.2⌉ pairs; new pairs only as allowed
    tech, scales, grips, songs: top drill(s); a new drill past the budget becomes an extra
    before the warm-up ends, new items also fill the random calls; after it, only their own slots
5. estimate each block: median of the last 5 runs of that family (from the block records), else a formula
   (calls × 8 beats at 60 bpm, 80 s per changes pair, 4 min a drill, 15 min a song)
6. core = blocks from the top while the total fits the daily minutes (always at least one);
   everything after the divider is "if you have time", still in urgency order
   if the core ends short and new material tops 20% of it, whole new-material blocks move to the extras
weekend: the same blocks × 1.25 with a 60-minute core, plus the song of the week (fixed 15 min),
the bass-riff game and (once a month) the recording
```

The simulation in `npm test` plays 4 weeks of 20-minute days and never touches the extras. Results to watch: new material after the warm-up stays ≤ 20% of the core (mean about 7%), and no weekday family waits more than 5 practice days (most come back within 3).

**Capacity is the "home row".** Notes start with six: G, A, C, D on the low E string and C, D on the A string. A new one joins only when one of those settles. Same for chord shapes (4), changes (4), keys in the key caller (5). Capacity is tunable in Settings.

**The catch-up rule from v1 is gone.** The plan only steers (which families unlock, how the minutes split); the scores decide what you practise. A missed day just means the priority list advances later, and a missed week doesn't count toward the plan's weeks. Nothing is "behind".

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
- Timing comes from the exercises: the caller and key caller stamp each call as it's made; the changes panel starts at the first input and stamps each count; a drill starts at the first touch of anything in it (if you only tapped a mark, the start is guessed at 3 minutes earlier and flagged `startGuessed`).
- `src` is `live`, `migrated` (converted from the v2 format, timings inferred) or `import-v1` (the first evening, rebuilt from the chat).

Older entries (`{t, date, block, ex, obs[]}` and `{type:'session', minutes}`) are converted on load with deterministic ids (`m:<t>:<block>[:<i>]`), so an old copy and its converted copy never count twice. A converted block starts where the previous one ended that day (within 45 minutes), otherwise its guessed length before it ended, and its datapoints are spread evenly through it.

Charts aren't built yet. Everything they need is in the log: datapoints per skill over time (`obs.a`, `obs.t`, `obs.s`), time on task per family and day (`block.fam`, `block.sec`), and sessions (`session` records and `obs.session`).

## 6. Open questions

- **Listening to the playing** would make the note finder self-grading. Artifacts can't use the microphone, so it would only work in the self-hosted version.
- **Targets:** 100 changes/min for open-chord pairs is a guess calibrated on one evening's numbers (70–117). Tune `targets.changes`.
- **Self-marking honesty:** default is "got it" unless you tap "Missed it". If that inflates scores, flip the default.
- **Not yet in the catalog (weeks 6 and later):** triads and CAGED (week 8), more scale positions, the blues-scale riffs (week 10), barre-chord changes, arpeggios inside shapes. Each is a catalog entry plus a tag in the plan.
- **Charts over time** are the next step: per skill (m over time), per family (time on task and settled count per week), per session.
- **The 20% rule counts minutes, not items.** A new 4-minute drill uses the whole day's budget on a 20-minute day, so drills and notes take turns getting new material. Raise the daily minutes or `rules.newShare` in `plan.json` if new material comes too slowly.
- **Week focus is unlock-only.** A new week's skills enter as earlier ones in the same family settle; they aren't pushed to the front. If a week's material shows up too slowly, the fix is a focus multiplier per week (not built).
- **Weights** are judgment calls. Edit them, and the order of everything changes with no code change.
