// Ratings-based, tick-driven game simulation.
//
// The game is stepped in small time slices (TUNING.tickSeconds). Each tick:
//   1. line changes / fatigue are updated
//   2. each team may commit a penalty
//   3. each team may generate a shot attempt, based on the on-ice
//      attack of one side vs the on-ice defence of the other
//   4. attempts resolve into block / miss / save / goal (+ rebounds)
// Penalties, power plays, score effects, pulled goalies, 3-on-3 OT and
// shootouts are all modelled. Every number that matters is in tuning.ts.

import { Rng } from "./rng.js";
import { TUNING as T } from "./tuning.js";
import { defenceRating, offenceRating, overall } from "./ratings.js";
import type {
  GameEvent, GameResult, GoalieLine, Player, SkaterLine, Team, TeamBox,
} from "./types.js";

export interface GameOptions {
  seed?: number;
  /** Regular season: 5-min 3v3 OT then shootout. Playoffs: 20-min 5v5 OT periods. */
  playoff?: boolean;
}

interface Penalty { playerId: string; remaining: number }

interface TeamState {
  team: Team;
  box: TeamBox;
  players: Map<string, Player>;
  energy: Map<string, number>;
  penalties: Penalty[];
  line: number;
  pair: number;
  fShift: number;
  dShift: number;
  lineTime: number[];
  pairTime: number[];
  onIce: string[];
  goalieIn: boolean;
  goalieId: string;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const rel = (rating: number) => (rating - 50) / 50; // 50 -> 0, 100 -> +1, 0 -> -1

export class GameSim {
  private rng: Rng;
  private home: TeamState;
  private away: TeamState;
  private events: GameEvent[] = [];
  private period = 1;
  private time = 0;
  private playoff: boolean;

  constructor(home: Team, away: Team, opts: GameOptions = {}) {
    this.rng = new Rng(opts.seed ?? Math.floor(Math.random() * 2 ** 32));
    this.playoff = opts.playoff ?? false;
    this.home = this.initTeam(home);
    this.away = this.initTeam(away);
  }

  // ------------------------------------------------------------------ setup

  private initTeam(team: Team): TeamState {
    const players = new Map(team.players.map((p) => [p.id, p]));
    const lu = team.lineup;
    const dressed = [...lu.forwardLines.flat(), ...lu.defencePairs.flat()];
    const skaters: Record<string, SkaterLine> = {};
    for (const id of dressed) {
      if (!players.get(id)?.skater) throw new Error(`${team.abbrev}: ${id} is not a skater on the roster`);
      skaters[id] = { playerId: id, goals: 0, assists: 0, shots: 0, pim: 0, plusMinus: 0, toi: 0, ppg: 0 };
    }
    const goalies: Record<string, GoalieLine> = {};
    for (const id of [lu.startingGoalie, lu.backupGoalie]) {
      if (!players.get(id)?.goalie) throw new Error(`${team.abbrev}: ${id} is not a goalie on the roster`);
      goalies[id] = { playerId: id, shotsAgainst: 0, saves: 0, goalsAgainst: 0, toi: 0 };
    }
    return {
      team, players,
      box: { teamId: team.id, goals: 0, shots: 0, ppGoals: 0, ppOpportunities: 0, pim: 0, skaters, goalies },
      energy: new Map(dressed.map((id) => [id, 100])),
      penalties: [],
      line: 0, pair: 0, fShift: 0, dShift: 0,
      lineTime: lu.forwardLines.map(() => 0),
      pairTime: lu.defencePairs.map(() => 0),
      onIce: [],
      goalieIn: true,
      goalieId: lu.startingGoalie,
    };
  }

  // -------------------------------------------------------------------- run

  run(): GameResult {
    for (this.period = 1; this.period <= 3; this.period++) this.playPeriod(T.periodSeconds, false);

    let decidedIn: GameResult["decidedIn"] = "REG";
    if (this.home.box.goals === this.away.box.goals) {
      if (this.playoff) {
        while (this.home.box.goals === this.away.box.goals) {
          this.playPeriod(T.periodSeconds, true);
          this.period++;
        }
        decidedIn = "OT";
      } else {
        this.period = 4;
        this.playPeriod(T.otSeconds, true);
        if (this.home.box.goals !== this.away.box.goals) decidedIn = "OT";
        else { this.period = 5; this.shootout(); decidedIn = "SO"; }
      }
    }

    const winner = this.home.box.goals > this.away.box.goals ? this.home.team.id : this.away.team.id;
    return { home: this.home.box, away: this.away.box, winner, decidedIn, events: this.events };
  }

