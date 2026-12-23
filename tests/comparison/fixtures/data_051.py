"""Generate desktop truth at test time. The bridge itself runs in a different interpreter."""
import contextlib
from dataclasses import asdict
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

from board_051 import build, inputs

ROOT = Path(__file__).resolve().parents[3]
if len(sys.argv) > 1:
    sys.path.insert(0, str(ROOT / "server"))
    from autocheck_api.engine import Engine
    with contextlib.redirect_stdout(sys.stderr):
        engine = Engine(ROOT / "public/comparison")
        result = engine.run("run", *inputs(Path(sys.argv[1])))
    print(json.dumps(result))
    sys.exit()

sys.path.insert(0, os.environ.get("AUTOCHECK_DESKTOP", str(ROOT / "public/comparison/engine")))
from autocheck import lookup as lk, refdes_group as g, rulepool as rp, downgrade as dg, review_store as rs, review
from autocheck.tracking import TrackRow
from autocheck.config import load_config

with tempfile.TemporaryDirectory() as folder:
    for s in "ab":
        build(Path(folder) / s, s == "b")
    result = json.loads(subprocess.check_output([sys.executable, "-B", __file__, folder]))
data = result["bomLookup"]
info = result["engine051"]
rows = result["rows"] + result["heldRows"]
review_rows = []
for i, x in enumerate(rows, 1):
    r = TrackRow(**{k: v for k, v in x.items() if k in TrackRow.__dataclass_fields__})
    r.refdes_all = x["refdesAll"]
    # As the bridge stores them (_review_rows): a row the compare lowered keeps its tool severity for the live judge.
    r.dg_reason, r.tool_severity = x.get("dgReason", ""), x.get("toolSeverity", r.severity)
    review_rows.append(review.row_dict(r, i, None))
view = lk.view(data, review_rows, lambda d: "")
v = asdict(view)
v.update(odd=sorted(view.odd), no_bom=sorted(view.no_bom))
nb = lk.no_bom_rows(data["parts"], data["sides"], view.odd)
labels = {s: data["sides"][s]["label"] for s in "AB"}
details = [[lk.conflict_text(p, labels), *[[lk.mpns(p, s), lk.raw_rows(data, p, s),
            [lk.spec_of(p, s, k) for k in ("value", "size", "rating")]] for s in "AB"]] for p in data["parts"]]
indexed = json.loads(json.dumps(data))
lk._index(indexed)
searches = {}
for q in ["", "U5", " c1 ", "CTRL", "0R0", "2k2", "2.2k", "1μF", "1000nF", "1u", "10uH", "2MΩ", "2mOhm", "unused", "COUPON"]:
    parts, hint = lk.search(indexed, q)
    searches[q] = [[p["refdes"] for p in parts], hint]
constants = {k: v for k, v in vars(lk).items() if k.endswith("_ZH") or k.startswith(("M_", "H_")) or k in ("NB_SHORT", "NB_ORDER")}
# 0.5.4 reads every drawing mark for its own property (Optional=I installs, POP?=I says nothing) and adds the SKU column of the compare.
dnp_now = lk.dnp_of(load_config())
mark_sides = [dict(dnp=dnp_now, sku="SKU_A"), dict(dnp=dnp_now), dict(dnp={k: dnp_now[k] for k in ("props", "values", "install")})]
mark_parts = [dict(in_netlist=dict(A=True), side=dict(A=dict(dsn_read=True, dsn=props))) for props in [
    {"Optional": "NI"}, {"optional ": "N/A"}, {"Optional": "I"}, {"POP?": "I"}, {"POP?": "pop"}, {"DNP": ""}, {"SKU_A": "NI"},
    {"sku_a": "X1"}, {"Assembly Option": "nostuff", "Optional": "N/A"}, {"Part Number": "P1"}]]
mark_parts.append(dict(in_netlist=dict(A=False), side=dict(A=dict(dsn_read=False, dsn={}))))
mark_cases = dict(sides=mark_sides, parts=mark_parts, marks=[[lk.marks(p, "A", sd) for sd in mark_sides] for p in mark_parts])
bom = dict(view=v, stats=lk.stats(data), details=details, searches=searches, constants=constants, nb=nb, counts=lk.no_bom_counts(nb),
           marks=mark_cases)

group_rows, ds = [], []
for i, refs in enumerate([["R2"], ["R1"], ["R2"], ["R2"], ["R2"], ["R2", "R3"], []], 1):
    r = dict(key="k" + str(i), n=i, severity=["WARN", "ERROR", "INFO"][i % 3], rule="r" + str(i % 2),
             refdes=refs, parent="k2" if i == 5 else "", children=["k5"] if i == 2 else [],
             reply=dict(disp="OK" if i < 3 else "", note="保留" if i == 3 else ""), source="BATCH" if i == 1 else "")
    group_rows.append(r)
    ds.append({"追蹤 Key": r["key"], "項次": i, "RefDes": ", ".join(refs), "父項": r["parent"], "子項": r["children"],
               "嚴重度": r["severity"], "規則": r["rule"], "處置": r["reply"]["disp"], "回覆來源": r["source"], **r["reply"]})
