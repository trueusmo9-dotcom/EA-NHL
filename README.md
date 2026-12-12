# Hockey Manager

A hockey management sim in the spirit of Football Manager / Hockey Legacy Manager, built as a web app.

**Current stage:** v0.6, a multi-season hockey GM game in a fictional 32-team league:

- **Seasons:** NHL-format 84-game schedule (2026 CBA), division + wild-card playoffs, injuries, goalie rotation
- **Careers:** awards, retirements, player development by age and hidden potential, league history
- **Front office:** contracts on the real 2026–27/2027–28 cap ($104M / $113.5M), then a randomly drawn cap each year; negotiation with counter-offers; free agency; trades with AI GMs, AI-to-AI trades and AI offers to you; minors and call-ups, buyouts
- **CBA rules:** NMC / NTC / modified NTC (players must agree to trades), performance bonuses with the 7.5% cushion and bonus overage, 7-year re-sign and 6-year free-agent term limits, IR and LTIR (new-CBA relief cap, compliance to activate), waivers with the exemption table, 50-contract limit, 23-man roster, ELC length by age, RFA/UFA, qualifying offers, arbitration, offer sheets with compensation tiers, 10% summer overage, age-based buyouts
- **Market value:** player rankings and salary asks blend rating (50%), last two seasons' value to the team (30%: offensive and defensive value, weighted by position; GSAx for goalies) and fame (20%)
- **Tactics:** team style, forecheck, physicality, line matching
- **Settings:** sliders for cap growth, cap randomness, injury frequency, AI trading and AI offers
- **Potential:** every rating has its own ceiling (a prospect can be an elite shooter with little defensive upside); scouts see them with error
- **League editor:** change any player's ratings, per-rating potential, age, position, fame, contract, clause and team; rename teams
- **Draft:** NHL-style lottery, 7 rounds, scouting-dependent potential estimates
- **Staff:** head coach, development coach, goalie coach, scout
- **Record book:** all-time top-10 single-game performances (box scores kept forever), single-season, career and team records
- **Stats:** deep per-game tracking (Corsi, xG, GSAx, TOI splits, faceoffs, hits...) with a Stats tab, player career pages and a "How it's calculated" page explaining every formula

Saves live in IndexedDB; box scores older than five seasons are compressed away (record games are kept), so storage levels off around 35 MB.

## Real NHL data

A new league starts from today's NHL: the 32 real teams and divisions, current rosters and
prospects, real contracts (cap hit, term, signed extensions), and every NHL season since
1917-18 in History, the record book and player career pages.

**Ratings** come from each player's last three seasons (weighted 25 / 40 / 35%, the current
season last) of MoneyPuck data: a quality index (game score, ice time, scoring rate, on-ice
expected-goal share; goalies: goals saved above expected and workload) ranks players within
forwards, defence and goalies, and that rank is mapped onto the fictional league's rating
distribution so the engine stays calibrated. Individual ratings come from matching stats
(goals/chances for shooting, primary assists and on-ice chances for passing, on-ice expected
goals against relative to the team for defence, hits and weight for physical, faceoff %,
penalties, ice time), then each rating is rescaled to the engine's spread. Players without
NHL games are rated from age and draft slot. Potential: from draft slot for players 23 and
under, otherwise from age.

**Contracts**: cap hits and terms from highdanger.com/nhl-contracts. Movement clauses and
bonuses aren't in that data, so the game's own rules assign them.

**Refreshing the data** (needs network access to moneypuck.com, api.nhle.com,
api-web.nhle.com and highdanger.com):

```
npm run import:fetch   # downloads to data/raw (about 15 minutes, mostly history)
npm run import:build   # writes public/data/league.json.gz and history.json.gz
npm run build
```

Sources: MoneyPuck.com (season stats, player list), the NHL's public stats and web APIs
(rosters, prospects, draft details, all-time season totals), highdanger.com (contracts).
For personal use.

## Other leagues