  private playPeriod(length: number, overtime: boolean) {
    for (const ts of [this.home, this.away]) {
      ts.fShift = 0; ts.dShift = 0;
      ts.line = 0; ts.pair = 0;
    }
    for (this.time = 0; this.time < length; this.time += T.tickSeconds) {
      this.tick(length, overtime);
      if (overtime && this.home.box.goals !== this.away.box.goals) break; // sudden death
    }
    this.log({ type: "period_end", team: this.home.team.id, text: `End of period ${this.period}` });
  }

  // ------------------------------------------------------------------- tick

  private tick(length: number, overtime: boolean) {
    const dt = T.tickSeconds;
    const remaining = length - this.time;

    // goalie pull decision (late in regulation only)
    for (const [ts, opp] of [[this.home, this.away], [this.away, this.home]] as const) {
      const deficit = opp.box.goals - ts.box.goals;
      ts.goalieIn = !(this.period === 3 && !overtime && remaining <= T.pullGoalieSeconds && deficit >= 1 && deficit <= 2);
    }

    this.updateDeployment(this.home, this.away, dt, overtime);
    this.updateDeployment(this.away, this.home, dt, overtime);

    // penalties
    for (const [ts, opp] of [[this.home, this.away], [this.away, this.home]] as const) {
      this.maybePenalty(ts, opp);
    }

    // shot attempts — random order so neither side gets a first-mover edge
    const order = this.rng.chance(0.5) ? [this.home, this.away] : [this.away, this.home];
    for (const att of order) {
      const def = att === this.home ? this.away : this.home;
      if (this.rng.chance(this.attemptRate(att, def, overtime, remaining))) {
        const scored = this.resolveAttempt(att, def, false);
        if (scored) { this.forceChange(); break; }
      }
    }

    // clocks: penalties, TOI, fatigue
    for (const ts of [this.home, this.away]) {
      const serving = Math.min(2, ts.penalties.length);
      for (let i = 0; i < serving; i++) ts.penalties[i]!.remaining -= dt;
      ts.penalties = ts.penalties.filter((p) => p.remaining > 0);
      if (ts.goalieIn) ts.box.goalies[ts.goalieId]!.toi += dt;
      const on = new Set(ts.onIce);
      for (const [id, e] of ts.energy) {
        const end = ts.players.get(id)!.skater!.endurance;
        if (on.has(id)) {
          ts.box.skaters[id]!.toi += dt;
          ts.energy.set(id, Math.max(0, e - T.fatiguePerSecond * dt * (1.5 - end / 100)));
        } else {
          ts.energy.set(id, Math.min(100, e + T.recoveryPerSecond * dt * (0.5 + end / 100)));
        }
      }
    }
  }

  // ------------------------------------------------------------- manpower

  /** Skaters on the ice for a team, accounting for penalties, OT and an extra attacker. */
  private skaterCount(ts: TeamState, opp: TeamState, overtime: boolean): number {
    const myPen = Math.min(2, ts.penalties.length);
    const oppPen = Math.min(2, opp.penalties.length);
    let n: number;
    if (overtime && !this.playoff) {
      // 3-on-3; a penalty gives the other side a 4th skater
      n = oppPen > myPen ? 4 : 3;
    } else {
      n = 5 - myPen;
    }
    return n + (ts.goalieIn ? 0 : 1);
  }

  private strengthOf(ts: TeamState, opp: TeamState, overtime: boolean): "EV" | "PP" | "SH" {
    const me = this.skaterCount(ts, opp, overtime) - (ts.goalieIn ? 0 : 1);
    const them = this.skaterCount(opp, ts, overtime) - (opp.goalieIn ? 0 : 1);
    return me > them ? "PP" : me < them ? "SH" : "EV";
  }

  // ----------------------------------------------------------- deployment

  private effectiveness(ts: TeamState, id: string): number {
    return T.minEffectiveness + (1 - T.minEffectiveness) * (ts.energy.get(id)! / 100);
  }

