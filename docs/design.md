# Design notes

How the hub decides what you practise, and why. Parameters live in `config/defaults.json`; personal overrides go in `data/settings.json` through the Settings page.

## Architecture

```
curriculum/*.json ─┐
config/defaults.json ─┼─> scheduler (pure functions) ─> /api/today, /api/history ─> browser
data/log.jsonl ────┘            ▲
data/settings.json ─────────────┘
```

- **The log is the only state.** `data/log.jsonl` is append-only events. Item boxes, due dates, plan position, the end date: all are rebuilt by replaying the log on every request. A few hundred events a month replay in milliseconds.
- Consequences: changing a parameter re-plans history consistently; a half-written line is skipped, not fatal; backup is copying one folder.
- **Storage is one interface** (`server/store.js`: `readEvents`, `append`, `readSettings`, `writeSettings`). SQLite or cloud storage later means replacing that file. Multi-user hosting would add a user id to each call; nothing else assumes a single player.

### Events

```json
{"t":"…","type":"session","date":"2026-12-16","kind":"daily","slots":[1]}
{"t":"…","type":"mark","date":"2026-12-16","item":"shape-e-barre","mark":"ok","value":65}
{"t":"…","type":"session","date":"2026-12-16","minutes":22}
{"t":"…","type":"unmark","date":"2026-12-16","item":"shape-e-barre"}
```

- `date` is the player's local calendar day (sent by the browser), `t` is wall-clock time for ordering.
- A session's `kind` and `slots` are fixed by its first event of the day, so reloading the page never changes what today serves.
- Re-marking an item the same day replaces the earlier mark; `unmark` removes it.

## 1. Spaced repetition: Leitner boxes

**Choice: Leitner boxes, not SM-2.**

| | Leitner | SM-2 (Anki-style) |
|---|---|---|
| State per item | one box number | ease factor + interval + reps |
| Fit to 3 self-marks | direct: up / stay / down | needs a 0–5 grade, mapped |
| Tuning | one list of intervals | ease bounds, ease deltas, multipliers |
| Explainable at a glance | "box 3 = every 7 days" | "interval × 2.36" |
| Adapts per item | coarse | fine |

The fine per-item adaptation SM-2 offers pays off with thousands of flashcards over years. This is ~40 items over 12 weeks, marked by feel, where the marks are noisy. Leitner's coarseness is a feature: easy to read in History, easy to tune in Settings. If the data later shows items bunching up, an ease factor can be added per item without changing the log.

**Rules** (`spacedRepetition` in config):

```
intervalsDays = [1, 1, 3, 7, 14, 30]       # index = box; box 0 = consolidation

on mark(item, m):
  if first mark and item came from a baseline slot:
      box = baselineEntryBox[m]              # nailed 2, ok 1, struggled 0
  elif box == 0 and item consolidates:       # new motor skill
      if reps >= consolidationSessions (3):
          box = {nailed: 2, ok: 1, struggled: 0}[m]   # struggled = keep consolidating
  elif m == nailed:    box = min(box + 1, 5)
  elif m == ok:        box = max(box, 1)
  else (struggled):    box = 1               # back tomorrow
  due = date + intervalsDays[box]
```

- **Consolidation:** a new chord shape or riff comes back every session for its first 3 sessions before spacing starts. Hands need that more than flashcard facts do. Items with `"consolidate": false` (the weekend games, the monthly recording) skip it.
- **Baseline slots** (week 1, days 1–2) measure what's already in your hands. Nailing something there puts it straight into box 2, so known material doesn't eat daily time.
- **Tempo:** the suggested value for today is the last logged value, +1 step after *nailed*, −1 step after *struggled*, capped at the target.

## 2. Interleaving

Each daily session has a drill budget (`dailyMinutes − gameMinutes`, 20 − 5 = 15). It fills in this order:

1. **New** items from today's lesson slot(s), at their full minutes.
2. **Consolidating** items (box 0), 2 min each.
3. **Due reviews**, most overdue first (overdue days ÷ interval), 2 min each. Whatever doesn't fit stays due and gets priority next time.

The list is then reordered so neighbours differ in category (shapes, rhythm, scales, …), and the page asks for **two rounds**: down the list once, then again. That's interleaving by design: more switching, less blocking. It feels harder, and it sticks better. Switching fast is also the jam skill itself.

Every daily session ends with **one game**: a new one if today's lesson introduces one, otherwise the most overdue, otherwise the most recent. Games are scheduled with the same boxes.

## 3. The plan and catching up

The course is a list of **lesson slots** (12 weeks × 5 = 60). Each slot introduces a few items. One slot is expected per **lesson day** (Mon–Fri by default); weekends run the weekend template and don't introduce new material.

```
expected  = lesson days elapsed since day one − offset
pointer   = highest slot actually served
behind    = expected − pointer
end date  = the (60 + offset)-th lesson day from day one
```

**The catch-up rule is a first draft** and it's meant to be tuned through use. Three modes, all in Settings:

| Mode | When you miss days | Pro | Con |
|---|---|---|---|
| **extend** | every missed lesson day pushes the end date one lesson day | sessions never get heavier | the end date drifts every busy week |
| **compress** | the end date never moves; sessions double up on lessons until caught up | a fixed deadline | after a lost week, many heavy sessions in a row, or (with the caps) you never catch up |
| **hybrid** (default) | up to `compressMaxDays` (2) behind: double up; beyond that, the excess pushes the end date | a missed day or two costs nothing; a lost week costs a week | two knobs to understand |

How compression works: when behind, a session serves up to `maxSlotsPerSession` (2) lessons, but only adds the second if the total new items stay within `maxNewItemsPerSession` (3). New items you skip carry over to the next session. Nothing is lost, only delayed.

Worked example (hybrid, the defaults): miss Mon–Fri of one week. After Wednesday you're 3 behind, over the limit of 2, so the end date moves 1 day; Thursday and Friday move it 2 more. You return 2 behind, and the next two sessions each serve two lessons. Net: the end date moved 3 lesson days and you're back on pace by Tuesday. `npm test` runs this exact case plus a holiday simulation.

**Open questions to watch in use:**

- Is doubling up actually doable in 20 minutes, or should a catch-up session drop reviews instead?
- Should a weekend session be able to count as a lesson when you're behind? (Today it can: "do a regular session instead".)
- Planned absences: a "pause from/to" setting would avoid the hub treating a known trip as missed days. Not built.
- Is lesson-day granularity right, or should the plan be by week (introduce the week's items whenever you're there)?

## 4. Games

- **Key caller:** random key (never the same twice in a row), random progression from the item's list, count-in, click, and a bass root on the strong beats so you can hear the change. Chord names are hidden until revealed. Settings per run: tempo, bars per chord, rounds, meter (4/4, 6/8, 5/4, 3/4), bass on/off, power-chord naming, shorter gaps between rounds.
- **Note / chord caller:** a note, chord or power chord per bar on given strings; the previous answer's fret is shown under the next call, so mistakes get corrected immediately.
- **Bass-riff game:** a 5-minute timer and a count of distinct parts; the loop itself runs in REAPER or on a looper pedal.

v1 doesn't listen to the playing. Machine judging (pitch detection, reaction time) would slot in as a different runner that pre-fills the mark.

## 5. What's next

1. Write weeks 2–12 as items + slots (outline is in `curriculum/plan.json`), with verified video and song links.
2. Run `npm run check-links` on the host machine and fix anything dead.
3. Tune the catch-up rule after the holidays (weeks 2–3) give it a real test.
4. Optional: planned pauses; per-item ease factors if Leitner proves too coarse; an export of the log to CSV.
