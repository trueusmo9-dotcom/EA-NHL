// Coaching staff: who they are, what they cost, and how a fresh pool is generated.
//   coach  — in-game: a small boost to shot generation and suppression
//   dev    — off-season: faster growth for young skaters, slower decline for veterans
//   goalie — in-game save boost and goalie development
//   scout  — accuracy of draft-prospect potential estimates

import { Rng } from "./rng.js";
import type { Staff, StaffRole, TeamStaff } from "./types.js";

const FIRST = ["Bob", "Mike", "Paul", "Jon", "Dave", "Rick", "Pete", "Kevin", "Barry", "Glen", "Lindy", "Todd", "Craig", "Randy", "Darryl", "Joel", "Gerard", "Claude", "Jacques", "Alain", "Sergei", "Ulf", "Bruce", "Dan", "Jim"];
const LAST = ["Sullivan", "Cassidy", "Quenneville", "Hitchcock", "Babcock", "Trotz", "Maurice", "Laviolette", "Tocchet", "Gallant", "Ruff", "Julien", "Therrien", "Bylsma", "Boudreau", "Granato", "Nolan", "Yeo", "Hakstol", "Keefe", "Brind'Amour", "Bednar", "Cooper", "Martin", "Lambert"];

export const ROLE_NAMES: Record<StaffRole, string> = {
  coach: "Head coach", dev: "Development coach", goalie: "Goalie coach", scout: "Head scout",
};

/** Salary (millions) for a staff member of this quality. Head coaches cost the most. */
export function staffSalary(role: StaffRole, rating: number): number {
  const base = role === "coach" ? 1.2 : 0.4;
  const top = role === "coach" ? 5.5 : 1.6;
  return Math.round((base + (top - base) * Math.max(0, (rating - 30) / 65) ** 1.8) * 20) / 20;
}

/** Yearly staff budget each owner allows (millions). */
export const STAFF_BUDGET = 9;

export function makeStaff(rng: Rng, role: StaffRole, id: string, mean = 55): Staff {
  const rating = Math.round(Math.max(25, Math.min(95, rng.normal(mean, 12))));
  return { id, name: `${rng.pick(FIRST)} ${rng.pick(LAST)}`, role, rating, age: rng.int(36, 68), salary: staffSalary(role, rating) };
}

export function makeTeamStaff(rng: Rng, prefix: string): TeamStaff {
  return {
    coach: makeStaff(rng, "coach", `${prefix}-coach`),
    dev: makeStaff(rng, "dev", `${prefix}-dev`),
    goalie: makeStaff(rng, "goalie", `${prefix}-goalie`),
    scout: makeStaff(rng, "scout", `${prefix}-scout`),
  };
}

/** Unemployed staff available to hire this off-season. */
export function makeStaffPool(rng: Rng, year: number): Staff[] {
  const out: Staff[] = [];
  for (const role of ["coach", "dev", "goalie", "scout"] as StaffRole[]) {
    for (let i = 0; i < 8; i++) out.push(makeStaff(rng, role, `st${year}-${role}-${i}`, 52));
  }
  return out;
}

export const staffCost = (s: TeamStaff) => s.coach.salary + s.dev.salary + s.goalie.salary + s.scout.salary;
