"""Download all-time NHL season totals (regular season + playoffs) from the NHL stats API.
Writes one JSON file per (kind, season, gameType) into the output directory. Resumable."""
import json, os, subprocess, sys, time

OUT = sys.argv[1] if len(sys.argv) > 1 else "data/raw/history"
BASE = "https://api.nhle.com/stats/rest/en"
os.makedirs(OUT, exist_ok=True)

def get(url):
    for attempt in range(5):
        try:
            out = subprocess.run(["curl", "-sf", "--max-time", "60", url], capture_output=True, check=True).stdout
            return json.loads(out)
        except Exception:
            time.sleep(2 + attempt * 3)
    raise RuntimeError(url)

seasons = sorted(s["id"] for s in get(f"{BASE}/season")["data"])
kinds = {"skater": "skater/summary", "goalie": "goalie/summary", "team": "team/summary"}
for sid in seasons:
    for kind, path in kinds.items():
        for gt in (2, 3):
            if kind == "team" and gt == 3:
                continue
            fn = f"{OUT}/{kind}_{sid}_{gt}.json"
            if os.path.exists(fn):
                continue
            rows, start = [], 0
            while True:
                # a fixed sort order keeps pages from overlapping (the API's default order isn't stable)
                key = "teamId" if kind == "team" else "playerId"
                url = f"{BASE}/{path}?limit=100&start={start}&sort=%5B%7B%22property%22:%22{key}%22,%22direction%22:%22ASC%22%7D%5D&cayenneExp=seasonId={sid}%20and%20gameTypeId={gt}"
                d = get(url)
                rows += d["data"]
                start += 100
                time.sleep(0.15)
                if start >= d["total"]:
                    break
            json.dump(rows, open(fn, "w"))
    print(sid, flush=True)
print("DONE", flush=True)