  private updateDeployment(ts: TeamState, opp: TeamState, dt: number, overtime: boolean) {
    const lu = ts.team.lineup;
    const strength = this.strengthOf(ts, opp, overtime);
    const count = this.skaterCount(ts, opp, overtime);

    // rotate lines at even strength based on shift length and target ice-time shares
    ts.fShift += dt; ts.dShift += dt;
    if (strength === "EV") {
      if (ts.fShift >= T.forwardShiftSeconds) {
        ts.line = this.nextUnit(ts.lineTime, T.forwardLineShare, ts.line);
        ts.fShift = this.rng.int(-10, 5);
      }
      if (ts.dShift >= T.defenceShiftSeconds) {
        ts.pair = this.nextUnit(ts.pairTime, T.defencePairShare, ts.pair);
        ts.dShift = this.rng.int(-10, 5);
      }
      ts.lineTime[ts.line]! += dt;
      ts.pairTime[ts.pair]! += dt;
    }

    const line = lu.forwardLines[ts.line]!;
    const pair = lu.defencePairs[ts.pair]!;
    let wanted: string[];
    const baseCount = count - (ts.goalieIn ? 0 : 1);

    if (strength === "PP") wanted = [...lu.ppUnit];
    else if (strength === "SH") wanted = [...lu.pkUnit];
    else if (baseCount === 3) wanted = [line[1], line[0], pair[0]];        // 3v3
    else if (baseCount === 4) wanted = [line[1], line[0], pair[0], pair[1]]; // 4v4
    else wanted = [...line, ...pair];

    if (!ts.goalieIn) wanted.push(...lu.ppUnit, ...line); // extra attacker: best available

    ts.onIce = this.fillUnit(ts, wanted, count);
  }

  /** Choose the unit furthest below its target ice-time share (never the same one twice). */
  private nextUnit(times: number[], shares: readonly number[], current: number): number {
    const total = times.reduce((a, b) => a + b, 0) || 1;
    let best = -1, bestGap = -Infinity;
    for (let i = 0; i < times.length; i++) {
      if (i === current) continue;
      const gap = (shares[i] ?? 0) - times[i]! / total;
      if (gap > bestGap) { bestGap = gap; best = i; }
    }
    return best;
  }

  /** Take players from `wanted` in order, skipping anyone in the box, topping up from the bench. */
  private fillUnit(ts: TeamState, wanted: string[], count: number): string[] {
    const boxed = new Set(ts.penalties.map((p) => p.playerId));
    const out: string[] = [];
    for (const id of wanted) {
      if (out.length >= count) break;
      if (!boxed.has(id) && !out.includes(id) && ts.box.skaters[id]) out.push(id);
    }
    if (out.length < count) {
      const bench = Object.keys(ts.box.skaters)
        .filter((id) => !boxed.has(id) && !out.includes(id))
        .sort((a, b) => overall(ts.players.get(b)!) * this.effectiveness(ts, b)
                      - overall(ts.players.get(a)!) * this.effectiveness(ts, a));
      out.push(...bench.slice(0, count - out.length));
    }
    return out;
  }

  private forceChange() {
    for (const ts of [this.home, this.away]) { ts.fShift = T.forwardShiftSeconds; ts.dShift = T.defenceShiftSeconds; }
  }

  // ------------------------------------------------------------ penalties

  private maybePenalty(ts: TeamState, opp: TeamState) {
    if (!ts.onIce.length) return;
    const disc = this.avg(ts, (r) => r.discipline);
    const rate = T.basePenaltyRate * Math.exp(-0.8 * rel(disc));
    if (!this.rng.chance(rate)) return;

    const offender = this.rng.weighted(ts.onIce, ts.onIce.map((id) => 110 - ts.players.get(id)!.skater!.discipline));
    ts.penalties.push({ playerId: offender, remaining: T.minorSeconds });
    ts.box.skaters[offender]!.pim += 2;
    ts.box.pim += 2;
    opp.box.ppOpportunities += 1;
    const name = ts.players.get(offender)!.name;
    this.log({ type: "penalty", team: ts.team.id, playerId: offender, text: `${ts.team.abbrev} penalty: ${name}, 2 min` });
  }

  // --------------------------------------------------------- shot attempts

