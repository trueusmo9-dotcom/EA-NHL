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
  faceoffs: number;   // draw-taking ability
  physical: number;   // checking, battles -> puck recovery
  discipline: number; // higher = fewer penalties
  endurance: number;  // fatigue rate
}

export interface GoalieRatings {
  goaltending: number; // overall save ability
  rebound: number;     // rebound control
  endurance: number;
}

/** Playing tendencies, 0-100 (50 = typical). Separate from ratings: how a player chooses to play. */
export interface Tendencies {
  /** Shoot-first: takes a bigger share of his line's shots. */
  shoot: number;
  /** Pass-first: sets up linemates (more assists, fewer of his own shots). */
  pass: number;
  /** Gets in front of shots. */
  block: number;
  /** Defensive effort: plays responsibly (fewer shots against, a little less offence). */
  defense: number;
}

export interface Player {
  id: string;
  name: string;
  position: Position;
  /** Secondary position ("" = none). Set from a default the first time it's needed. */
  pos2?: Position | "";
  age: number;
  tend?: Tendencies;
  /** Current hot or cold streak (in season only). */
  form?: { kind: "hot" | "cold"; v: number; left: number; why?: string };
  /** Linemates last game, to notice when his line is broken up. */
  formMates?: string;
  /** Replacement player called up to cover injuries. */
  callup?: boolean;
  /** True ceiling (hidden); scouts only see an estimate. */
  potential?: number;
  contract?: Contract;
  draft?: { year: number; round: number; pick: number; teamId: string };
  /** Awards won, e.g. "2027 Hart Trophy". */
  awards?: string[];
  retiredYear?: number;
  /** Last team, kept for retired players and free agents. */
  lastTeamId?: string;
  /** Age and season (end year) of his first NHL contract, for waiver eligibility. */
  signedAge?: number;
  signedYear?: number;
  /** How well known he is around the league, 0–100. */
  fame?: number;
  /** Club outside the NHL he currently plays for (AHL affiliate, junior, college, Europe). */
  club?: { league: string; team: string };
  /** Birthdate (YYYY-MM-DD) where known: decides draft eligibility. */
  birth?: string;
  /** Seasons played outside the NHL in this league's history. */
  clubCareer?: import("./leagues.js").ClubCareerLine[];
  /** Ceiling for each individual rating (see potentials.ts). */
  ratingPot?: Record<string, number>;
  /** Days on injured reserve last season (100+ makes him eligible for bonuses). */
  lastIrDays?: number;
  /** Performance bonuses earned over his career ($M). */
  careerBonuses?: number;
  /** Market standing, refreshed each off-season (drives salary asks and rankings). */
  market?: { score: number; rank: number; perf: number; perfZ: number; ratingZ: number; fameZ: number; off: number; def: number };
  skater?: SkaterRatings;
  goalie?: GoalieRatings;
}

export interface Contract {
  salary: number;  // millions per season (cap hit)
  years: number;   // seasons remaining, including the current one
  elc?: boolean;   // entry-level contract
  /** No-movement / no-trade / modified no-trade clause. */
  clause?: import("./clauses.js").Clause;
  /** Performance bonuses (ELC, 35+, or after a long injury). Not part of the cap hit. */
  bonuses?: import("./clauses.js").Bonus[];
  /** Bonuses earned last season. */
  earned?: number;
  /** An extension already signed: replaces this deal when it runs out. */
  next?: { salary: number; years: number };
}

export type StaffRole = "coach" | "dev" | "goalie" | "scout";
export interface Staff { id: string; name: string; role: StaffRole; rating: number; age: number; salary: number }
export type TeamStaff = Record<StaffRole, Staff>;

export interface DraftPick { year: number; round: number; originalTeamId: string }

/** Forward line: [LW, C, RW]. Defence pair: [LD, RD]. */
export interface Lineup {
  forwardLines: [string, string, string][]; // 4 lines
  defencePairs: [string, string][];         // 3 pairs
  startingGoalie: string;
  backupGoalie: string;
  ppUnit: string[];   // 5 skater ids (power play unit 1)
  pkUnit: string[];   // 4 skater ids (penalty kill unit 1)
  ppUnit2?: string[]; // 5 skater ids (power play unit 2)
  pkUnit2?: string[]; // 4 skater ids (penalty kill unit 2)
}

