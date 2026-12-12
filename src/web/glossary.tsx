// Stats > How it's calculated: every advanced number in the game, in plain words with its formula.

import { useState, type ReactNode } from "react";
import type { Ctx } from "./App";

/** A stacked fraction: numerator over a line over denominator. */
const F = ({ n, d }: { n: ReactNode; d: ReactNode }) => (
  <span className="frac"><span>{n}</span><span>{d}</span></span>
);
const M = ({ children }: { children: ReactNode }) => <div className="formula">{children}</div>;

interface Entry { term: string; abbr?: string; body: ReactNode; formula?: ReactNode; tags: string }

const ENTRIES: { section: string; items: Entry[] }[] = [
  {
    section: "Shot attempts and possession",
    items: [
      {
        term: "Corsi for / against", abbr: "CF, CA", tags: "corsi possession shot attempts 5v5",
        body: <>Every shot attempt (on goal, missed or blocked) while the player is on the ice at 5-on-5. CF counts his team's attempts, CA the opponent's. Attempts happen far more often than goals, so they show who controls play.</>,
      },
      {
        term: "Corsi percentage", abbr: "CF%", tags: "corsi percent possession",
        body: <>His team's share of the shot attempts while he's on the ice at 5-on-5. 50% is break-even; 55% means his team is carrying play.</>,
        formula: <>CF% = <F n="CF" d="CF + CA" /> × 100</>,
      },
      {
        term: "Individual Corsi for", abbr: "iCF", tags: "individual shot attempts",
        body: <>Shot attempts the player took himself: shots on goal + missed shots + his shots that were blocked.</>,
      },
    ],
  },
  {
    section: "Expected goals",
    items: [
      {
        term: "Expected goals", abbr: "xG", tags: "expected goals xg shot quality",
        body: <>
          The chance a shot on goal would beat an <i>average</i> goalie, so it measures the quality of the chance rather than the result.
          The sim prices every shot on goal from the shooter's shooting rating (lowered by fatigue), the best passing rating among his linemates on the ice,
          the defending skaters' defence ratings, the skater advantage (power-play shots are more dangerous), whether it's a rebound (about 2.1× as dangerous),
          and the defending team's forecheck setting (aggressive forechecks give up more rushes). An average shot is worth about 0.078 goals; each shot is capped between 0.005 and 0.6.
          Empty-net shots use a fixed high chance. Missed and blocked shots get no xG.
        </>,
        formula: <>xG = 0.078 × e<sup>(shooting + passing − defence effects)</sup> × manpower × rebound</>,
      },
      {
        term: "Individual expected goals", abbr: "ixG", tags: "ixg individual expected",
        body: <>The sum of the xG of a player's own shots on goal: how many goals an average finisher would have scored with his chances.</>,
      },
      {
        term: "Goals above expected", abbr: "G−ixG", tags: "finishing luck shooting",
        body: <>Goals minus ixG. Positive means he finished better than expected (skill or luck); negative means he was robbed or shot poorly. Over one season a lot of this is luck.</>,
      },
      {
        term: "Team expected goals", abbr: "xGF, xGA, xGF%", tags: "team expected goals for against",
        body: <>A team's expected goals for and against, all situations. xGF% is the team's share of them.</>,
        formula: <>xGF% = <F n="xGF" d="xGF + xGA" /> × 100</>,
      },
    ],
  },
  {
    section: "Goaltending",
    items: [
      {
        term: "Save percentage", abbr: "SV%", tags: "save percentage goalie",
        body: <>Share of shots on goal saved. EV, PP and PK splits are the same thing at even strength, with his team shorthanded (opponent on the power play), and on his team's power play.</>,
        formula: <>SV% = <F n="saves" d="shots against" /></>,
      },
      {
        term: "Goals against average", abbr: "GAA", tags: "gaa goalie",
        body: <>Goals allowed per 60 minutes played.</>,
        formula: <>GAA = <F n="goals against × 60" d="minutes played" /></>,
      },
      {
        term: "Goals saved above expected", abbr: "GSAx", tags: "gsax goalie expected saved",
        body: <>The xG of every shot he faced minus the goals he actually allowed. Because xG assumes an average goalie, this isolates the goalie from his defence: +10 means he stopped ten more goals than an average goalie would have behind the same team.</>,
        formula: <>GSAx = xGA − GA</>,
      },
      {
        term: "PDO", tags: "pdo luck",
        body: <>A team's shooting percentage plus its save percentage, shown out of 100. The league average is always about 100. Far above it usually means a team is running hot and will come back down.</>,
        formula: <>PDO = 100 × (<F n="goals for" d="shots for" /> + <F n="saves" d="shots against" />)</>,
      },
    ],
  },
  {
    section: "Ice time, faceoffs and physical play",
    items: [
      { term: "Ice time splits", abbr: "TOI, EV, PP, SH", tags: "toi ice time even power play shorthanded", body: <>Total ice time per game and how much came at even strength, on the power play and shorthanded.</> },
      { term: "Per 60", abbr: "P/60, ixG/60, HIT/60…", tags: "per 60 rate", body: <>A stat scaled to 60 minutes of his ice time, so depth players and stars can be compared fairly.</>, formula: <>P/60 = <F n="points × 3600" d="ice time in seconds" /></> },
      { term: "Faceoff percentage", abbr: "FO%", tags: "faceoffs draws", body: <>Faceoffs won out of those taken. Shown once a player has taken at least 20.</>, formula: <>FO% = <F n="FOW" d="FOW + FOL" /> × 100</> },
      { term: "Takeaways and giveaways", abbr: "TK, GV", tags: "takeaways giveaways turnovers", body: <>Pucks won from an opponent and pucks given away. The chances depend on defence and puck-handling ratings, forecheck and physicality settings, and the opponent's pressure.</> },
      { term: "Hits and blocks", abbr: "HIT, BLK", tags: "hits blocks physical", body: <>Body checks thrown, and opponents' shot attempts blocked. Blocks lean toward defencemen with high defence ratings.</> },
    ],
  },
  {
    section: "Player value and rankings",
    items: [
      {
        term: "Offensive value", abbr: "OFF", tags: "offensive value off goals added",
        body: <>An estimate of goals a player added at the offensive end over the season. Goals count fully, assists a bit less, his chance creation (ixG) adds some, and so does how much his team out-attempts opponents with him on the ice.</>,
        formula: <>OFF = G + 0.7 × A + 0.3 × ixG + 0.015 × (CF − CA)</>,
      },
      {
        term: "Defensive value", abbr: "DEF", tags: "defensive value def",
        body: <>Goals saved at the defensive end. The biggest piece is how far his on-ice shot attempts against per hour sit below the league average, times his even-strength hours, so suppressing shots over heavy minutes is valuable. Blocks and takeaways add, giveaways subtract, and penalty-kill time adds a little.</>,
        formula: <>DEF = 0.06 × (league CA/60 − his CA/60) × EV hours + 0.08 × BLK + 0.15 × TK − 0.08 × GV + 0.4 × SH hours</>,
      },
      {
        term: "Season performance", tags: "performance score weighting forwards defence goalies",
        body: <>
          Each season OFF and DEF are put on a full-season pace, turned into standard scores among forwards or among defencemen, then weighted by position:
          forwards 70% offence and 30% defence, defencemen 45% and 55%. Goalies use GSAx per 60 games. Small samples are shrunk toward average
          (full weight at 50 games for skaters, 40 for goalies), and scores are capped between −2.5 and +3.
        </>,
        formula: <>Forward = 0.7 × z(OFF) + 0.3 × z(DEF) &nbsp;·&nbsp; Defenceman = 0.45 × z(OFF) + 0.55 × z(DEF)</>,
      },
      {
        term: "Standard score", abbr: "z", tags: "z score standard deviation",
        body: <>How many standard deviations above or below the league average something is. 0 is average, +1 is very good, +2 is elite.</>,
        formula: <>z = <F n="value − league average" d="league standard deviation" /></>,
      },
      {
        term: "Fame", tags: "fame reputation",
        body: <>How well known a player is, from 0 to 100. New leagues start it from rating and experience. Every summer it keeps 72% of last year's fame and adds up to 30 for how well he played (his percentile in the league), plus trophy bonuses: Hart +20, Conn Smythe +14, Art Ross, Rocket Richard, Vezina and Norris +12, Calder +10, Selke +6, Lady Byng +4, and +4 for winning the Cup. Players who didn't play lose 8%.</>,
        formula: <>fame = 0.72 × last year + 30 × performance percentile + trophies</>,
      },
      {
        term: "Market score and rank", tags: "market score rank top star salary",
        body: <>Drives the Rankings tab and every salary ask. Rating, performance and fame are each a standard score among forwards, defencemen or goalies. Performance averages the last two seasons, weighted 60% to the latest. With no NHL seasons yet it's 70% rating and 30% fame.</>,
        formula: <>score = 0.5 × rating + 0.3 × performance + 0.2 × fame</>,
      },
      {
        term: "Asking salary", tags: "salary ask contract money",
        body: <>The league minimum plus a share of 16% of the cap that rises steeply with market score, so only real stars approach the 20%-of-cap maximum. Players 31+ ask 10% less (33+ 25% less); young players with upside ask a little more. In negotiation each year away from his preferred term adds about 2.5%; a clause or bonuses lower it.</>,
        formula: <>ask = minimum + 0.16 × cap × <F n="score + 1" d="3.8" /><sup>1.25</sup></>,
      },
      {
        term: "Ratings", abbr: "OVR, POT", tags: "overall potential ratings",
        body: <>50 is an average NHL regular. Every summer the league's ratings are re-centred so that stays true. Potential is your scouts' estimate of how good he'll become, so a better scout gives you sharper numbers.</>,
      },
    ],
  },
  {
    section: "Contracts and the cap",
    items: [
      { term: "Cap hit", tags: "cap hit salary aav", body: <>A contract's average annual value, which counts against the salary cap. Performance bonuses aren't part of it.</> },
      { term: "Movement clauses", abbr: "NMC, NTC, M-NTC", tags: "no trade no movement clause", body: <>Only for players eligible for unrestricted free agency (27+ or 7 seasons). With a no-trade clause he must agree to any trade; with a modified NTC he can block the 10 teams on his list; a no-movement clause also stops you sending him to the minors or waivers. Players take a little less money for one (NMC 5%, NTC 3.5%, M-NTC 2%). Clauses stay in force after a trade. A player is more willing to waive one to join a contender, when he's older, and less if his current team is contending.</> },
      { term: "Performance bonuses", tags: "bonuses schedule a b cushion overage", body: <>Only entry-level contracts, players 35+ when they sign, and one-year deals after 100+ days on injured reserve can have them. Entry-level Schedule A bonuses (individual stats) are capped at $850k in total ($212.5k each), and Schedule B (trophies) at $2M. Top draft picks get the most. During the season, potential bonuses may exceed your cap space by up to a 7.5% cushion. At season's end earned bonuses are added to that season's cap; whatever takes you over the ceiling becomes a <b>bonus overage</b> charge on next season's cap. Players discount their salary by about 85% of the bonuses they expect to earn.</> },
      { term: "Long-term injured reserve", abbr: "LTIR", tags: "ltir injury relief", body: <>A player out 10+ games and 24+ days can go on LTIR and his team may exceed the cap by his cap hit (capped at the league-average salary unless he's out for the season) minus the cap space they had when he went on. To bring him back the team has to be under the cap without that relief.</> },
      { term: "RFA, UFA, qualifying offer, arbitration", tags: "rfa ufa qualifying arbitration offer sheet", body: <>Players under 27 with under 7 seasons are restricted free agents: their team keeps their rights by tendering a qualifying offer: 110% of last salary if it was $1.25M or less, 105% up to $1.75M, otherwise 100% (never below the league minimum). Unsigned qualified RFAs can get offer sheets from other teams; matching keeps him, declining returns draft picks by salary tier. Arbitration-eligible RFAs who don't sign get an award halfway between their ask and the qualifying offer.</> },
    ],
  },
];

export function Glossary(_: { ctx: Ctx }) {
  const [q, setQ] = useState("");
  const match = (e: Entry) => !q || `${e.term} ${e.abbr ?? ""} ${e.tags}`.toLowerCase().includes(q.toLowerCase());
  return (
    <>
      <h2>How it's calculated</h2>
      <div className="bar">
        <input type="search" placeholder="Find a stat (e.g. GSAx, Corsi)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a stat" style={{ minWidth: 260 }} />
      </div>
      {ENTRIES.map(({ section, items }) => {
        const shown = items.filter(match);
        if (!shown.length) return null;
        return (
          <section key={section} className="card gloss" style={{ marginBottom: 16 }}>
            <h3>{section}</h3>
            <dl>{shown.map((e) => (
              <div key={e.term}>
                <dt>{e.term}{e.abbr && <span className="tag">{e.abbr}</span>}</dt>
                <dd>{e.body}{e.formula && <M>{e.formula}</M>}</dd>
              </div>
            ))}</dl>
          </section>
        );
      })}
    </>
  );
}