  private avg(ts: TeamState, f: (r: NonNullable<Player["skater"]>) => number, effAdj = false): number {
    let sum = 0;
    for (const id of ts.onIce) {
      const r = ts.players.get(id)!.skater!;
      sum += f(r) * (effAdj ? this.effectiveness(ts, id) : 1);
    }
    return sum / ts.onIce.length;
  }

  private attemptRate(att: TeamState, def: TeamState, overtime: boolean, remaining: number): number {
    const attack = this.avg(att, offenceRating, true);
    const defence = this.avg(def, defenceRating, true);
    let rate = T.baseAttemptRate * Math.exp(T.attackVsDefenceWeight * (attack - defence) / 50);

    const ratio = this.skaterCount(att, def, overtime) / this.skaterCount(def, att, overtime);
    rate *= Math.pow(ratio, T.manpowerAttemptExp);
    if (!att.goalieIn) rate *= T.extraAttackerBoost / Math.pow(6 / 5, T.manpowerAttemptExp); // don't double count
    if (att === this.home) rate *= T.homeIceAttemptBonus;
    if (overtime && !this.playoff) rate *= T.otAttemptMultiplier;

    // score effects: trailing teams push in the 3rd, leading teams sit back
    // (half strength in the 2nd, growing through the 3rd as the clock runs down)
    if (!overtime && this.period >= 2) {
      const urgency = this.period === 2 ? 0.5 : 1 + (1 - remaining / T.periodSeconds);
      const diff = clamp(def.box.goals - att.box.goals, -2, 2);
      rate *= diff > 0 ? 1 + T.scoreEffectPerGoal * urgency * diff : 1 + 0.5 * T.scoreEffectPerGoal * urgency * diff;
    }
    return clamp(rate, 0, 0.6);
  }

  /** Returns true if a goal was scored. */
  private resolveAttempt(att: TeamState, def: TeamState, isRebound: boolean): boolean {
    const shooter = this.rng.weighted(att.onIce, att.onIce.map((id) => {
      const p = att.players.get(id)!;
      return (p.skater!.shooting / 50) ** 1.5 * (p.position === "D" ? 0.55 : 1);
    }));
    const sp = att.players.get(shooter)!;
    const shoot = sp.skater!.shooting * this.effectiveness(att, shooter);
    const oppDef = this.avg(def, (r) => r.defense, true);

    if (!isRebound) {
      if (this.rng.chance(T.blockChance * Math.exp(0.5 * rel(oppDef)))) {
        this.log({ type: "block", team: def.team.id, playerId: shooter, text: `${sp.name} shot blocked` });
        return false;
      }
      if (this.rng.chance(T.missChance * Math.exp(-0.6 * rel(shoot)))) {
        this.log({ type: "miss", team: att.team.id, playerId: shooter, text: `${sp.name} misses the net` });
        return false;
      }
    }

    // on net
    att.box.shots++;
    att.box.skaters[shooter]!.shots++;
    const goalie = def.goalieIn ? def.players.get(def.goalieId)! : null;
    if (goalie) def.box.goalies[def.goalieId]!.shotsAgainst++;

    let pGoal: number;
    if (!goalie) {
      pGoal = T.emptyNetGoalChance;
    } else {
      const mates = att.onIce.filter((id) => id !== shooter);
      const bestPass = Math.max(...mates.map((id) => att.players.get(id)!.skater!.passing * this.effectiveness(att, id)));
      const g = goalie.goalie!.goaltending;
      const ot = this.period > 3;
      const ratio = this.skaterCount(att, def, ot) / this.skaterCount(def, att, ot);
      pGoal = T.baseGoalChance * Math.exp(
        T.shooterWeight * rel(shoot) + T.passerWeight * rel(bestPass)
        - T.defenceWeight * rel(oppDef) - T.goalieWeight * rel(g),
      ) * Math.pow(def.goalieIn && att.goalieIn ? ratio : 1, T.manpowerQualityExp)
        * (isRebound ? T.reboundQuality : 1);
      pGoal = clamp(pGoal, 0.005, 0.6);
    }

    if (this.rng.chance(pGoal)) {
      this.scoreGoal(att, def, shooter);
      return true;
    }

    if (goalie) {
      def.box.goalies[def.goalieId]!.saves++;
      this.log({ type: "save", team: def.team.id, playerId: shooter, goalieId: def.goalieId, text: `${sp.name} shot, saved by ${goalie.name}` });
      const reboundP = T.reboundChance * Math.exp(-0.6 * rel(goalie.goalie!.rebound));
      if (!isRebound && this.rng.chance(reboundP)) return this.resolveAttempt(att, def, true);
    }
    return false;
  }

