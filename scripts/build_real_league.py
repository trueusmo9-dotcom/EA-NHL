"""
Build the real-NHL starting league for EA-NHL from downloaded data.

Inputs (in RAW, default /home/claude/nhldata):
  standings.json                 NHL teams, divisions, conferences (api-web.nhle.com)
  roster/<TEAM>.json             current NHL rosters
  prospects/<TEAM>.json          each team's prospects
  landing/<id>.json              player pages (draft details) for younger / minor-league players
  mp_skaters_<Y>.csv / mp_goalies_<Y>.csv   MoneyPuck season stats, Y = season start year
  bios.csv                       MoneyPuck player list (birthdate, weight, position)
  contracts.html                 contract list (cap hit, expiry, extensions)
  fict_dist.json                 fictional league rating quantiles (keeps the engine calibrated)

Ratings: each player gets a quality index from his last three seasons (deployment, game
score, scoring, on-ice expected-goal share), ranked within forwards / defence / goalies and
mapped onto the fictional league's overall distribution. Individual ratings come from the
matching stats (goals and chances for shooting, primary assists for passing, on-ice
expected goals against for defence, hits for physical, faceoff % for faceoffs, ...), then
shifted together so the overall equals the target.

Output: data/real/league.json
"""
import csv, glob, html, json, math, os, re, sys
from collections import defaultdict
from datetime import date

RAW = sys.argv[1] if len(sys.argv) > 1 else "data/raw"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "data", "real", "league.json")
SEASONS = {2024: 0.25, 2025: 0.40, 2026: 0.35}   # MoneyPuck season start years and weights
AGE_DATE = date(2026, 9, 15)                      # ages as of the start of 2026-27
LEAGUE_YEAR = 2027                                 # season end-year of 2026-27

def age_of(birth):
    if not birth:
        return None
    y, m, d = map(int, birth[:10].split("-"))
    return AGE_DATE.year - y - ((AGE_DATE.month, AGE_DATE.day) < (m, d))