/** How ice time is spread across forward lines and defence pairs. */
export type Deployment = "balanced" | "standard" | "top-heavy";

/** Coaching settings a GM controls. */
export interface TeamSettings {
  /** true = the coach rebuilds lines before every game; false = keep the GM's lines. */
  autoLines: boolean;
  deployment: Deployment;
  /** "rotate": backup starts most back-to-backs; "starter": starter plays unless hurt. */
  goalies: "rotate" | "starter";
  /** Team style: trade chances for and against. */
  style?: "defensive" | "balanced" | "offensive";
  /** Forecheck pressure: more takeaways and shots, but more odd-man rushes against, penalties and fatigue. */
  forecheck?: "passive" | "normal" | "aggressive";
  /** How much the team hits: more hits and loose pucks, more penalties. */
  physicality?: "low" | "normal" | "high";
  /** Put a chosen line out against the opponent's top line (home team has last change). */
  matchLines?: boolean;
  /** Which forward line (0-3) faces the opponent's top line. */
  matchLine?: number;
  /** Power-play strategy ("auto": the coach picks the best fit for unit 1). */
  pp?: "auto" | "balanced" | "point" | "movement" | "crash";
  /** Penalty-kill strategy ("auto": the coach picks the best fit for unit 1). */
  pk?: "auto" | "balanced" | "box" | "pressure";
}

export interface Team {
  id: string;
  name: string;
  abbrev: string;
  conference: string;
  division: string;
  players: Player[];
  lineup: Lineup;
  settings?: TeamSettings;
  /** Minor-league players and unsigned draft picks (not on the active roster, not on the cap). */
  reserves?: Player[];
  staff?: TeamStaff;
  picks?: DraftPick[];
  /** Cap charges from released players. */
  deadCap?: { playerName: string; amount: number; years: number }[];
  /** The lineup actually used in the most recent game (after injuries and goalie rest). */
  tonight?: Lineup;
}

// ---------- game output ----------

export type EventType =
  | "faceoff" | "shot" | "goal" | "save" | "miss" | "block" | "hit" | "takeaway" | "giveaway"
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
  shots: number;      // shots on goal
  pim: number;
  plusMinus: number;
  toi: number;        // seconds, all strengths
  ppg: number;        // power-play goals
  ppa: number;        // power-play assists
  shg: number;        // shorthanded goals
  sha: number;        // shorthanded assists
  eng: number;        // empty-net goals
  missed: number;     // shot attempts that missed the net
  blockedShots: number; // own attempts that were blocked
  blocks: number;     // opponent shots this player blocked
  hits: number;
  takeaways: number;
  giveaways: number;
  fow: number;        // faceoffs won
  fol: number;        // faceoffs lost
  cf: number;         // on-ice shot attempts for (Corsi), 5v5 only
  ca: number;         // on-ice shot attempts against, 5v5 only
  ixg: number;        // individual expected goals from own unblocked attempts
  evToi: number;
  ppToi: number;
  shToi: number;
  shifts: number;
}

export interface GoalieLine {
  playerId: string;
  shotsAgainst: number;
  saves: number;
  goalsAgainst: number;
  toi: number;
  xga: number;        // expected goals against on shots faced (shot quality only)
  evSa: number; evSv: number; // even strength
  ppSa: number; ppSv: number; // while the opponent is on the power play
  shSa: number; shSv: number; // while the opponent is shorthanded
}

export interface TeamBox {
  teamId: string;
  goals: number;
  shots: number;
  ppGoals: number;
  ppOpportunities: number;
  pim: number;
  attempts: number;   // all shot attempts (Corsi)
  xg: number;
  hits: number;
  blocks: number;
  takeaways: number;
  giveaways: number;
  fow: number;
  ppToi: number;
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