  private scoreGoal(att: TeamState, def: TeamState, shooter: string) {
    const overtime = this.period > 3;
    const strength = this.strengthOf(att, def, overtime);

    // assists
    const mates = att.onIce.filter((id) => id !== shooter);
    const assists: string[] = [];
    const weights = (ids: string[]) => ids.map((id) => att.players.get(id)!.skater!.passing ** 2);
    if (mates.length && this.rng.chance(0.9)) {
      const a1 = this.rng.weighted(mates, weights(mates));
      assists.push(a1);
      const rest = mates.filter((id) => id !== a1);
      if (rest.length && this.rng.chance(0.75)) assists.push(this.rng.weighted(rest, weights(rest)));
    }

    att.box.goals++;
    const s = att.box.skaters[shooter]!;
    s.goals++;
    for (const a of assists) att.box.skaters[a]!.assists++;
    if (def.goalieIn) def.box.goalies[def.goalieId]!.goalsAgainst++;

    if (strength === "PP") {
      att.box.ppGoals++;
      s.ppg++;
      // a power-play goal ends the earliest minor being served
      def.penalties.shift();
    } else {
      for (const id of att.onIce) att.box.skaters[id]!.plusMinus++;
      for (const id of def.onIce) def.box.skaters[id]!.plusMinus--;
    }

    const name = (id: string) => att.players.get(id)!.name;
    const tag = strength === "EV" ? "" : ` (${strength})`;
    const en = def.goalieIn ? "" : " (EN)";
    const ast = assists.length ? ` — assists: ${assists.map(name).join(", ")}` : " — unassisted";
    this.log({
      type: "goal", team: att.team.id, playerId: shooter, assists, strength,
      text: `GOAL ${att.team.abbrev}${tag}${en}: ${name(shooter)}${ast}  [${this.home.box.goals}-${this.away.box.goals}]`,
    });
  }

  // ------------------------------------------------------------- shootout

  private shootout() {
    const shooters = (ts: TeamState) => Object.keys(ts.box.skaters)
      .sort((a, b) => ts.players.get(b)!.skater!.shooting - ts.players.get(a)!.skater!.shooting);
    const hs = shooters(this.home), as = shooters(this.away);
    let h = 0, a = 0;

    const attempt = (att: TeamState, def: TeamState, id: string): boolean => {
      const sh = att.players.get(id)!.skater!;
      const g = def.players.get(def.goalieId)!.goalie!.goaltending;
      const p = T.shootoutBaseChance * Math.exp(0.6 * rel((sh.shooting + sh.skating) / 2) - 0.45 * rel(g));
      const scored = this.rng.chance(p);
      this.log({ type: "shootout", team: att.team.id, playerId: id, text: `SO: ${att.players.get(id)!.name} ${scored ? "scores" : "is stopped"}` });
      return scored;
    };

    // best of 3, stopping early once one side can't catch up; then sudden death
    for (let r = 0; r < 30; r++) {
      if (attempt(this.home, this.away, hs[r % hs.length]!)) h++;
      if (r < 3) {
        const homeLeft = 2 - r, awayLeft = 3 - r;
        if (h > a + awayLeft || a > h + homeLeft) break;
      }
      if (attempt(this.away, this.home, as[r % as.length]!)) a++;
      if (r < 3 && Math.abs(h - a) > 2 - r) break;
      if (r >= 2 && h !== a) break;
    }
    if (h === a) h++; // safety net, practically unreachable
    (h > a ? this.home : this.away).box.goals++;
  }

  // ----------------------------------------------------------------- util

  private log(e: Omit<GameEvent, "period" | "time">) {
    this.events.push({ period: this.period, time: this.time, ...e });
  }
}

export function simulateGame(home: Team, away: Team, opts?: GameOptions): GameResult {
  return new GameSim(home, away, opts).run();
}