def f(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0

def mean(xs):
    xs = list(xs)
    return sum(xs) / len(xs) if xs else 0.0

def zfun(values):
    vs = [v for v in values if v is not None]
    m = mean(vs)
    sd = math.sqrt(mean([(v - m) ** 2 for v in vs])) or 1.0
    return lambda v: 0.0 if v is None else max(-3.0, min(3.5, (v - m) / sd))

clampR = lambda x: int(round(max(20, min(99, x))))
POS = {"C": "C", "L": "LW", "R": "RW", "D": "D", "G": "G", "LW": "LW", "RW": "RW"}

# ------------------------------------------------------------------ teams
st = json.load(open(f"{RAW}/standings.json"))["standings"]
teams = []
for t in st:
    ab = t["teamAbbrev"]["default"]
    teams.append({"id": ab.lower(), "abbrev": ab, "name": t["teamName"]["default"],
                  "conference": t["conferenceName"], "division": t["divisionName"]})
team_ids = {t["abbrev"]: t["id"] for t in teams}

# ---------------------------------------------------------------- people
people = {}   # nhl id -> dict

def person(pid, name=None, pos=None, birth=None, weight=None):
    p = people.setdefault(pid, {"nid": pid})
    if name and not p.get("name"): p["name"] = name
    if pos and not p.get("pos"): p["pos"] = POS.get(pos, pos)
    if birth and not p.get("birth"): p["birth"] = birth
    if weight and not p.get("weight"): p["weight"] = weight
    return p

for fn in glob.glob(f"{RAW}/roster/*.json"):
    ab = os.path.basename(fn)[:-5]
    for grp in json.load(open(fn)).values():
        for x in grp:
            p = person(x["id"], f'{x["firstName"]["default"]} {x["lastName"]["default"]}', x["positionCode"], x.get("birthDate"), x.get("weightInPounds"))
            p["team"], p["slot"] = team_ids[ab], "active"
            p["pos"] = POS[x["positionCode"]]

for fn in glob.glob(f"{RAW}/prospects/*.json"):
    ab = os.path.basename(fn)[:-5]
    for grp in json.load(open(fn)).values():
        for x in grp:
            p = person(x["id"], f'{x["firstName"]["default"]} {x["lastName"]["default"]}', x["positionCode"], x.get("birthDate"), x.get("weightInPounds"))
            if "team" not in p:
                p["team"], p["slot"] = team_ids[ab], "prospect"

for row in csv.DictReader(open(f"{RAW}/bios.csv")):
    pid = int(row["playerId"])
    if pid in people:
        person(pid, row["name"], row["primaryPosition"] or row["position"], row["birthDate"], f(row["weight"]) or None)

for fn in glob.glob(f"{RAW}/landing/*.json"):
    try:
        d = json.load(open(fn))
    except Exception:
        continue
    pid = d.get("playerId") or int(os.path.basename(fn)[:-5])
    if pid not in people:
        person(pid, f'{d["firstName"]["default"]} {d["lastName"]["default"]}', d.get("position"), d.get("birthDate"), d.get("weightInPounds"))
    dd = d.get("draftDetails")
    if dd:
        people[pid]["draft"] = {"year": dd["year"], "round": dd["round"], "pick": dd["pickInRound"], "overall": dd["overallPick"], "team": dd.get("teamAbbrev")}

# ------------------------------------------------------------- contracts
h = open(f"{RAW}/contracts.html").read()
contracts = {}
for block in re.split(r'<div class="ct-w" ', h)[1:]:
    m = re.search(r'data-team="([A-Z]+)".*?data-exp="(\d+)" data-cap="(\d+)"', block)
    pidm = re.search(r"href='/player_(\d+)'", block)
    if not m or not pidm:
        continue
    pid = int(pidm.group(1))
    team, cap = m.group(1), int(m.group(3)) / 1e6
    # the row's own "Thru" is the current deal; data-exp includes any extension
    thru = re.search(r'class="ct-thru">\s*(\d{4})', block)
    exp = int(thru.group(1)) if thru else int(m.group(2))
    name = html.unescape(re.search(r"class='ct-nm'[^>]*>([^<]+)<", block).group(1))
    c = {"team": team, "salary": round(cap, 4), "years": exp - (LEAGUE_YEAR - 1), "name": name}
    ext = re.search(r'title="(\d+) years, \$([\d.]+)M AAV[^"]*starts (\d{4})-\d{2}"', block)
    if ext:
        c["next"] = {"years": int(ext.group(1)), "salary": float(ext.group(2))}
    if pid in contracts and contracts[pid]["salary"] >= c["salary"]:
        continue   # keep one contract per player (the larger: retained/buried duplicates are dropped)
    contracts[pid] = c

for pid, c in contracts.items():
    p = people.get(pid) or person(pid, c["name"])
    p["contract"] = c
    if "team" not in p or p.get("slot") == "prospect":
        if c["team"] in team_ids:
            p["team"], p["slot"] = team_ids[c["team"]], "minors"

# ---------------------------------------------------------- season stats
sk = defaultdict(dict)   # pid -> season -> situation -> row
gl = defaultdict(dict)
for y in SEASONS:
    for row in csv.DictReader(open(f"{RAW}/mp_skaters_{y}.csv")):
        sk[int(row["playerId"])].setdefault(y, {})[row["situation"]] = row
    for row in csv.DictReader(open(f"{RAW}/mp_goalies_{y}.csv")):
        gl[int(row["playerId"])].setdefault(y, {})[row["situation"]] = row

# unsigned players who played in the NHL last season become free agents
for pid, seasons in list(sk.items()) + list(gl.items()):
    if pid in people or 2025 not in seasons:
        continue
    row = seasons[2025]["all"]
    if f(row["games_played"]) < 10:
        continue
    p = person(pid, row["name"], row["position"])
    p["slot"], p["team"] = "fa", None
for row in csv.DictReader(open(f"{RAW}/bios.csv")):
    pid = int(row["playerId"])
    if pid in people and people[pid].get("slot") == "fa":
        person(pid, birth=row["birthDate"], weight=f(row["weight"]) or None)

def grp(p):
    return "G" if p.get("pos") == "G" else "D" if p.get("pos") == "D" else "F"

# team-level 5v5 expected goals against per 60, per season (to make defence relative to team)
team_xga = defaultdict(lambda: [0.0, 0.0])
for pid, seasons in sk.items():
    for y, sit in seasons.items():
        r = sit.get("5on5")
        if r:
            team_xga[(y, r["team"])][0] += f(r["OnIce_A_xGoals"])
            team_xga[(y, r["team"])][1] += f(r["icetime"])
team_xga60 = {k: (v[0] * 3600 / v[1] if v[1] else 2.5) for k, v in team_xga.items()}
team_xgf = defaultdict(lambda: [0.0, 0.0])
for pid, seasons in sk.items():
    for y, sit in seasons.items():
        r = sit.get("5on5")
        if r:
            team_xgf[(y, r["team"])][0] += f(r["OnIce_F_xGoals"])
            team_xgf[(y, r["team"])][1] += f(r["icetime"])
team_xgf60 = {k: (v[0] * 3600 / v[1] if v[1] else 2.5) for k, v in team_xgf.items()}

def skater_metrics(pid):
    seasons = sk.get(pid, {})
    acc = defaultdict(float)
    gp_eff = 0.0
    for y, w in SEASONS.items():
        if y not in seasons or "all" not in seasons[y]:
            continue
        a, e = seasons[y]["all"], seasons[y].get("5on5")
        pk, pp = seasons[y].get("4on5"), seasons[y].get("5on4")
        gp = f(a["games_played"])
        if gp <= 0:
            continue
        gp_eff += gp * w / max(SEASONS.values())
        def add(k, v): acc[k] += w * v
        add("gp", gp); add("toi", f(a["icetime"]))
        for k, col in [("g", "I_F_goals"), ("a1", "I_F_primaryAssists"), ("a2", "I_F_secondaryAssists"), ("pts", "I_F_points"),
                       ("ixg", "I_F_xGoals"), ("sog", "I_F_shotsOnGoal"), ("hits", "I_F_hits"), ("tk", "I_F_takeaways"),
                       ("gv", "I_F_giveaways"), ("blk", "shotsBlockedByPlayer"), ("pen", "penalties"), ("pdrawn", "penaltiesDrawn"),
                       ("fow", "faceoffsWon"), ("fol", "faceoffsLost"), ("gs", "gameScore")]:
            add(k, f(a[col]))
        if e:
            t = e["team"]
            add("ice5", f(e["icetime"])); add("xgf5", f(e["OnIce_F_xGoals"])); add("xga5", f(e["OnIce_A_xGoals"]))
            add("cf5", f(e["OnIce_F_shotAttempts"])); add("ca5", f(e["OnIce_A_shotAttempts"]))
            add("txga", team_xga60.get((y, t), 2.5) * f(e["icetime"]) / 3600)
            add("txgf", team_xgf60.get((y, t), 2.5) * f(e["icetime"]) / 3600)
        if pk: add("sh", f(pk["icetime"]))
        if pp: add("ppt", f(pp["icetime"]))
    if acc["gp"] <= 0:
        return None
    toi, ice5 = acc["toi"] or 1, acc["ice5"] or 1
    per60 = lambda k: acc[k] * 3600 / toi
    m = {
        "gp_eff": gp_eff,
        "toi_pg": acc["toi"] / acc["gp"] / 60,
        "gs_pg": acc["gs"] / acc["gp"],
        "pts60": per60("pts"), "g60": per60("g"), "ixg60": per60("ixg"), "sog60": per60("sog"),
        "fin60": (acc["g"] - acc["ixg"]) * 3600 / (toi + 30000),
        "a1_60": per60("a1"), "a2_60": per60("a2"),
        "hits60": per60("hits"), "tk60": per60("tk"), "gv60": per60("gv"), "blk60": per60("blk"),
        "pen60": per60("pen"), "pdrawn60": per60("pdrawn"),
        "fow": acc["fow"], "fol": acc["fol"],
        "xgf_rel": (acc["xgf5"] - acc["txgf"]) * 3600 / ice5,
        "xga_rel": (acc["txga"] - acc["xga5"]) * 3600 / ice5,
        "cf_rel": (acc["cf5"] - acc["ca5"]) * 3600 / ice5,
        "xg_share": acc["xgf5"] / max(0.01, acc["xgf5"] + acc["xga5"]),
        "sh_pg": acc["sh"] / acc["gp"] / 60,
        "pp_pg": acc["ppt"] / acc["gp"] / 60,
    }
    return m

def goalie_metrics(pid):
    seasons = gl.get(pid, {})
    acc = defaultdict(float)
    for y, w in SEASONS.items():
        if y not in seasons or "all" not in seasons[y]:
            continue
        a = seasons[y]["all"]
        for k, col in [("gp", "games_played"), ("ice", "icetime"), ("xg", "xGoals"), ("ga", "goals"), ("xreb", "xRebounds"), ("reb", "rebounds"), ("sog", "ongoal")]:
            acc[k] += w * f(a[col])
    if acc["gp"] <= 0:
        return None
    return {
        "gp_eff": acc["gp"] / max(SEASONS.values()),
        "gsax60": (acc["xg"] - acc["ga"]) * 3600 / (acc["ice"] + 1500 * 60),
        "reb": (acc["xreb"] - acc["reb"]) / max(1, acc["sog"] + 300),
        "gp_season": acc["gp"] / sum(SEASONS.values()),
    }

# anyone we couldn't identify (no position) is left out
for pid in [k for k, v in people.items() if not v.get("pos") or not v.get("name")]:
    del people[pid]

for pid, p in people.items():
    p["age"] = age_of(p.get("birth"))
    p["m"] = goalie_metrics(pid) if grp(p) == "G" else skater_metrics(pid)

# ---------------------------------------------------------- quality index
fict = json.load(open(f"{RAW}/fict_dist.json"))["quantiles"]
def dist(g):
    # active-roster quantiles followed by minor-league quantiles, weighted by their sizes
    act, res = fict[g], fict["R" + g]
    n_act, n_res = {"F": 448, "D": 224, "G": 64}[g], {"F": 128, "D": 64, "G": 32}[g]
    return act, res, n_act / (n_act + n_res)

def qindex(group):
    ps = [p for p in people.values() if grp(p) == group and p.get("m") and p.get("slot") in ("active", "minors", "fa", "prospect")]
    if group == "G":
        z1, z2 = zfun([p["m"]["gsax60"] for p in ps]), zfun([p["m"]["gp_season"] for p in ps])
        for p in ps:
            r = p["m"]["gp_eff"] / (p["m"]["gp_eff"] + 30)
            q = 0.65 * z1(p["m"]["gsax60"]) + 0.35 * z2(p["m"]["gp_season"])
            p["q"] = r * q + (1 - r) * -1.2
    else:
        keys = ["gs_pg", "toi_pg", "pts60", "xg_share"]
        zs = {k: zfun([p["m"][k] for p in ps]) for k in keys}
        wts = {"F": [0.35, 0.30, 0.20, 0.15], "D": [0.30, 0.35, 0.10, 0.25]}[group]
        for p in ps:
            r = p["m"]["gp_eff"] / (p["m"]["gp_eff"] + 20)
            q = sum(w * zs[k](p["m"][k]) for k, w in zip(keys, wts))
            p["q"] = r * q + (1 - r) * -1.2
    return ps

def target_from_rank(frac, act, res, share):
    if frac <= share:
        i = frac / share
        return act[min(100, int(round(i * 100)))]
    i = (frac - share) / (1 - share)
    return res[min(100, int(round(i * 100)))]

for g in ("F", "D", "G"):
    ps = sorted(qindex(g), key=lambda p: -p["q"])
    act, res, share = dist(g)
    for i, p in enumerate(ps):
        p["ovr"] = target_from_rank(i / max(1, len(ps) - 1), act, res, share)

# players without NHL data: prospects and minor-leaguers, rated by age and draft position
for p in people.values():
    if "ovr" in p or p.get("slot") is None:
        continue
    age = p.get("age") or 20
    base = {17: 28, 18: 30, 19: 33, 20: 36, 21: 38}.get(age, 40)
    d = p.get("draft")
    pick = d["overall"] if d else 250
    base += 10 if pick <= 5 else 7 if pick <= 15 else 4 if pick <= 32 else 2 if pick <= 64 else 0
    p["ovr"] = base

# ---------------------------------------------------------- individual ratings
def overall_sk(r, pos):
    off = 0.3 * r["skating"] + 0.3 * r["passing"] + 0.25 * r["shooting"] + 0.15 * r["physical"]
    de = 0.45 * r["defense"] + 0.25 * r["skating"] + 0.2 * r["physical"] + 0.1 * r["passing"]
    return round(0.55 * de + 0.45 * off) if pos == "D" else round(0.7 * off + 0.3 * de)

def h01(s):
    x = 2166136261
    for ch in s.encode():
        x = ((x ^ ch) * 16777619) & 0xFFFFFFFF
    return x / 4294967296

def noise(pid, k, sd):
    # small deterministic variation for players with no stats
    return (h01(f"{pid}{k}") + h01(f"{pid}{k}#") + h01(f"{pid}{k}!") - 1.5) * 2 * sd

for g in ("F", "D"):
    ps = [p for p in people.values() if grp(p) == g and "ovr" in p]
    withm = [p for p in ps if p.get("m")]
    Z = {k: zfun([p["m"][k] for p in withm]) for k in withm[0]["m"]} if withm else {}
    wz = zfun([p.get("weight") for p in ps if p.get("weight")])
    # faceoff % (shrunk toward 45%) among regular centres
    fo = lambda m: (m["fow"] + 0.45 * 150) / (m["fow"] + m["fol"] + 150)
    zfo = zfun([fo(p["m"]) for p in withm if p.get("pos") == "C"])
    for p in ps:
        L = p["ovr"]
        m = p.get("m")
        isD = g == "D"
        if m:
            r = m["gp_eff"] / (m["gp_eff"] + 20)
            z = lambda k: Z[k](m[k]) * r
            age = p.get("age") or 26
            zs = {
                "shooting": 0.4 * z("g60") + 0.25 * z("ixg60") + 0.2 * z("fin60") + 0.15 * z("sog60"),
                "passing": 0.5 * z("a1_60") + 0.2 * z("a2_60") + 0.3 * z("xgf_rel"),
                "skating": 0.35 * z("cf_rel") + 0.25 * z("pdrawn60") + 0.2 * z("tk60") + 0.2 * max(-1.5, min(1.5, -(age - 26) / 4)),
                "defense": 0.5 * z("xga_rel") + 0.2 * z("tk60") + 0.15 * z("blk60") + 0.15 * z("sh_pg"),
                "physical": 0.7 * z("hits60") + 0.3 * wz(p.get("weight")),
            }
            fo_z = zfo(fo(m)) * min(1, (m["fow"] + m["fol"]) / 400)
            disc_z = -z("pen60")
            end_z = z("toi_pg")
        else:
            zs = {k: noise(p["nid"], k, 0.6) for k in ("shooting", "passing", "skating", "defense", "physical")}
            fo_z, disc_z, end_z = noise(p["nid"], "fo", 0.6), noise(p["nid"], "di", 0.8), noise(p["nid"], "en", 0.6)
        posoff = {"shooting": -8 if isD else 2, "passing": 0, "skating": 0, "defense": 8 if isD else -4, "physical": 4 if isD else -2}
        rt = {k: L + posoff[k] + 9 * v for k, v in zs.items()}
        for _ in range(4):   # shift the five overall ratings so the overall lands on the target
            cur = overall_sk({k: clampR(v) for k, v in rt.items()}, p["pos"])
            d = L - cur
            if d == 0:
                break
            for k in rt:
                rt[k] += d
        rt = {k: clampR(v) for k, v in rt.items()}
        pos = p["pos"]
        rt["faceoffs"] = clampR(L + 4 + 10 * fo_z if pos == "C" else 25 + 5 * fo_z if isD else L - 12 + 8 * fo_z)
        rt["discipline"] = clampR(55 + 12 * disc_z)
        rt["endurance"] = clampR(L + 9 * end_z)
        p["ratings"] = rt

gps = [p for p in people.values() if grp(p) == "G" and "ovr" in p]
gm = [p for p in gps if p.get("m")]
zreb, zgp = zfun([p["m"]["reb"] for p in gm]), zfun([p["m"]["gp_season"] for p in gm])
for p in gps:
    L, m = p["ovr"], p.get("m")
    rz = zreb(m["reb"]) * (m["gp_eff"] / (m["gp_eff"] + 30)) if m else noise(p["nid"], "reb", 0.6)
    rebound = clampR(L + 8 * rz)
    goaltending = clampR((L - 0.2 * rebound) / 0.8)
    endurance = clampR(60 + 10 * (zgp(m["gp_season"]) if m else noise(p["nid"], "en", 0.6)))
    p["ratings"] = {"goaltending": goaltending, "rebound": rebound, "endurance": endurance}

# ------------------------------------------------------------------ potential
for p in people.values():
    if "ovr" not in p:
        continue
    age = p.get("age") or 27
    d = p.get("draft")
    pick = d["overall"] if d else 250
    pickb = 1.6 if pick <= 5 else 1.35 if pick <= 15 else 1.15 if pick <= 32 else 1.0 if pick <= 96 else 0.85
    u = h01(f'{p["nid"]}pot')
    room = (6 + 10 * u if age <= 19 else 4 + 8 * u if age <= 21 else 2 + 5 * u if age <= 23 else 3 * u if age <= 25 else 0) * pickb
    pot = p["ovr"] + room
    # young players' ceilings come mostly from where they were drafted (#1 ~82, #32 ~59, 3rd round ~51)
    if age <= 23 and d:
        pick_pot = 50 + 32 * math.exp(-(pick - 1) / 25) + (u - 0.5) * 8
        blend = 1.0 if age <= 20 else 0.75 if age <= 21 else 0.5 if age <= 22 else 0.3
        pot = max(pot, p["ovr"] + blend * (pick_pot - p["ovr"]))
    p["potential"] = min(95, max(p["ovr"], int(round(pot))))

# --------------------------------------------- match the engine's rating spreads
# The game engine is tuned on the fictional league, where each rating has a known mean and
# spread on active rosters. Rescale each real rating (per forwards / defence / goalies) to
# that mean and spread so goals, save % and the rest stay NHL-like, keeping potential gaps.
def ovr_of(p):
    r = p["ratings"]
    return round(0.8 * r["goaltending"] + 0.2 * r["rebound"]) if p["pos"] == "G" else overall_sk(r, p["pos"])

fr = json.load(open(f"{RAW}/fict_ratings.json"))
for g in ("F", "D", "G"):
    ps = [p for p in people.values() if grp(p) == g and "ratings" in p]
    act = [p for p in ps if p.get("slot") == "active"]
    for k in fr[g]:
        if g == "D" and k == "faceoffs":
            continue
        vals = [p["ratings"][k] for p in act]
        m = mean(vals)
        sd = math.sqrt(mean([(v - m) ** 2 for v in vals])) or 1
        fm, fsd = fr[g][k]
        for p in ps:
            p.setdefault("_gap", p["potential"] - ovr_of(p))
            p["ratings"][k] = clampR(fm + (p["ratings"][k] - m) * fsd / sd)
    for p in ps:
        p["potential"] = min(95, ovr_of(p) + max(0, p.pop("_gap", 0)))

# ---------------------------------------------------------------- tendencies
# How each player chooses to play, from his last three seasons against his position:
# shoot-first from shots per 60, pass-first from the assist share of his points, shot blocking
# from blocks per 60, defensive effort from on-ice expected goals against (vs his team) and
# takeaways. 50 is typical; small samples are pulled toward 50.
def tend_for(group):
    ps = [p for p in people.values() if grp(p) == group and p.get("m") and p["m"]["gp_eff"] >= 10]
    def z(vals):
        m = sum(vals) / len(vals); sd = (sum((v - m) ** 2 for v in vals) / len(vals)) ** 0.5 or 1
        return lambda v: max(-2.5, min(2.5, (v - m) / sd))
    # shooting vs setting up: shots per assist (log), with a little of raw volume for each
    mix = lambda m: math.log((m["sog60"] + 1) / (m["a1_60"] + 0.6 * m["a2_60"] + 0.4))
    zm, zv, za1 = z([mix(p["m"]) for p in ps]), z([p["m"]["sog60"] for p in ps]), z([p["m"]["a1_60"] for p in ps])
    zb, zx, zt = z([p["m"]["blk60"] for p in ps]), z([p["m"]["xga_rel"] for p in ps]), z([p["m"]["tk60"] for p in ps])
    zs = lambda m: 0.55 * zm(mix(m)) + 0.45 * zv(m["sog60"])
    za = lambda m: -0.7 * zm(mix(m)) + 0.3 * za1(m["a1_60"])
    for p in people.values():
        if grp(p) != group or not p.get("m"):
            continue
        m = p["m"]; r = m["gp_eff"] / (m["gp_eff"] + 20)
        c = lambda x: int(round(max(5, min(95, 50 + 18 * r * x))))
        p["tend"] = {"shoot": c(zs(m)), "pass": c(za(m)), "block": c(zb(m["blk60"])),
                     "defense": c(0.7 * zx(m["xga_rel"]) + 0.3 * zt(m["tk60"]))}
for g_ in ("F", "D"):
    tend_for(g_)

# ------------------------------------------------------------------- output
out_players = []
for pid, p in people.items():
    if "ratings" not in p or not p.get("name") or p.get("slot") is None:
        continue
    if p["slot"] == "fa" and (p.get("age") or 30) > 38:
        continue
    if p["slot"] == "prospect" and (p.get("age") or 20) >= 22 and not p.get("contract"):
        continue
    c = p.get("contract")
    rec = {
        "id": f"nhl{pid}", "name": p["name"], "pos": p["pos"], "age": p.get("age") or 25, "birth": p.get("birth"),
        "team": p.get("team"), "slot": p["slot"], "ratings": p["ratings"], "potential": p["potential"],
    }
    if p.get("tend"):
        rec["tend"] = p["tend"]
    if c and p["slot"] != "fa":
        elc = c["salary"] <= 1.2 and (p.get("age") or 30) <= 23
        rec["contract"] = {"salary": c["salary"], "years": max(1, c["years"]), **({"elc": True} if elc else {}), **({"next": c["next"]} if c.get("next") else {})}
    if p.get("draft"):
        d = p["draft"]
        rec["draft"] = {"year": d["year"], "round": d["round"], "pick": d["pick"], "teamId": team_ids.get(d["team"], (d["team"] or "").lower())}
    if p.get("q") is not None:
        rec["q"] = round(p["q"], 3)
    out_players.append(rec)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({"year": LEAGUE_YEAR, "teams": teams, "players": out_players}, open(OUT, "w"), separators=(",", ":"))

# report
by = defaultdict(int)
for r in out_players:
    by[r["slot"]] += 1
print("players", len(out_players), dict(by), "contracts", sum(1 for r in out_players if r.get("contract")))
top = sorted([r for r in out_players if r["slot"] != "fa"], key=lambda r: -(overall_sk(r["ratings"], r["pos"]) if r["pos"] != "G" else round(0.8 * r["ratings"]["goaltending"] + 0.2 * r["ratings"]["rebound"])))
for r in top[:25]:
    o = overall_sk(r["ratings"], r["pos"]) if r["pos"] != "G" else round(0.8 * r["ratings"]["goaltending"] + 0.2 * r["ratings"]["rebound"])
    print(f'{o:3} {r["name"]:24} {r["pos"]:2} {r["team"]} age {r["age"]} pot {r["potential"]} {r.get("contract")}')
