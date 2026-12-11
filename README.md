# Hockey Manager

A hockey management sim in the spirit of Football Manager / Hockey Legacy Manager, built as a web app.

**Current stage:** v0.5, a full NHL-style season in a fictional 32-team league (2 conferences, 4 divisions, 82-game schedule, division + wild-card playoffs, best-of-7 series), with injuries, call-ups and goalie rotation, in a web interface. Deep stat tracking (faceoffs, hits, blocks, takeaways/giveaways, Corsi, expected goals, GSAx, TOI by strength) feeds a Stats tab and player profile pages with game logs. Saves live in IndexedDB. A Lines tab lets you set lines, pairs, goalies and PP1/PP2/PK1/PK2 units, plus ice-time and goalie-usage plans.

## Quick start

```bash
npm install
npm run sim:game -- 12345     # one game with box score (the number is the seed)
npm run sim:season -- 10      # 10 full seasons + calibration report vs NHL averages
npm run typecheck
npm run dev                   # web app at http://localhost:5173
npm run build                 # builds the whole app into one file: dist/index.html
```

## Layout

```
src/engine/        pure TypeScript, no Node/browser deps (runs in the web app as-is)
  types.ts         players, ratings, lineups, box scores, events
  ratings.ts       composite offence/defence/overall formulas
  tuning.ts        EVERY calibration constant lives here
  gameSim.ts       the game simulation
  generate.ts      random fictional league + auto lineups
  rng.ts           seedable RNG (any game is replayable from its seed)
  season.ts        schedule, playoffs, injuries, standings, stat totals, game logs
src/web/           React web interface (Home, Standings, Schedule, Playoffs, Roster, Stats, Leaders, player pages)
  lines.tsx        line editor (click-to-swap and mouse drag)
  store.ts         IndexedDB save/load (one record per game, only new games written)
src/cli/           command-line tools for testing and calibration
```

## How the sim works

The game runs in 5-second ticks. On each tick:

1. **Deployment:** lines and pairs rotate by shift length and target ice-time share. PP and PK units go out on special teams. Fatigue drains on the ice and recovers on the bench, scaling each player's effectiveness.
2. **Penalties:** the chance depends on the on-ice players' discipline. Up to two minors are served at once (5v3), and a PP goal ends a minor.
3. **Shot attempts:** the rate comes from on-ice attack vs. the opponent's on-ice defence, then gets adjusted for manpower, home ice, score effects (trailing teams push in the 3rd), an extra attacker, and 3-on-3 OT.
4. **Attempt outcomes:** each attempt ends as a block, miss, save or goal. Goal chance depends on the shooter's finishing, the best passer on his line, the defenders and the goalie, plus rebounds and empty nets.

Regular-season OT is 5 minutes of 3-on-3, followed by a shootout. In playoff mode, OT is sudden-death 20-minute periods.

Ratings run 1–99, with 50 = an average NHL regular.

## Calibration (6 seasons, ~7,900 regular-season games)

| Metric (per team/game) | Sim | NHL target |
|---|---|---|
| Goals | 3.14 | 3.0 – 3.2 |
| Shots on goal | 30.5 | 28 – 31 |
| Shooting % | 10.3% | 9.5 – 10.5% |
| Save % | .897 | .897 – .905 |
| PP opportunities | 2.91 | 2.8 – 3.2 |
| PP % | 19.8% | 20 – 22% |
| Games past regulation | 23.3% | 21 – 24% |
| Home win % | 53.3% | 53 – 55% |
| Backup goalie starts / team / season | 24.4 | 18 – 28 |
| Shot attempts (Corsi) | 54.8 | 55 – 60 |
| Faceoffs per game | 55.6 | 55 – 60 |
| Hits | 22.8 | 20 – 24 |
| Blocked shots | 15.2 | 13 – 16 |
| Takeaways / giveaways | 6.5 / 7.7 | 5–7 / 7–9 |
| Expected goals vs goals | 3.16 vs 3.12 | about equal |

## Known gaps / next steps (toward HLM-style depth)

- Tactics (forecheck, aggression) and line matching
- Contracts, salary cap, trades with AI GMs, free agency
- Multi-season careers: aging, development/potential, draft and prospects, retirements, awards, history
- Coaching staff and scouting
- Engine depth: faceoffs, zone starts, shot types/locations, line matching
