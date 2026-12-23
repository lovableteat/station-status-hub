"""BOM page data of one compare (v0.5.0, spec docs/spec_BOM對照與點零件查料_v15 20.5, stage 2A).

WRITING (cli.write_outputs, once per compare): build() copies what the engine already decided (Result.bom_compare, unchanged) and adds
the raw texts behind it; write() puts bom_snapshot.json + schema.json + manifest.json into static/_review/<run>/lookup/ (first as
lookup.tmp, renamed when complete). The table lookup_runs of the review DB says what a run has: no row = a compare made before v0.5.0.
No judgement is made here and no finding, key, reply, Excel or PDF changes with it.

READING (pages/7_BOM_對照.py): look() gives a code of spec section 4 (D1 .. D6, "" = not possible here) and, when it is usable, the
parsed snapshot. Only bytes whose sha256 the manifest confirms are parsed; the result is kept per run + manifest sha, and a later
redraw only compares size and time of the files. The returned data is shared between readers: never change it.

view() joins the snapshot with the review rows as the CURRENT Rule pool settings show them (rulepool.live_hidden, the same call as
the review page). search() is the search box (F27)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from .checks import passive_cmp
from .checks.bom_compare import KEY_RULES
from .model import natkey
from .values import close

FORMAT = 3                                  # schema of bom_snapshot.json = lookup_runs.lookup_format; 3 = drawing marks for 兩版 BOM 都沒有
LEVEL = "bom"                               # this stage stores the BOM data only; "bom+index" (clickable drawings) comes with stage 2B
FILES = {"bom": ("bom_snapshot.json", "schema.json"), "bom+index": ("bom_snapshot.json", "schema.json", "parts_index.json")}
DIR, TMP, MANIFEST = "lookup", "lookup.tmp", "manifest.json"
DUP_RULE = "BOM_DUP_REFDES"
OK_TAGS = frozenset({"SPEC_SAME", "MPN_SAME"})
NOT_ODD = OK_TAGS | {"NO_BOM"}                # in neither BOM (test points, unstuffed options) is a group of its own, not a fault (spec 20.5)
TAG_ZH = {"SPEC_SAME": "規格相同", "SPEC_DIFF": "規格不同", "RATING_LOWER": "耐壓變低", "MPN_SAME": "MPN 相同", "MPN_CHANGED": "MPN 不同",
          "MPN_SET_CHANGED": "MPN 清單有變", "MPN_SUSPECT": "MPN 疑似不同", "MPN_UNVERIFIED_SIDE": "MPN 相同（一側清單未確認）",
          "SOURCE_CONFLICT": "來源矛盾", "UNKNOWN": "無法判定", "ONLY_A": "只在 A 版 BOM", "ONLY_B": "只在 B 版 BOM", "NO_BOM": "兩版 BOM 都沒有"}
KIND_ZH = {"": "主動件與其他", "res": "電阻", "ind": "電感", "cap": "電容"}
SRC_ZH = {"netlist": "Netlist VALUE", "BOM": "BOM 描述", "BOM spec": "BOM 規格欄", "DSN": "DSN 屬性", "footprint": "Footprint"}
FIELD_ZH = {"value": "值", "size": "尺寸", "rating": "耐壓"}
FIELD_RESULT_ZH = {"differ": "不同", "same": "相同", "open": "換一個來源結果就不同，未判定", "unread": "有一側讀不到，沒有比", "by_mpn": "相同（依 MPN）"}
RATING_RESULT_ZH = {"differ": "B 版較低", "same": "沒有變低"}                   # only a LOWER rating in B counts as a difference
SKIP_ZH = {"size": "這是零件尺寸，不是值", "old": "換料前的舊符號文字，料號已改用 BOM 這一顆"}         # why a text is no value for the engine
ROLE_ZH = {"main": "主料", "alt": "替代料", "maker": "廠商列", "cont": "續列", "spare": "未採用"}


# ------------------------------------------------------------------ writing
def _reads(d, r: str, kind: str, cfg: dict) -> list[dict]:
    """Every text of one side that could speak for value / size / rating, and what it reads as. Same helpers as passive_cmp.spec; the
    field the engine kept is in spec[...]["src"], this list only shows where it came from. A text the engine does not take as a value
    (passive_cmp.no_witness) gives none here either (Codex v0.5.0 P2); skip = why: SKIP_ZH, the page still shows the text with that reason."""
    out = []
    ct, mute = passive_cmp.no_witness(d, r, kind)
    prim = d.primitives.get(d.parts[r].primitive) if r in d.parts else None
    texts = [*passive_cmp._srcs(d, r), *(("DSN", t) for t in passive_cmp._dsn_texts(d, r, cfg, old=False if ct else None)),
             *(("DSN old", t) for t in (passive_cmp._dsn_texts(d, r, cfg, old=True) if ct else ()))]
    if passive_cmp._size(d, r, []):
        texts.insert(0, ("footprint", prim.jedec if prim else ""))
    for src, t in texts:
        unit, num = ("", None) if src == "footprint" else passive_cmp._value(kind, [t])
        volt = passive_cmp._volt([t]) if kind == "cap" and src != "footprint" else None
        skip = ""
        if src in mute and (num is not None or volt):
            skip = "size" if src == "netlist" and passive_cmp.size_code_text(d, r, kind) else "old"
            unit, num, volt = "", None, None
        out.append({"src": "DSN" if src == "DSN old" else src, "text": t, "unit": unit, "num": num,
                    "value": "" if num is None else passive_cmp.fmt(passive_cmp._one(unit, num), False),
                    "size": passive_cmp._size(d, r, []) if src == "footprint" else passive_cmp._size_text([t]), "rating": f"{volt:g}V" if volt else "", "skip": skip})
    return out


def _bom_rows(d) -> dict[str, list[list]]:
    """RefDes -> [[row number, role, row number of the item it belongs to]] in file order: every row of every BOM line that lists the part."""
    out: dict[str, list[list]] = {}
    for it in d.bom_items or []:
        for r in it.refdes:
            out.setdefault(r, []).extend([no, role, it.row] for no, role in it.src)
    for no, refs, _why in (d.bom_raw or {}).get("spare") or []:
        for r in refs:
            out.setdefault(r, []).append([no, "spare", no])
    return {r: sorted(v) for r, v in out.items()}


CAT_ZH = {"mech": "機構件", "tp": "測試點", "power": "電源區", "": "一般零件"}


def part_cat(r: str, power: bool, cfg: dict) -> str:
    """One kind per part for the 兩版 BOM 都沒有 page, only from rules the engine already uses (GPT 2026-12-15 N03), first that fits:
    parts.mechanical_refdes_regex (drc), parts.always_built_prefixes (drc._prefix), compare.power_parts.refdes_regex (bom_compare's
    power_part). No guess from other letters."""
    pc = cfg.get("parts") or {}
    if re.match(pc.get("mechanical_refdes_regex") or r"(?!)", r):
        return "mech"
    m = re.match(r"[A-Za-z_]+", r)
    if (m.group(0).upper() if m else "") in set(pc.get("always_built_prefixes") or ()):
        return "tp"
    return "power" if power else ""


def build(res, rows: list, rows_held: list, run_id: str, name: str) -> dict:
    """The snapshot. res = pipeline.Result; rows + rows_held = the review rows of this compare in 項次 order."""
    bc, cfg = res.bom_compare, res.cfg
    if not bc or not bc.get("parts"):
        raise ValueError("no per-part BOM data in this compare")
    ds = {"A": res.a, "B": res.b}
    all_keys: dict[str, set] = {}
    for f in [*res.findings, *(getattr(res, "held", None) or [])]:
        if f.rule in KEY_RULES:
            for r in f.refdes:
                all_keys.setdefault(r, set()).add(f.key)
    row_keys: dict[str, list] = {}
    dup_keys: dict[str, list] = {}
    for t in [*rows, *rows_held]:
        if t.rule in KEY_RULES or t.rule == DUP_RULE:
            # BOM_DUP_REFDES carries its RefDes in the text only ("R48 listed under <pn> and <pn>", checks/drc.bom_checks)
            for r in [t.title.split(" listed under ")[0]] if t.rule == DUP_RULE else getattr(t, "refdes_all", None) or t.refdes:
                (dup_keys if t.rule == DUP_RULE else row_keys).setdefault(r, []).append(t.key)
    raws = {s: _bom_rows(d) for s, d in ds.items()}
    parts = []
    for rec in bc["parts"]:
        r, kind = rec["refdes"], rec["kind"]
        p = dict(rec)
        p.update(all_finding_keys=sorted(all_keys.get(r, ())), row_keys=list(dict.fromkeys(row_keys.get(r, ()))),
                 dup_keys=list(dict.fromkeys(dup_keys.get(r, ()))), side={}, cat=part_cat(r, rec.get("power_part"), cfg))
        for s, d in ds.items():
            part, it = d.parts.get(r), (d.bom or {}).get(r)
            prim = d.primitives.get(part.primitive) if part else None
            x = {"rows": raws[s].get(r, []), "row": it.row if it else None, "desc": it.desc if it else "", "remark": it.remark if it else "",
                 "stuffed": d.stuffed(r) if part or it else None, "value": (d.value(r) or "") if part else "",
                 "primitive": part.primitive if part else "", "footprint": prim.jedec if prim else "", "dsn": dict(d.dsn_props.get(r) or {}),
                 "dsn_read": r in (d.dsn_props or {}), "ni": r in (d.ni or ())}           # format 3: the engine's own reading (loader, dnp.*)
            if kind:
                x["reads"] = _reads(d, r, kind, cfg)
                x["conflict_rec"] = list(((res.bom_specs.get(r) or {}).get(s) or {}).get("conflict_rec") or [])
            p["side"][s] = x
        if kind:
            p["fields"] = dict((res.bom_specs.get(r) or {}).get("fields") or {})
        parts.append(p)
    sides = {s: dict(bc["sides"][s], bom_file=re.split(r"[\\/]", bc["sides"][s].get("bom_file") or "")[-1], dsn_given=ds[s].dsn_refs is not None,
                     dnp=dnp_of(cfg), sku=ds[s].sku)
             for s in "AB"}
    return {"schema": FORMAT, "run_id": run_id, "compare": name, "generated": str(res.generated), "cross_design": bool(passive_cmp.active(res.a, res.b, cfg)[0]),
            "sides": sides, "populations": bc["populations"], "parts": parts,
            "bom": {s: {"header": (d.bom_raw or {}).get("header") or [], "names": (d.bom_raw or {}).get("names") or {},
                        "rows": {str(k): v for k, v in ((d.bom_raw or {}).get("rows") or {}).items()}} for s, d in ds.items()}}


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def write(dest: Path, snap: dict) -> Path:
    """dest = the run's folder under static/_review/. Everything goes to lookup.tmp first; the folder called lookup only ever exists
    complete. On an error nothing of either is left."""
    tmp, final = Path(dest) / TMP, Path(dest) / DIR
    try:
        for p in (tmp, final):
            if p.exists():
                shutil.rmtree(p)
        tmp.mkdir(parents=True)
        blobs = {"bom_snapshot.json": json.dumps(snap, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                 "schema.json": json.dumps({"schema": FORMAT, "level": LEVEL}).encode("utf-8")}
        for n, b in blobs.items():
            (tmp / n).write_bytes(b)
        man = {"format": FORMAT, "level": LEVEL, "run_id": snap["run_id"], "files": {n: _sha(b) for n, b in blobs.items()},
               "pdfs": {p.name: _sha(p.read_bytes()) for p in sorted(Path(dest).glob("*_clean.pdf"))}}
        (tmp / MANIFEST).write_text(json.dumps(man, ensure_ascii=False), encoding="utf-8")
        for wait in (0.1, 0.3, 1, 2, 0):                  # a scanner may hold a file that was just written
            try:
                os.rename(tmp, final)
                break
            except PermissionError:
                if not wait:
                    raise
                time.sleep(wait)
    except Exception:
        drop(dest)
        raise
    return final


def drop(dest: Path) -> None:
    for n in (TMP, DIR):
        shutil.rmtree(Path(dest) / n, ignore_errors=True)


# ------------------------------------------------------------------ reading
MSG = {"D1": "此比對未保存完整 BOM 資料，重跑後可用", "D2": "查料資料不完整，請重跑比對", "D3": "此比對尚未完成",
       "D4a": "線路圖檔案與比對紀錄不符，請重跑比對", "D4b": "線路圖檔案與查料資料不符，請重跑比對",
       "INPUT": "比對進行中輸入檔被換過，這次的資料不能用，請重新比對"}


@dataclass(frozen=True)
class Look:
    code: str                               # D1 / D2 / D3 / D4a / D4b / INPUT = no table; D6 = usable
    data: dict | None = None
    sha: str = ""                           # sha256 of the manifest: names this exact set of files
    why: str = ""                           # for the log line / tests, never shown as a reason the reader must understand

    @property
    def usable(self) -> bool:
        return self.data is not None

    @property
    def message(self) -> str:
        return "" if self.usable else MSG[self.code]


_LOCK = threading.Lock()
_SHAS: dict[str, tuple[int, int, str]] = {}                 # path -> (size, mtime_ns, sha256)
_DATA: dict[tuple[str, str], dict] = {}                     # (run id, manifest sha) -> parsed snapshot
KEEP = 4


def _file_sha(p: Path) -> str:
    """sha256 of a file, read again only when its size or time changed. OSError when it is not there."""
    st = p.stat()
    with _LOCK:
        hit = _SHAS.get(str(p))
    if hit and hit[:2] == (st.st_size, st.st_mtime_ns):
        return hit[2]
    sha = _sha(p.read_bytes())
    with _LOCK:
        _SHAS[str(p)] = (st.st_size, st.st_mtime_ns, sha)
    return sha


def _matches(p: Path, want: str) -> bool:
    try:
        return bool(want) and _file_sha(p) == want
    except OSError:
        return False


def _recorded_clean(folder: Path) -> dict[str, str]:
    """clean drawing -> sha256 as the dual viewer's own data file recorded it."""
    out = {}
    for f in folder.glob("*.viewer.json"):
        try:
            for s in (json.loads(f.read_bytes()).get("sides") or {}).values():
                n = s.get("pdf")
                if n and s.get("sha256"):
                    out[Path(n).name] = s["sha256"]
        except (OSError, ValueError, AttributeError):
            continue
    return out


