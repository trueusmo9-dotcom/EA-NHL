// Every calibration knob for the sim lives here, so tuning the engine against
// real NHL numbers never means hunting through game logic.
//
// NHL reference targets (approximate modern-era league averages, per team per game):
//   goals 3.0-3.2 | shots on goal ~29-31 | shot attempts (Corsi) ~55-60
//   shooting % ~9.5-10% | save % ~.900-.905 | PP opportunities ~3.0 | PP% ~20-22%
//   ~22-24% of games go past regulation; ~35-40% of those end in a shootout.

export const TUNING = {
  tickSeconds: 5,
  periodSeconds: 20 * 60,
  otSeconds: 5 * 60,

  // ---- shot generation ----
  /** Base shot attempts per team per tick at 5v5 between average lines. */
  baseAttemptRate: 0.064,
  /** How strongly (attack - opposing defence) moves the attempt rate. */
  attackVsDefenceWeight: 0.6,
  homeIceAttemptBonus: 1.10,

  // ---- attempt outcomes (before shooter accuracy adjustments) ----
  blockChance: 0.275,        // scaled by opposing defence
  missChance: 0.25,         // scaled by shooter accuracy

  // ---- shot quality / finishing (on-net shots) ----
  baseGoalChance: 0.078,
  shooterWeight: 0.5,      // effect of shooting rating (per 50 rating points, log-scale)
  passerWeight: 0.30,       // effect of best linemate passing
  defenceWeight: 0.30,      // effect of opposing defenders
  goalieWeight: 0.42,       // effect of goalie rating
  reboundChance: 0.075,     // after a save, scaled by goalie rebound control
  reboundQuality: 2.1,      // goal-chance multiplier on rebound shots

  // ---- special teams / manpower ----
  /** Attempt-rate multiplier = (mySkaters / oppSkaters) ^ this. */
  manpowerAttemptExp: 2.4,
  /** Goal-chance multiplier = (mySkaters / oppSkaters) ^ this. */
  manpowerQualityExp: 1.95,
  /** Minor penalties per team per tick (scaled by on-ice discipline). */
  basePenaltyRate: 0.0043,
  minorSeconds: 120,

  // ---- game state effects ----
  /** Extra attempt rate for the trailing team in the 3rd period, per goal down (capped at 2). */
  scoreEffectPerGoal: 0.16,
  pullGoalieSeconds: 150,     // pull when trailing by 1-2 with this much left
  extraAttackerBoost: 1.35,
  emptyNetGoalChance: 0.80,  // on-net shot at an empty net

  // ---- overtime / shootout ----
  otAttemptMultiplier: 2.1,  // 3-on-3 is wide open
  shootoutBaseChance: 0.31,

  // ---- faceoffs, possession and puck battles ----
  stoppageRate: 0.028,        // per tick: icings, offsides, pucks out of play
  saveFreezeChance: 0.45,     // goalie covers the puck after a save
  faceoffHomeEdge: 0.01,      // home centre puts his stick down last
  faceoffPossessionTicks: 2,  // possession advantage after winning a draw
  possessionBoost: 1.3,       // attempt-rate multiplier while in possession
  hitRate: 0.029,             // per team per tick (~22 hits/game)
  takeawayRate: 0.0085,       // (~6/game)
  giveawayRate: 0.011,        // (~8/game)

  // ---- coaching staff (effect of a 100-rated vs 50-rated coach) ----
  coachAttack: 0.05,
  coachDefence: 0.04,
  goalieCoachEffect: 0.04,

  // ---- tactics: multipliers [own attempts, opponent attempts] etc. ----
  style: { defensive: [0.91, 0.93], balanced: [1, 1], offensive: [1.07, 1.07] },
  forecheck: { passive: { att: 0.94, opp: 0.98, takeaway: 0.8, rushAgainst: 0.99, pen: 0.93, fatigue: 0.92 }, normal: { att: 1, opp: 1, takeaway: 1, rushAgainst: 1, pen: 1, fatigue: 1 }, aggressive: { att: 1.05, opp: 1.02, takeaway: 1.3, rushAgainst: 1.06, pen: 1.1, fatigue: 1.12 } },
  physicality: { low: { hits: 0.6, pen: 0.88, giveawayFor: 0.95, oppAtt: 1.02 }, normal: { hits: 1, pen: 1, giveawayFor: 1, oppAtt: 1 }, high: { hits: 1.45, pen: 1.15, giveawayFor: 1.08, oppAtt: 0.98 } },
  /** Chance the away team wins a line-matching change on the fly. */
  awayMatchChance: 0.35,

  // ---- deployment & fatigue ----
  forwardShiftSeconds: 45,
  defenceShiftSeconds: 50,
  forwardLineShare: [0.31, 0.28, 0.23, 0.18],
  defencePairShare: [0.40, 0.33, 0.27],
  deployments: {
    "balanced":  { f: [0.27, 0.26, 0.25, 0.22], d: [0.36, 0.33, 0.31] },
    "standard":  { f: [0.31, 0.28, 0.23, 0.18], d: [0.40, 0.33, 0.27] },
    "top-heavy": { f: [0.36, 0.30, 0.21, 0.13], d: [0.45, 0.33, 0.22] },
  },
  /** Seconds into a power play / penalty kill before unit 2 takes over. */
  unit1Seconds: 70,
  /** Energy lost per second on ice for endurance 50 (0–100 scale). */
  fatiguePerSecond: 0.09,
  recoveryPerSecond: 0.06,
  /** Effectiveness at 0 energy (at 100 energy it is 1.0). */
  minEffectiveness: 0.82,
} as const;


// ---- user tuning: league-settings multipliers applied on top of the calibrated values ----
import type { LeagueSettings } from "./league.js";
const BASE = { baseGoalChance: TUNING.baseGoalChance, baseAttemptRate: TUNING.baseAttemptRate, goalieWeight: TUNING.goalieWeight, basePenaltyRate: TUNING.basePenaltyRate, hitRate: TUNING.hitRate };
/** Development multipliers read by developPlayer. */
export const DEV = { grow: 1, decline: 1 };
/** Point the engine at a league's tuning sliders (call before simming that league). */
export function applyTuning(st?: LeagueSettings) {
  const T = TUNING as unknown as Record<string, number>;
  T.baseGoalChance = BASE.baseGoalChance * (st?.tScoring ?? 1);
  T.baseAttemptRate = BASE.baseAttemptRate * (st?.tShots ?? 1);
  T.goalieWeight = BASE.goalieWeight * (st?.tGoalies ?? 1);
  T.basePenaltyRate = BASE.basePenaltyRate * (st?.tPenalties ?? 1);
  T.hitRate = BASE.hitRate * (st?.tHits ?? 1);
  DEV.grow = st?.tGrowth ?? 1;
  DEV.decline = st?.tDecline ?? 1;
}
