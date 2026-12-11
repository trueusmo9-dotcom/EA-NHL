# Hockey Manager

A hockey management sim in the spirit of Football Manager / Hockey Legacy Manager, built as a web app.

**Current stage:** v0.1, a bare-bones, ratings-driven game engine with a calibration harness. There's no UI yet.

## Quick start

```bash
npm install
npm run sim:game -- 12345     # one game with box score (the number is the seed)
npm run sim:season -- 10      # 10 full seasons + calibration report vs NHL averages
npm run typecheck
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

## Calibration (10 seasons, ~6,500 games)

| Metric (per team/game) | Sim | NHL target |
|---|---|---|
| Goals | 3.04 | 3.0 – 3.2 |
| Shots on goal | 30.4 | 28 – 31 |
| Shooting % | 10.0% | 9.5 – 10.5% |
| Save % | .900 | .897 – .905 |
| PP opportunities | 2.90 | 2.8 – 3.2 |
| PP % | 19.7% | 20 – 22% |
| Games past regulation | 17.6% | 21 – 24% |
| Home win % | 52.5% | 53 – 55% |

## Known gaps / next refinements

- Too few games reach OT: regulation scoring is a little too "decisive" (late-game tying pressure, parity)
- Starting goalie plays every game (no backup starts or goalie fatigue across games)
- No faceoffs, zone starts, or shot types/locations (xG model) yet
- Line matching, coaching tactics, and the 2nd PP/PK units aren't modelled yet
- No injuries, player development, or season persistence yet
- Fictional generated league only; no roster editor or database yet