grp = g.groups(ds)
checked, visible = {"k1", "k2", "k3"}, {d["追蹤 Key"] for d in ds[1:]}
fields = dict(disp=" 確認 ", note="說明", owner="")
filled = lambda d: bool(d["處置"])
group = dict(rows=group_rows, grp=grp, layout=g.layout(ds[1:][::-1], grp, {"R2"}),
             parent=g.parent_info("R2", grp, {d["追蹤 Key"]: d for d in ds}, visible, filled),
             tri=g.tri(grp["R2"], checked), toggle=sorted(g.toggle_group(grp["R2"], checked)),
             prune=sorted(g.prune(checked, visible)), source=list(map(g.source_zh, ds)), summary=g.summary(ds, filled),
             fields=fields, plan=[g.plan(ds, fields, flag) for flag in [False, True]])

cfg = load_config()
profile = rp.new_profile("比對設定", ["PART_ADDED"])
profiles = [None, profile, rp.new_profile("電源", options=dict(include_power=True, power_net_review=False))]
snap = info["downgradeSnapshot"]
cases = []
for rule, refs, full in [("PART_ADDED", ["TP101"], []), ("PART_ADDED", ["X101", "TP101"], []),
                         ("PART_ADDED", ["PR10"], []), ("PIN_MOVED", ["PU1"], []), ("NET_RENAMED", ["TP101"], []),
                         ("NET_RENAMED", ["TP101"], ["TP101", "U1"]), ("GROUND_ISLAND", ["TP101"] * 8, []),
                         ("BOM_DUP_REFDES", ["X101"], []), ("PIN_MOVED", ["X101"], [])]:
    d = {"規則": rule, "RefDes": ", ".join(refs), "判定位置號": full, "嚴重度": "WARN"}
    rows.append(dict(rule=rule, severity="WARN", refdes=refs, refdesAll=full))
    review_rows.append(d)
for p in profiles:
    for live in (snap, None):
        # 0.5.4: the Power switches and the protected Power scope act on stored rows too; None = as the compare had them.
        for tp, cp, power, scope in [(False, False, None, None), (True, True, None, None), (False, True, None, None),
                                     (True, True, (True, True), None), (False, True, (False, True), "custom"),
                                     (True, True, (True, False), "default"), (True, True, (False, False), None)]:
            judge = dg.LiveJudge(live, tp, cp, cfg, rp.PROTECTED_RULES, power, scope)
            switches = dict(tp_review=tp, coupon_review=cp, **({"power": list(power)} if power else {}), **({"scope": scope} if scope else {}))
            cases.append(dict(profile=p, snapshot=live, switches=switches,
                              results=[[rp.live_hidden(d, p, cfg, dict(live or {}, rule_pool=info["rulePool"])), judge(d)] for d in review_rows]))

con = sqlite3.connect(":memory:")
con.executescript("""
CREATE TABLE replies(scope_id,key,fp,rev,disp,owner,target_rev,note);
CREATE TABLE run_rows(run_id,key,fp,data);
CREATE TABLE scopes(scope_id,state);
CREATE TABLE runs(run_id,scope_id);
""")
previous = rows[:4]
current = [*previous[:2], dict(previous[2], fingerprint="new")]
for row in previous:
    con.execute("INSERT INTO replies VALUES('old',?,?,1,'OK','','','')", (row["key"], row["fingerprint"]))
for row in current:
    # 0.5.4 reads run_rows.data for rows stored in both states of a switch; the site stores none of those.
    con.execute("INSERT INTO run_rows VALUES('new',?,?,'{}')", (row["key"], row["fingerprint"]))
preview = rs._preview(con, "new", "old")
del preview["token"]
m = info["manifest"]
empty = dict(a=dict(files={}), b=dict(files={}))
scope = dict(previous=previous, current=current, preview=preview,
             same=[rs.same_input(m, m), rs.same_input(m, empty), rs.same_input(empty, empty)],
             overlap=[rs.jaccard(*info["refdes"].values()), rs.jaccard([], [])])
marks_live = [[r, t, dg.live_mark(r, t)] for r in ("", "TP", "Coupon", "Power") for t in ("ERROR", "WARN", "INFO")]
print(json.dumps(dict(result=result, bom=bom, group=group, cases=cases, rows=rows, defaults=rp.OPTIONS_DEFAULT, marks_live=marks_live,
                      profile=profile, sha=rp.content_sha(profile), scope=scope), ensure_ascii=False))
