"""Smoke test: проходит основной сценарий кейса через работающий сервер."""

import json
import sys
import time
import urllib.request

BASE = "http://127.0.0.1:8000"
ok_all = True


def call(method, path, body=None, raw=False):
    req = urllib.request.Request(BASE + path, method=method)
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, data, timeout=180) as r:
        b = r.read()
        return b if raw else json.loads(b)


def check(name, cond, extra=""):
    global ok_all
    ok_all &= bool(cond)
    print(("OK  " if cond else "FAIL"), name, extra)


h = call("GET", "/api/health")
check("health", h)
r = call("GET", "/api/shifts/TPA-01/S01")
check("A=88.89", abs(r["availability"] - 0.8889) < 1e-3, r["availability"])
check("P=90", abs(r["performance"] - 0.90) < 1e-3, r["performance"])
check("Q=95", abs(r["quality"] - 0.95) < 1e-3, r["quality"])
check("OEE=76", abs(r["oee"] - 0.76) < 1e-3, r["oee"])
check("1500/1368/132", (r["target_good"], r["good"], r["shortfall"]) == (1500, 1368, 132))
check("max 1800", r["theoretical_max"] == 1800)
check("stop total 50", round(r["stop_min"]) == 50, r["stop_min"])
s = next(x for x in r["stops"] if x["start"][11:16] == "09:40")
check("09:40 = 30 min", round(s["minutes"]) == 30, s["minutes"])
check("AI category set", s["final_category"], s["final_category"])
check("explain tokens", s["model"].get("explain_tokens"))
sid = s["record_id"]
new = "переналадка" if s["final_category"] != "переналадка" else "иное"
call("POST", f"/api/shifts/TPA-01/S01/stops/{sid}/decision", {"category": new, "comment": "smoke"})
r2 = call("GET", "/api/shifts/TPA-01/S01")
m = r2["minutes_by_reason"]
check("30 min moved to new category", round(m.get(new, 0)) >= 30, m)
check("downtime still 50", round(sum(m.values())) == 50, sum(m.values()))
check("OEE still 76", abs(r2["oee"] - 0.76) < 1e-3)
call("DELETE", f"/api/shifts/TPA-01/S01/stops/{sid}/decision")
pdf = call("GET", "/api/shifts/TPA-01/S01/report.pdf", raw=True)
check("PDF", pdf[:4] == b"%PDF", len(pdf))
xl = call("GET", "/api/shifts/TPA-01/S01/report.xlsx", raw=True)
check("XLSX", xl[:2] == b"PK", len(xl))
run = call("POST", "/api/live/start", {"shift": "S01", "speed": 3000})
rid = run.get("run_id") or run.get("id")
time.sleep(10)
st = call("GET", f"/api/live/{rid}")
check("live events arriving", st.get("ready") and st["event_count"] > 0, f"events={st.get('event_count')}")
print("ALL OK" if ok_all else "SOME FAILED")
sys.exit(0 if ok_all else 1)
