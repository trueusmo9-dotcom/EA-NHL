// Core data types for the hockey sim engine.
// The engine is pure TypeScript with no Node/browser dependencies,
// so the same code runs in the CLI tools and in the web app.

export type Position = "C" | "LW" | "RW" | "D" | "G";

/** Skater ratings, all on a 1–99 scale. 50 = average NHL regular. */
export interface SkaterRatings {
  shooting: number;   // shot accuracy / release -> finishing
  passing: number;    // playmaking -> creates better shot chances
  skating: number;    // speed/agility -> possession and zone entries
  defense: number;    // positioning, stick work -> suppresses shots
  physical: number;   // checking, battles -> puck recovery
  discipline: number; // higher = fewer penalties
  endurance: number;  // fatigue rate
}

export interface GoalieRatings {
  goaltending: number; // overall save ability
  rebound: number;     // rebound control
  endurance: number;
}

export interface Player {
  id: string;
  name: string;
  position: Position;
  age: number;
  /** Replacement player called up to cover injuries. */
  callup?: boolean;
  skater?: SkaterRatings;
  goalie?: GoalieRatings;
}

/** Forward line: [LW, C, RW]. Defence pair: [LD, RD]. */
export interface Lineup {
  forwardLines: [string, string, string][]; // 4 lines
  defencePairs: [string, string][];         // 3 pairs
  startingGoalie: string;
  backupGoalie: string;
  ppUnit: string[];  // 5 skater ids (power play unit 1)
  pkUnit: string[];  // 4 skater ids (penalty kill unit 1)
}

export interface Team {
  id: string;
  name: string;
  abbrev: string;
  conference: string;
  division: string;
  players: Player[];
  lineup: Lineup;
}

// ---------- game output ----------

export type EventType =
  | "faceoff" | "shot" | "goal" | "save" | "miss" | "block"
  | "penalty" | "pp_end" | "period_end" | "shootout";

export interface GameEvent {
  period: number;      // 1-3, 4 = OT, 5 = shootout
  time: number;        // seconds elapsed in the period
  type: EventType;
  team: string;        // team id the event belongs to
  playerId?: string;
  assists?: string[];
  goalieId?: string;
  strength?: "EV" | "PP" | "SH";
  text: string;
}

export interface SkaterLine {
  playerId: string;
  goals: number;
  assists: number;
  shots: number;
  pim: number;
  plusMinus: number;
  toi: number; // seconds
  ppg: number;
}

export interface GoalieLine {
  playerId: string;
  shotsAgainst: number;
  saves: number;
  goalsAgainst: number;
  toi: number;
}

export interface TeamBox {
  teamId: string;
  goals: number;
  shots: number;
  ppGoals: number;
  ppOpportunities: number;
  pim: number;
  skaters: Record<string, SkaterLine>;
  goalies: Record<string, GoalieLine>;
}

export interface GameResult {
  home: TeamBox;
  away: TeamBox;
  winner: string;
  decidedIn: "REG" | "OT" | "SO";
  events: GameEvent[];
}