Every NHL team has its real AHL affiliate. The AHL, OHL, WHL, QMJHL and NCAA play full
schedules game by game on the same days as the NHL (same engine, each league's ratings
shifted to the engine's center, so stats look like that league's). The USHL, KHL, SHL,
Liiga, National League, DEL and Czech Extraliga are season-level: stat lines come from
ratings at the end of each season. Players are rated on the NHL scale by league strength
(an average regular, spaced by NHL-equivalency: KHL ~46, SHL ~43, AHL ~40, NCAA ~30, OHL/WHL ~26,
QMJHL ~24, USHL ~21) and production for their league. Potential for players 20 and under comes from
ranking them against everyone their age in every league, on a draft-like curve (the best in an age
group ~80, 32nd ~60, 100th ~50); drafted players blend that with where they were picked. Unsigned
draft rights from the last six NHL drafts are matched to players at their clubs.

Scouting consensus: data/manual/consensus.csv holds Tankathon's big board (2027 top 100 and its
2028/2029 lists, read Dec. 2026). Ranked players get 60% of their potential from their rank and 40%
from their stats; ranked players the stat feeds don't cover (mostly Europeans in junior or
second-tier leagues) are added at the nearest club the game has (MHL players at their KHL parent
club, Swedish/Finnish/Czech U20 players at their club's top team). Replace the file to update.

NHL teams' signed minor-leaguers play for the affiliate (CHL players under 20 go back to
junior); drafted players keep playing for their junior, college or European club until
signed. Each draft class is the real draft-eligible players (18 by Sept. 15) from every
league; each summer junior players age out, college seniors graduate, and new 16-year-olds
join the CHL and USHL. You can set your affiliate's lines and tactics (Team > Affiliate).

Sources: HockeyTech LeagueStat (AHL, OHL, WHL, QMJHL, USHL), College Hockey News (NCAA),
liiga.fi, penny-del.org, QuantHockey.com (KHL top scorers, CC BY-NC). NHL prospects in
other European leagues are placed at their clubs from their NHL player pages.

## Main menu, saves and your database

The game opens on a main menu: continue the last league, load, rename or delete any save
(each keeps its own box scores and history), or start a new one. **Player database** edits the
real-NHL starting rosters (any player in any league: ratings, potentials, age, position,
contract, team; plus team names). New real leagues start with those edits, and saves in
progress pick them up the next time they're loaded: ratings, potential and age move by the
edit's difference (so development in that save is kept), contracts and teams change only in
saves still in their first season, and undoing an edit takes it back out the same way. The
editor's filter lists the next three draft classes by potential and every league's players. **Default settings** are the sliders every new league starts
with, including sim tuning (scoring, shot volume, goalie impact, penalties, hits, development
and aging speed, all as multipliers on the NHL calibration). Each save can change its own copy
under League > Settings.

## Quick start

```bash
npm install
npm run sim:game -- 12345     # one game with box score (the number is the seed)
npm run sim:season -- 10      # 10 full seasons + calibration report vs NHL averages
npm run sim:career -- 8       # 8 seasons with every off-season step: league stability report
npm run typecheck
npm run dev                   # web app at http://localhost:5173
npm run build                 # builds the whole app into one file: dist/index.html
```

## Layout

```
src/engine/        pure TypeScript, no Node/browser deps (runs in the web app as-is)
  types.ts         players, ratings, lineups, box scores, events
  ratings.ts       composite offence/defence/overall formulas
  tuning.ts        every game-engine calibration constant
  players.ts       contracts and cap, player value, development/aging, retirement, scouting
  offseason.ts     archive, retirements, draft, re-signing, free agency, training camp, new season
  trades.ts        AI trade valuation and execution
  awards.ts / records.ts / staff.ts
  gameSim.ts       the game simulation
  generate.ts      random fictional league + auto lineups
  rng.ts           seedable RNG (any game is replayable from its seed)
  season.ts        schedule, playoffs, injuries, standings, stat totals, game logs
src/web/           React web interface (Home, Standings, Schedule, Playoffs, Roster, Stats, Leaders, player pages)
  lines.tsx        line editor (click-to-swap and mouse drag)
  office.tsx       contracts, free agents, trades, draft, staff
  history.tsx      league history, season pages, record book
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

## League economy (checked with sim:career over 6–12 seasons)

- League-average rating is re-centred each summer so "50 = average NHL regular" holds forever
- Average age stays near 27; payrolls stay between floor and ceiling (avg ~85% of the cap)
- Salaries are priced by a player's rank in the league: top stars ~16% of the cap, median ~$2.5M

## Known gaps / next steps