def look(folder: Path, run_id: str, status: str, row: dict | None, files: dict[str, str]) -> Look:
    """folder = static/_review/<run>/; status = runs.status; row = review_store.lookup_of(); files = review_store.files_of().
    Order of spec section 4: D3, D1, D4a, D4b, D2, then usable."""
    folder = Path(folder)
    if status == "incomplete":
        return Look("D3")
    if row is None or status == "legacy":
        return Look("D1")
    if status == "invalid_input":
        return Look("INPUT")
    for n, sha in files.items():
        if not _matches(folder / n, sha):
            return Look("D4a", why=f"annotated drawing {n}")
    for n, sha in _recorded_clean(folder).items():
        if not _matches(folder / n, sha):
            return Look("D4a", why=f"clean drawing {n}")
    d = folder / DIR
    try:
        raw = (d / MANIFEST).read_bytes()
        man = json.loads(raw)
        pdfs, want = dict(man["pdfs"]), dict(man["files"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        return Look("D2", why=f"manifest: {type(e).__name__}")
    for n, sha in pdfs.items():
        if not _matches(folder / n, sha):
            return Look("D4b", why=f"clean drawing {n}")
    lvl = row.get("level")
    if row.get("state") != "ok" or row.get("format") != FORMAT or lvl not in FILES or (man.get("format"), man.get("level")) != (FORMAT, lvl) \
            or man.get("run_id") != run_id:
        return Look("D2", why=f"record {row} / manifest {man.get('format')} {man.get('level')}")
    for n in FILES[lvl]:
        if not _matches(d / n, want.get(n, "")):
            return Look("D2", why=n)
    key = (run_id, _sha(raw))
    with _LOCK:
        data = _DATA.get(key)
    if data is None:
        try:
            blob = (d / "bom_snapshot.json").read_bytes()
            if _sha(blob) != want["bom_snapshot.json"] or json.loads((d / "schema.json").read_bytes()).get("schema") != FORMAT:
                return Look("D2", why="schema")
            data = json.loads(blob)
            if data.get("schema") != FORMAT or data.get("run_id") != run_id:
                return Look("D2", why="snapshot")
            _index(data)
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
            return Look("D2", why=f"snapshot: {type(e).__name__}")
        with _LOCK:
            _DATA[key] = data
            while len(_DATA) > KEEP:
                _DATA.pop(next(iter(_DATA)))
    return Look("D6" if lvl == "bom" else "", data, key[1])


def _index(data: dict) -> None:
    """Search texts, made once per snapshot: "_by" RefDes -> part, and per part "_text" (what a text search looks into) + "_num"."""
    data["_by"] = {}
    for p in data["parts"]:
        texts, nums = [p["refdes"]], []
        for s in "AB":
            x, b = p["side"][s], data["bom"][s]
            ix = [b["names"][k] for k in ("pn", "desc", "spec", "mpn", "mfr", "value", "cname") if k in b["names"]]
            for no, _role, _item in x["rows"]:
                cells = b["rows"].get(str(no)) or []
                texts += [cells[i] for i in ix if i < len(cells)]
            texts += [p["company_pn"][s], x["desc"], x["value"], x["dsn"].get("Component_Name", ""), *p["mpn"][s]["strong"], *p["mpn"][s]["weak"]]
            nums += [(q["unit"], q["num"]) for q in x.get("reads", ()) if q["num"] is not None]
        p["_text"] = "\n".join(dict.fromkeys(t.casefold() for t in texts if t))
        p["_num"] = nums
        data["_by"][p["refdes"]] = p


# ------------------------------------------------------------------ what the reader sees
@dataclass(frozen=True)
class Item:
    n: int
    key: str
    rule: str
    title: str
    hidden: str                             # "" or why the current Rule pool settings hide it (rulepool.live_hidden)


@dataclass
class View:
    items: dict[str, list[Item]] = field(default_factory=dict)      # RefDes -> review rows about its BOM / part, 項次 order
    dup: dict[str, list[Item]] = field(default_factory=dict)        # RefDes -> BOM_DUP_REFDES rows
    odd: set = field(default_factory=set)                           # RefDes listed by 異常零件
    no_bom: set = field(default_factory=set)                        # RefDes listed by 兩版 BOM 都沒有; may also be in odd

    def listed(self, r: str, odd: bool, no_bom: bool) -> bool:
        """F26: each flag names a group to list, both = the two together, none = every part. Since 2026-12-15 the BOM page passes
        no_bom=False (its tick box went to the page 兩版 BOM 都沒有, which lists that group by itself)."""
        return not (odd or no_bom) or (odd and r in self.odd) or (no_bom and r in self.no_bom)


def view(data: dict, rows: list[dict], hidden) -> View:
    """rows = review.load(run) (all of them, also the ones hidden now); hidden(row) -> "" or the reason. Same state for the page and the
    export. 異常 = a result other than the same spec / same MPN / in neither BOM, or a related review row (a RefDes on several BOM rows
    included) that the Rule pool settings do not hide; the filters of the review page's own list play no part."""
    by = {}
    for d in rows:
        if d.get("規則") in KEY_RULES or d.get("規則") == DUP_RULE:
            by[d["追蹤 Key"]] = Item(int(d["項次"]), d["追蹤 Key"], d["規則"], d.get("說明 (工具)") or "", hidden(d) or "")
    v = View()
    for p in data["parts"]:
        r = p["refdes"]
        it = sorted((by[k] for k in p["row_keys"] if k in by), key=lambda i: i.n)
        if it:
            v.items[r] = it
        dup = sorted((by[k] for k in p["dup_keys"] if k in by), key=lambda i: i.n)
        if dup:
            v.dup[r] = dup
        if not NOT_ODD.issuperset(p["results"]) or any(not i.hidden for i in (*it, *dup)):      # a RefDes listed twice too
            v.odd.add(r)
        if "NO_BOM" in p["results"]:
            v.no_bom.add(r)
    return v


def stats(data: dict) -> dict:
    """Numbers of the cards (顆 = RefDes) and how many parts carry each result (a part may carry several: never add them up)."""
    tags: dict[str, int] = {}
    for p in data["parts"]:
        for t in p["results"]:
            tags[t] = tags.get(t, 0) + 1
    return {"all": len(data["parts"]), "both": data["populations"]["U_bom"], "ONLY_A": tags.get("ONLY_A", 0), "ONLY_B": tags.get("ONLY_B", 0),
            "NO_BOM": tags.get("NO_BOM", 0), "tags": tags, "active": sum(1 for p in data["parts"] if not p["kind"]),
            "passive": sum(1 for p in data["parts"] if p["kind"])}


def prefix_mix(refs, top: int = 5) -> str:
    """What the parts left out of the list are, by RefDes letters, most first (QA 2026-12-15): 'R 174、C 65、D 54、Q 36、U 19、其他 29'.
    Equal counts by letters; the rest after `top` in one 其他."""
    c = Counter(re.match(r"[A-Za-z]*", str(r)).group(0) or "?" for r in refs)
    items = sorted(c.items(), key=lambda t: (-t[1], t[0]))
    rest = sum(n for _, n in items[top:])
    return "、".join(f"{k} {n}" for k, n in items[:top]) + (f"、其他 {rest}" if rest else "")


# ------------------------------------------------------------------ the 兩版 BOM 都沒有 page (owner 2026-12-15, GPT 無異議 after 3 rounds)
NB_ORDER = ("neither", "one", "no_data", "one_side", "both")                 # list order: what needs a look first
NB_ZH = {"neither": "兩版皆未標不上件", "one": "只有一版標", "no_data": "圖面資料不足", "one_side": "僅一版有此零件", "both": "兩版都標不上件"}
NB_SHORT = {"neither": "兩版皆未標", "one": "只有一版標", "no_data": "圖面資料不足", "one_side": "僅一版有", "both": "兩版都標"}
M_ABSENT, M_NO_DATA, M_NO_MARK, M_BLANK, M_OUT = "本版無此零件", "圖面資料不足", "無不上件標記", "空白", "不在不上件標記設定內"
M_INSTALL = "圖面標上件，兩版 BOM 皆無"                     # P1-2 2026-12-15: an install mark is never shown like N/A
M_OPEN = "有的那版未標不上件"                               # P1-1: 僅一版有此零件 and the side that has it is not marked
INSTALL = ("I", "POP", "MOUNT")                             # values that say "install", of a snapshot from before it kept its own list


def dnp_of(cfg: dict) -> dict:
    """The drawing-mark settings a compare classifies with (stuffing.spec), as the snapshot keeps them per side. Optional=N/A counts as
    installed for the engine, but stays out of "install" here: it is what our template writes on every other part, no statement about this
    one, so the page does not turn it red (P1-2 2026-12-15)."""
    from .stuffing import NI, ON, spec
    sp, own = spec(cfg), (cfg.get("dnp") or {}).get("dsn_install_values")          # dsn_install_values: key of v0.5.1 in a user's own yaml
    ins = [v for m in sp.overrides.values() for v, k in m.items() if k == ON and v != "N/A"] + [v for v, k in sp.values.items() if k == ON]
    out = {"props": [sp.names[p] for p in sp.props], "values": [v for v, k in sp.values.items() if k == NI],
           "install": [str(v) for v in (ins if own is None else own)]}
    if own is None:          # a value that means something in one property only (Optional=I) is no statement in another one (Codex 2026-12-15)
        out["by"] = {p: {v: k for v, k in m.items() if v != "N/A"} for p, m in sp.overrides.items()}
        out["any"] = [v for v, k in sp.values.items() if k == ON]
    return out


def _norm_dnp(d: dict) -> tuple:
    up = lambda xs: tuple(sorted({str(v).strip().upper() for v in xs}))       # noqa: E731
    return up(d.get("props") or ()), up(d.get("values") or ()), up(d.get("install", INSTALL))


def _mark_kind(dnp: dict, prop: str, v: str) -> str:
    """set / install / other / blank of one value, read for ITS property as the engine does (stuffing.Spec.kind). A snapshot from before
    "by" existed knows one list for all properties."""
    from .stuffing import NI, ON
    up = lambda xs: {str(x).strip().upper() for x in xs}                      # noqa: E731
    v = v.strip().upper()
    if not v:
        return "blank"
    if "by" in dnp and (k := (dnp["by"].get(prop.strip().upper()) or {}).get(v)):
        return "set" if k == NI else "install" if k == ON else "other"
    if v in up(dnp["values"]):
        return "set"
    return "install" if v in up(dnp["any"] if "by" in dnp else dnp.get("install", INSTALL)) else "other"


def dnp_changed(then: dict, now: dict) -> bool:
    """True when the drawing-mark settings of now differ from the ones a snapshot was classified with (P1-3). All three are sets, case
    ignored: since v0.5.2 every property is read, so their order says nothing. The SKU of the compare is its own choice, no setting. A
    snapshot made before the install list existed is taken with the default list."""
    return bool(dnp_diff(then, now))


def dnp_line(d: dict, only=None) -> str:
    """'屬性 Optional、POP?；算不上件的值 NI、NOPOP；算上件的值 I、POP、MOUNT'; only = the parts to name (dnp_diff)."""
    j = lambda xs: "、".join(str(x) for x in xs) or "（沒有）"               # noqa: E731
    parts = {"props": f"屬性 {j(d.get('props') or ())}", "values": f"算不上件的值 {j(d.get('values') or ())}",
             "install": f"算上件的值 {j(d.get('install', INSTALL))}"}
    return "；".join(t for k, t in parts.items() if only is None or k in only)


def dnp_diff(then: dict, now: dict) -> list[str]:
    """Which of props / values / install differ (dnp_changed per part)."""
    a, b = _norm_dnp(then), _norm_dnp(now)
    out = [k for k, x, y in zip(("props", "values", "install"), a, b) if x != y]
    if not out and "by" in then and "by" in now and (then["by"], set(then["any"])) != (now["by"], set(now["any"])):
        out = ["install"]
    return out


def nb_class(p: dict) -> str:
    """The one class of a part in neither BOM, in this order: only one netlist has it; a side without its DSN properties; then the ENGINE's
    own drawing reading of the compare (Design.ni, stored as side ni): both / one / neither side marked not installed."""
    if not (p["in_netlist"]["A"] and p["in_netlist"]["B"]):
        return "one_side"
    if not (p["side"]["A"].get("dsn_read") and p["side"]["B"].get("dsn_read")):
        return "no_data"
    return ("neither", "one", "both")[bool(p["side"]["A"].get("ni")) + bool(p["side"]["B"].get("ni"))]


def marks(p: dict, s: str, side: dict) -> list[tuple[str, str]]:
    """What the drawing of side s says about not installing the part: [(text, kind)], kind = state (no property to show), set (a value of
    dnp.dsn_values), install (a value of dnp.dsn_install_values that is not in dnp.dsn_values: the drawing says install, yet neither BOM
    has the part), other (any other value), blank (property there, value empty), note (M_OUT, once, after the other values) or warn
    (M_INSTALL, once, after the install values). The SKU column the compare used comes last (side["sku"], v0.5.2)."""
    if not p["in_netlist"][s]:
        return [(M_ABSENT, "state")]
    x = p["side"][s]
    if not x.get("dsn_read"):
        return [(M_NO_DATA, "state")]
    dsn = x.get("dsn") or {}
    out, at = [], {}
    for k in dsn:                                          # property names: case and outer blanks ignored, as the engine reads them
        at.setdefault(str(k).strip().upper(), k)
    for k in [*side["dnp"]["props"], *([side["sku"]] if side.get("sku") else [])]:
        if k.strip().upper() in at:
            v = str(dsn[at[k.strip().upper()]] or "").strip()
            out.append((f"{k}={v or M_BLANK}", _mark_kind(side["dnp"], k, v)))
    if not out:
        return [(M_NO_MARK, "state")]
    kinds = {k for _t, k in out}
    return out + ([(M_INSTALL, "warn")] if "install" in kinds else []) + ([(M_OUT, "note")] if "other" in kinds else [])


def mark_text(chips: list[tuple[str, str]]) -> str:
    """The same reading as one line (Excel): 'Optional=N/A（不在不上件標記設定內）；POP?=POP（圖面標上件，兩版 BOM 皆無）'."""
    tail = {"other": f"（{M_OUT}）", "install": f"（{M_INSTALL}）"}
    return "；".join(t + tail.get(k, "") for t, k in chips if k not in ("note", "warn"))


def cls_text(x: dict) -> str:
    """The 圖面分類 cell of a row of no_bom_rows: the class, plus M_OPEN for a one-side part whose side is not marked."""
    return NB_ZH[x["cls"]] + (f"（{M_OPEN}）" if x.get("open") else "")


def no_bom_rows(parts: list[dict], sides: dict, odd) -> list[dict]:
    """Every part in neither BOM, whatever a page filters: the page and the Excel sheet both call this (GPT N06). odd = RefDes of
    lookup.view().odd (異常零件 of the BOM page, same definition). Sorted NB_ORDER, then RefDes."""
    rows = []
    for p in parts:
        if "NO_BOM" not in p["results"]:
            continue
        r, c = p["refdes"], nb_class(p)
        side = "A" if p["in_netlist"]["A"] else "B"
        mk = {s: marks(p, s, sides[s]) for s in "AB"}
        rows.append({"refdes": r, "cls": c, "cat": p.get("cat", ""), "marks": mk,
                     "value": {s: p["side"][s]["value"] if p["in_netlist"][s] else "" for s in "AB"}, "odd": r in odd,
                     "other": [t for t in p["results"] if t != "NO_BOM"], "side": side, "part": p,
                     "open": c == "one_side" and not p["side"][side].get("ni"),
                     "install": any(k == "install" for s in "AB" for _t, k in mk[s])})
    rows.sort(key=lambda x: (NB_ORDER.index(x["cls"]), not x["open"], natkey(x["refdes"])))      # P1-1: unmarked one-side parts first
    return rows


def no_bom_counts(rows: list[dict]) -> dict:
    n = Counter(x["cls"] for x in rows)
    return {"all": len(rows), **{c: n.get(c, 0) for c in NB_ORDER}, "odd": sum(x["odd"] for x in rows), "open": sum(x["open"] for x in rows),
            "install": sum(x["install"] for x in rows)}


def prefix(r: str) -> str:
    """Letters in front of the number, as prefix_mix counts them."""
    return re.match(r"[A-Za-z]*", str(r)).group(0) or "?"


def mpns(p: dict, side: str) -> list[str]:
    """Part numbers of one side: the BOM's own, then names that only the drawing carries (marked: they are symbol text, not a BOM entry)."""
    m = p["mpn"][side]
    return [*m["strong"], *(f"{x}（線路圖）" for x in m["weak"] if x not in m["strong"])]


def spec_of(p: dict, side: str, f: str) -> str:
    """Value / size / rating the engine keeps for display; "" when none could be read."""
    v = (((p.get("spec") or {}).get(side) or {}).get(f) or {}).get("v") or ""
    return f"{v:g}V" if isinstance(v, (int, float)) else v


def conflict_text(p: dict, label: dict[str, str]) -> list[str]:
    """One line per disagreement inside one side: two sources of a passive's value / size / rating, or the BOM's part numbers against
    the name on the drawing."""
    if not p["kind"]:
        return [f'{label[s]} 版 MPN：BOM {"、".join(p["mpn"][s]["strong"])}，線路圖 {"、".join(p["mpn"][s]["weak"])}' for s in "AB" if p["mpn"][s]["side_conflict"]]
    return [f'{label[s]} 版{FIELD_ZH[c["field"]]}：{SRC_ZH.get(c["src"], c["src"])} {c["v"]}，{SRC_ZH.get(c["other_src"], c["other_src"])} {c["other"]}'
            for s in "AB" for c in p["side"][s].get("conflict_rec") or ()]


_USED_COLS = ("pn", "desc", "cname", "spec", "mfr", "mpn", "value")
_TREE = re.compile(r"^\|.*?(?:-S-|---)")                     # ERP: '|　|-S-0123-000100' = depth marks before the part number


def raw_rows(data: dict, p: dict, side: str) -> list[dict]:
    """Every row of that side's BOM file that belongs to the part, as the file has it, in file order. used = the row the engine took
    (design.bom). Which column is which comes from the parser (names); "other" = all the remaining columns."""
    x, b = p["side"][side], data["bom"][side]
    nm, head, out = b["names"], b["header"], []
    for no, role, item in x["rows"]:
        cells = b["rows"].get(str(no)) or []
        at = {k: cells[i] for k, i in nm.items() if i < len(cells)}
        desc = [at[k] for k in ("desc", "cname") if at.get(k)]
        maker = [f"{head[nm[k]]}＝{at[k]}" if k != "spec" else at[k] for k in ("spec", "mfr", "mpn", "value") if at.get(k)]
        done = {nm[k] for k in _USED_COLS if k in nm}
        pn = _TREE.sub("", at.get("pn", "")).strip()
        if pn != at.get("pn", "").strip():
            done.discard(nm["pn"])                           # the cell itself stays readable among the other columns
        out.append({"row": no, "role": role, "item": item, "used": no == x["row"], "pn": pn,
                    "desc": "；".join(dict.fromkeys(desc)), "maker": "；".join(maker),
                    "alt": "" if role in ("main", "spare") else f"{ROLE_ZH.get(role, role)}，主料在第 {item} 列", "remark": "未採用" if role == "spare" else x["remark"] if no == x["row"] else "",
                    "other": [(h or f"第 {i + 1} 欄", cells[i]) for i, h in enumerate(head) if i not in done and i < len(cells) and cells[i].strip()]})
    return out


# ------------------------------------------------------------------ search (F27)
_UNIT = re.compile(r"^(\d+(?:\.\d+)?)\s*([pnuµμmkKM]?)(F|H|Ω|Ω|ohm)$", re.I)
_MID = re.compile(r"^(\d+)([RKMrkm])(\d+)$")
_BARE = re.compile(r"^(\d+(?:\.\d+)?)([kKMunpµμUNP])$")
_SI = {"p": 1e-12, "n": 1e-9, "u": 1e-6, "µ": 1e-6, "μ": 1e-6, "m": 1e-3, "": 1.0, "k": 1e3, "M": 1e6}
H_VALUE, H_MID, H_BOTH, H_TEXT = ("依數值比對（單位相同、數值相等）", "此寫法依電阻值判讀", "依數值比對，同時比對文字", "未判讀為數值，依文字比對")


def _si(x: str) -> str:
    """Prefix as written, case ignored except m (milli) / M (mega)."""
    return x if x in ("m", "M") else x.lower()


def parse_query(q: str) -> tuple[str, list[tuple[str, float]], str]:
    """(mode "value" / "both" / "text", [(unit, number)], hint for the reader)."""
    m = _UNIT.match(q)
    if m:
        pre, unit = _si(m.group(2)), m.group(3).lower()
        unit = "F" if unit == "f" else "H" if unit == "h" else "ohm"
        if pre in (("", "k", "m", "M") if unit == "ohm" else ("", "p", "n", "u", "µ", "μ", "m")):
            return "value", [(unit, float(m.group(1)) * _SI[pre])], H_VALUE
    m = _MID.match(q)
    if m:
        pre = {"R": "", "r": ""}.get(m.group(2), _si(m.group(2)))
        return "value", [("ohm", float(f"{m.group(1)}.{m.group(3)}") * _SI[pre])], H_MID
    m = _BARE.match(q)
    if m:
        pre = _si(m.group(2))
        return "both", [("ohm" if pre in ("k", "M") else "F", float(m.group(1)) * _SI[pre])], H_BOTH
    return "text", [], H_TEXT


def search(data: dict, q: str) -> tuple[list[dict], str]:
    """(parts, hint): the exact RefDes first, the rest in natural order. Looks at every part, whatever the page filters."""
    q = (q or "").strip()
    if not q:
        return [], ""
    exact = next((p for r, p in data["_by"].items() if r.casefold() == q.casefold()), None)
    mode, want, hint = ("text", [], "") if exact else parse_query(q)
    t = q.casefold()

    def hit(p: dict) -> bool:
        return (mode != "text" and any(u == w and close(n, v, 1e-6) for w, v in want for u, n in p["_num"])) or (mode != "value" and t in p["_text"])
    out = [p for p in data["parts"] if p is not exact and hit(p)]
    return ([exact] if exact else []) + sorted(out, key=lambda p: natkey(p["refdes"])), hint
