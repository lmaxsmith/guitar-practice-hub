# Design: per-skill scoring and the session generator (v2)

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

## 3. The generator (`public/lib/generator.js`)

```
states  = replay(log, before = today)            # frozen for the day: reloading never reshuffles
week    = 1 + completed calendar weeks with ≥ 3 practice days
pool[F] = skills of family F whose tags the plan has unlocked by `week`

for F in [notes, changes, tech, chords, scales, progs]:          # interleaved order
    introduced = pool[F] with observations
    learning   = introduced with status 'learning'
    fresh      = next skills of pool[F] by priority, while |learning| + |fresh| < capacity[F]
    active     = introduced + fresh
    weight(a)  = priority(a) × (need(a) + 0.05) × (1.3 if fresh)
    need(a)    = 0.8 × (1 − m) + 0.2 × min(1, daysSince / interval(m)) + overdue bonus
    interval   = 1, 2, 4, 8, 16 days as m passes 0.6, 0.8, 0.9, 0.95

    notes, chords: N calls = minutes × 60 / 8, weighted sample of active, every fresh skill twice, no immediate repeats
    progs:         ~6 rounds, weighted, every fresh skill once
    changes:       top ⌈minutes / 1.2⌉ pairs by weight
    tech, scales:  top drill(s) by weight
weekend: the same blocks × 1.25, plus the song of the week (fixed 15 min), the bass-riff game and (once a month) the recording
```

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

An event is `{t, date, block, ex, obs: [{a: skillId, s | v | r}], …}`. Everything else is recomputed from the log.

## 6. Open questions

- **Listening to the playing** would make the note finder self-grading. Artifacts can't use the microphone, so it would only work in the self-hosted version.
- **Targets:** 100 changes/min for open-chord pairs is a guess calibrated on one evening's numbers (70–117). Tune `targets.changes`.
- **Self-marking honesty:** default is "got it" unless you tap "Missed it". If that inflates scores, flip the default.
- **Not yet in the catalog (weeks 6 and later):** triads and CAGED (week 8), more scale positions, the blues-scale riffs (week 10), barre-chord changes, arpeggios inside shapes. Each is a catalog entry plus a tag in the plan.
- **Week focus is unlock-only.** A new week's skills enter as earlier ones in the same family settle; they aren't pushed to the front. If a week's material shows up too slowly, the fix is a focus multiplier per week (not built).
- **Weights** are judgment calls. Edit them, and the order of everything changes with no code change.
