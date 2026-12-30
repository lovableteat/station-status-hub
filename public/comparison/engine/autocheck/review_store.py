"""RD replies, second structure (review/review_v2.db): a reply belongs to a SCOPE (one board's line of review), a finding key and the
engineering content of that finding, never to a compare name. Stdlib only.

Why (QA audit 2026-12-09, spec QD01..QD08): replies keyed by (compare name, key) showed the replies of one board on another board
compared under the same labels (F1), and a compare run again under an open page replaced its rows (F2).

scope  one board's line of review; replies live here. state normal | pending (the user must say which review this run continues;
       nothing can be stored meanwhile) | unconfirmed (came from the old file: nobody knows which board its replies were typed for)
       | merged (an emptied pending scope, kept as a record).
run    one compare. Its rows, its drawings and its tracker are its own and never change afterwards. status complete | incomplete
       | invalid_input (an input file changed while the compare ran: no replies, compare again) | legacy.
reply  key (scope, key, fingerprint) with a revision: a save states the revision it started from and is refused when the reply has
       moved on (two tabs). The reply of a row = the one with the row's own fingerprint; the others of the same key are history.

Nothing is ever deleted here: no reply row, no history line, no run.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import re
import socket
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path

SCHEMA_VERSION = 2
FP_VERSION = 1
REPLY_FIELDS = ["處置", "負責人", "預計版次", "備註"]
DATE_FIELD = "填寫日期"
_SQL = {"處置": "disp", "負責人": "owner", "預計版次": "target_rev", "備註": "note"}
_RCOLS = ", ".join(_SQL[f] for f in REPLY_FIELDS)
# what makes a finding the same engineering statement (fixed order; never the row number, a page, a box, a time or the Chinese wording)
FP_FIELDS = ("規則", "追蹤 Key", "嚴重度", "狀態", "RefDes", "Pin", "Net", "說明原文", "細節原文")
FP_FIELDS_OLD = ("規則", "追蹤 Key", "嚴重度", "狀態", "RefDes", "Pin", "Net", "說明 (工具)", "細節 (工具)")   # rows stored before 2026-12-03
REVIEW_DIR = "_review"            # static/_review/<run id>/: the drawings of one run. No compare or single-board tag can be this name.

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scopes (
    scope_id TEXT PRIMARY KEY, name TEXT NOT NULL, a_label TEXT NOT NULL DEFAULT '', b_label TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL CHECK (state IN ('normal', 'pending', 'unconfirmed', 'merged')),
    created TEXT NOT NULL, last_key TEXT NOT NULL DEFAULT '', merged_into TEXT NOT NULL DEFAULT '',
    board_confirmed TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), created TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('complete', 'incomplete', 'invalid_input', 'legacy')),
    manifest TEXT NOT NULL DEFAULT '{}', refdes_a TEXT NOT NULL DEFAULT '[]', refdes_b TEXT NOT NULL DEFAULT '[]',
    pdf_url TEXT NOT NULL DEFAULT '', pdf_url_a TEXT NOT NULL DEFAULT '', files TEXT NOT NULL DEFAULT '{}',
    pdf_state TEXT NOT NULL DEFAULT '', xlsx_name TEXT NOT NULL DEFAULT '', xlsx BLOB, xlsx_sha TEXT NOT NULL DEFAULT '',
    app_build TEXT NOT NULL DEFAULT '', snapshot TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS runs_scope ON runs(scope_id, created);
CREATE TABLE IF NOT EXISTS run_rows (
    run_id TEXT NOT NULL REFERENCES runs(run_id), key TEXT NOT NULL, n INTEGER NOT NULL, fp TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (run_id, key)
);
CREATE TABLE IF NOT EXISTS replies (
    scope_id TEXT NOT NULL REFERENCES scopes(scope_id), key TEXT NOT NULL, fp TEXT NOT NULL,
    disp TEXT NOT NULL DEFAULT '', owner TEXT NOT NULL DEFAULT '', target_rev TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    filled TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 1),
    last_run_id TEXT NOT NULL DEFAULT '', legacy TEXT NOT NULL DEFAULT '' CHECK (legacy IN ('', 'unconfirmed', 'confirmed')),
    reply_source TEXT NOT NULL DEFAULT 'INDIVIDUAL', batch_id TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (scope_id, key, fp)
);
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, scope_id TEXT NOT NULL, key TEXT NOT NULL, fp TEXT NOT NULL, run_id TEXT NOT NULL DEFAULT '',
    field TEXT NOT NULL, old TEXT NOT NULL DEFAULT '', new TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL, via TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS lookup_runs (
    run_id TEXT PRIMARY KEY REFERENCES runs(run_id), lookup_format INTEGER NOT NULL, lookup_level TEXT NOT NULL, state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}',
    host TEXT NOT NULL DEFAULT ''
);
"""


class Refused(Exception):
    """A request that must not be carried out as asked; .code says why (the page turns it into a sentence)."""

    def __init__(self, code: str, **info):
        super().__init__(code)
        self.code, self.info = code, info


def _now() -> str:
    return _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:23]


def host() -> str:
    """Where a change came from. A computer name, not a person: there is no login."""
    try:
        return socket.gethostname()
    except Exception:  # noqa: BLE001
        return ""


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _canon(x) -> str:
    return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


@contextmanager
def _db(path: Path, write: bool = False):
    """One connection, one transaction: commit at the end, roll back on any exception. write = take the write lock at once, so that
    what the transaction read is still true when it writes."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(path), timeout=15, isolation_level=None)
    try:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA foreign_keys=ON")
        con.executescript(_SCHEMA)
        if "snapshot" not in {r[1] for r in con.execute("PRAGMA table_info(runs)")}:    # file made before 2026-12-10: add only
            con.execute("ALTER TABLE runs ADD COLUMN snapshot TEXT NOT NULL DEFAULT '{}'")
        _rcols = {r[1] for r in con.execute("PRAGMA table_info(replies)")}
        if "reply_source" not in _rcols:                       # file made before 2026-12-10 batch reply: add only, old replies = INDIVIDUAL
            con.execute("ALTER TABLE replies ADD COLUMN reply_source TEXT NOT NULL DEFAULT 'INDIVIDUAL'")
        if "batch_id" not in _rcols:
            con.execute("ALTER TABLE replies ADD COLUMN batch_id TEXT NOT NULL DEFAULT ''")
        con.execute("INSERT OR IGNORE INTO meta(k, v) VALUES ('schema', ?)", (str(SCHEMA_VERSION),))
        con.execute("INSERT OR IGNORE INTO meta(k, v) VALUES ('fp', ?)", (str(FP_VERSION),))
        con.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield con
        except BaseException:
            con.execute("ROLLBACK")
            raise
        else:
            con.execute("COMMIT")
    finally:
        con.close()


# ------------------------------------------------------------------ fingerprint, input manifest
# Four rules are reported per GROUP (grouping.py): every row of the group carries the group's title, which holds the page and the
# number of members ("p9 HOTSWAP: 11 symbol/value change(s)", "14 x 16 V MLCC on 12 V ..."). Another part joining the group must not
# make this part a new finding, so that part of the title is left out; what the title says about THIS part stays (direction, voltages).
_GROUP_TITLE = {"STUFF_CHANGED": re.compile(r"^p\S* .*: \d+ (?=part\(s\) )", re.S), "PART_SYMBOL_CHANGED": re.compile(r"^p\S* .*: \d+ (?=symbol/value )", re.S),
                "MLCC_DERATING": re.compile(r"^\d+ x (?=[\d.]+ V MLCC )"), "NON_MLCC_RATIO": re.compile(r"^\d+ x (?=non-MLCC )")}


def _fp_title(rule: str, title: str) -> str:
    """The title as far as it speaks about one finding. ONLY for the four rule ids above and only their own title shape (GPT review
    2026-12-09: never a general 'drop the numbers'); a title of another shape, or any other rule, is taken as written. Changing
    this table changes fingerprints: raise FP_VERSION with it."""
    rx = _GROUP_TITLE.get(rule)
    return rx.sub("", title or "", count=1) if rx else (title or "")


RULEFILE_RECORD = "規則檔紀錄"                     # v0.6.0: on a row of a rule-file rule (review.row_dict)
_RF_FIELDS = ("rule", "key", "dict", "settings", "cond", "hash", "state", "reason", "sub")


def fingerprint(d: dict) -> str:
    """The engineering content of one row. A row stored before the tool kept its own text apart from the display wording gets an
    old-style fingerprint ("v0:"), which never equals a new one: such a reply has to be confirmed again on a new run."""
    rf = d.get(RULEFILE_RECORD)
    if isinstance(rf, dict):
        # v0.6.0 (contract D24a, spec 5.5): a reply to a rule-file result is kept exactly when the dictionary version, the settings
        # hash, the judging condition, the object hash, the state and (whole part) the reason are the same. Measured values and the
        # wording are NOT part of it: they may move and the reply stays (shown side by side), which the text fields would not allow.
        return "rf1:" + _sha(_canon([rf.get(f) for f in _RF_FIELDS]).encode("utf-8"))
    old = d.get("說明原文") is None and d.get("細節原文") is None
    dg = d.get("比對時降級")
    if isinstance(dg, dict) and dg.get("原嚴重度"):   # 2026-12-11: a compare-time downgrade is not a new engineering statement
        d = dict(d, **{"嚴重度": dg["原嚴重度"], "細節原文": dg.get("原細節原文", d.get("細節原文"))})
    fields = FP_FIELDS_OLD if old else FP_FIELDS
    body = [("" if d.get(f) is None else str(d.get(f))) for f in fields]
    body[7] = _fp_title(body[0], body[7])
    return f"v{0 if old else FP_VERSION}:" + _sha(_canon(body).encode("utf-8"))


def orphan_fp(scope_or_name: str, key: str) -> str:
    """Fingerprint of an old reply whose finding is not among the rows any more: its own value, never empty."""
    return "orphan:" + _sha(f"{scope_or_name}\n{key}".encode("utf-8"))[:40]


def norm_path(p) -> str:
    """One spelling per folder: absolute, back slashes, no trailing one, lower case (Windows). A mapped drive and its UNC path stay
    two paths: the price is one extra question."""
    if not p:
        return ""
    s = os.path.normpath(os.path.abspath(str(p))).replace("/", "\\").rstrip("\\")
    return s.lower()


def file_entry(path) -> dict:
    """name / size / sha256 of one input file, read once."""
    p = Path(path)
    h, n = hashlib.sha256(), 0
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
            n += len(chunk)
    return {"name": p.name.lower(), "size": n, "sha256": h.hexdigest()}


def manifest(files_a: dict | None, files_b: dict | None, dir_a="", dir_b="") -> dict:
    """What a compare was fed. files_x = role -> path as the loader found them (None values skipped). To be taken BEFORE the engine
    reads and again after it: changed() between the two = the run is not valid."""
    def side(files, d):
        ent = {}
        for role, p in sorted((files or {}).items()):
            if p:
                ent[str(role)] = file_entry(p)
        return {"dir": norm_path(d), "files": ent}
    return {"a": side(files_a, dir_a), "b": side(files_b, dir_b)}


def changed(before: dict, after: dict) -> list[str]:
    """Inputs that are not the same file any more, as 'a/bom' ... ([] = same)."""
    out = []
    for s in ("a", "b"):
        fa, fb = (before.get(s) or {}).get("files") or {}, (after.get(s) or {}).get("files") or {}
        out += [f"{s}/{r}" for r in sorted(set(fa) | set(fb)) if fa.get(r) != fb.get(r)]
    return out


def same_input(m1: dict, m2: dict) -> bool:
    """Same folders AND the same bytes in every input file, both sides. Two empty manifests are never the same input."""
    if not any(((m.get(s) or {}).get("files")) for m in (m1, m2) for s in ("a", "b")):
        return False
    return _canon(m1) == _canon(m2)


def jaccard(x, y) -> float | None:
    a, b = set(x or ()), set(y or ())
    return None if not a or not b else len(a & b) / len(a | b)


# ------------------------------------------------------------------ a compare arrives
def _latest(con, scope_id: str):
    return con.execute("SELECT run_id, manifest, refdes_a, refdes_b, created FROM runs WHERE scope_id=? AND status IN ('complete', 'legacy') "
                       "ORDER BY created DESC, rowid DESC LIMIT 1", (scope_id,)).fetchone()


def register_run(db: Path, name: str, a_label: str, b_label: str, rows: list[dict], man: dict, *, input_changed: list[str] | None = None,
                 refdes_a=(), refdes_b=(), app_build: str = "", run_id: str | None = None, snapshot: dict | None = None,
                 lookup: tuple[int, str] | None = None) -> dict:
    """Store one compare as a new run (status incomplete until finish_run) and say where it belongs:
    identical input to the newest run of exactly ONE normal scope of that name -> that scope;
    no scope of that name at all -> a new normal scope (nothing to continue, nothing to ask);
    anything else -> a pending scope: the review page has to ask (one question per input: the same input compared again while
    the question is open joins that pending scope).
    input_changed (files that changed while the compare ran) -> the run is invalid_input in a pending scope that can never be resolved.
    rows = review.row_dict dicts in 項次 order. Returns {run_id, scope_id, state, reason}.
    snapshot = settings this run was made with, one named section each ("rule_pool" = Result.coverage["RULE_POOL"]; a missing
    section = that feature did nothing). Written once, never changed, and NEVER part of the manifest: settings are not input.
    lookup = (format, level) of the BOM page data this compare is going to write (lookup.py): state 'pending' until set_lookup_state()."""
    run_id = run_id or uuid.uuid4().hex
    with _db(db, write=True) as con:
        same_name = con.execute("SELECT scope_id, state FROM scopes WHERE name=? AND state IN ('normal', 'unconfirmed')", (name,)).fetchall()
        match = []
        if not input_changed:
            for sid, state in same_name:
                last = _latest(con, sid)
                if state == "normal" and last and same_input(json.loads(last[1]), man):
                    match.append(sid)
        # the same input compared again while the question is still open: the same question, not a second one
        waiting = [] if input_changed else [sid for (sid,) in con.execute("SELECT scope_id FROM scopes WHERE name=? AND state='pending'", (name,)).fetchall()
                                            if (last := _latest(con, sid)) and same_input(json.loads(last[1]), man)]
        if input_changed:
            scope_id, state, reason = uuid.uuid4().hex, "pending", "input_changed"
        elif len(match) == 1:
            scope_id, state, reason = match[0], "normal", "same_input"
        elif not match and waiting:
            scope_id, state, reason = waiting[0], "pending", "same_pending"
        elif not same_name:
            scope_id, state, reason = uuid.uuid4().hex, "normal", "first"
        else:
            scope_id, state, reason = uuid.uuid4().hex, "pending", "several_same" if len(match) > 1 else "input_differs"
        if reason not in ("same_input", "same_pending"):
            con.execute("INSERT INTO scopes(scope_id, name, a_label, b_label, state, created) VALUES (?,?,?,?,?,?)",
                        (scope_id, name, a_label, b_label, state, _now()))
        con.execute("INSERT INTO runs(run_id, scope_id, created, status, manifest, refdes_a, refdes_b, app_build, snapshot) VALUES (?,?,?,?,?,?,?,?,?)",
                    (run_id, scope_id, _now(), "invalid_input" if input_changed else "incomplete", _canon(man),
                     _canon(sorted(set(refdes_a))), _canon(sorted(set(refdes_b))), app_build, _canon(snapshot or {})))
        if lookup:
            con.execute("INSERT INTO lookup_runs(run_id, lookup_format, lookup_level, state) VALUES (?,?,?,'pending')", (run_id, *lookup))
        con.executemany("INSERT INTO run_rows(run_id, key, n, fp, data) VALUES (?,?,?,?,?)",
                        [(run_id, d["追蹤 Key"], n, fingerprint(d), json.dumps(d, ensure_ascii=False)) for n, d in enumerate(rows, 1)])
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)",
                    (_now(), "run", _canon({"run": run_id, "scope": scope_id, "state": state, "reason": reason,
                                            "changed": input_changed or []}), host()))
    return {"run_id": run_id, "scope_id": scope_id, "state": state, "reason": reason}


def finish_run(db: Path, run_id: str, pdf_url: str = "", pdf_url_a: str = "", files: dict | None = None,
               xlsx_name: str = "", xlsx: bytes | None = None) -> None:
    """The run's own files are written: remember them with their sha256 (files = path -> sha256, or name -> sha256) and only now call
    the run complete. A run that never gets here stays incomplete and shows no drawing. An invalid_input run stays invalid."""
    with _db(db, write=True) as con:
        cur = con.execute("UPDATE runs SET status=CASE status WHEN 'incomplete' THEN 'complete' ELSE status END, pdf_url=?, pdf_url_a=?, "
                          "files=?, pdf_state=?, xlsx_name=?, xlsx=?, xlsx_sha=? WHERE run_id=? AND status IN ('incomplete', 'invalid_input')",
                          (pdf_url or "", pdf_url_a or "", _canon(files or {}), "ok" if pdf_url else "none", xlsx_name or "",
                           xlsx, _sha(xlsx) if xlsx else "", run_id))
        if cur.rowcount != 1:
            raise Refused("run_not_open", run=run_id)


def set_lookup_state(db: Path, run_id: str, state: str) -> None:
    """'ok' = the BOM page data of the run is in place, 'failed' = this compare has none (its row stays: not an old run)."""
    with _db(db, write=True) as con:
        con.execute("UPDATE lookup_runs SET state=? WHERE run_id=?", (state, run_id))


def lookup_of(db: Path, run_id: str) -> dict | None:
    """{format, level, state} of the run's BOM page data; None = the compare was made before v0.5.0 (nothing was ever stored)."""
    with _db(db) as con:
        r = con.execute("SELECT lookup_format, lookup_level, state FROM lookup_runs WHERE run_id=?", (run_id,)).fetchone()
    return {"format": r[0], "level": r[1], "state": r[2]} if r else None


def files_of(db: Path, run_id: str) -> dict[str, str]:
    """file name -> sha256 of the drawings the run published."""
    with _db(db) as con:
        r = con.execute("SELECT files FROM runs WHERE run_id=?", (run_id,)).fetchone()
    return json.loads(r[0]) if r else {}


def file_ok(db: Path, run_id: str, name: str, path) -> bool:
    """Is the file on disk still the one this run published? To be asked before a drawing is shown. False also when unknown."""
    with _db(db) as con:
        r = con.execute("SELECT files, status FROM runs WHERE run_id=?", (run_id,)).fetchone()
    want = (json.loads(r[0]) if r else {}).get(name)
    try:
        return bool(want) and r[1] in ("complete", "legacy") and file_entry(path)["sha256"] == want
    except OSError:
        return False


# ------------------------------------------------------------------ reading
def scopes(db: Path) -> list[dict]:
    """Every scope that is not a merged leftover, newest run first, with its newest run."""
    if not Path(db).exists():
        return []
    out = []
    with _db(db) as con:
        for sid, name, a, b, state, created, bc in con.execute(
                "SELECT scope_id, name, a_label, b_label, state, created, board_confirmed FROM scopes WHERE state != 'merged'").fetchall():
            runs_ = con.execute("SELECT run_id, created, status, manifest FROM runs WHERE scope_id=? ORDER BY created DESC, rowid DESC",
                                (sid,)).fetchall()
            if not runs_:
                continue
            m = json.loads(runs_[0][3])
            out.append({"scope_id": sid, "name": name, "a_label": a, "b_label": b, "state": state, "created": created,
                        "board_confirmed": bc, "run_id": runs_[0][0], "updated": runs_[0][1], "status": runs_[0][2],
                        "dir_a": (m.get("a") or {}).get("dir", ""), "dir_b": (m.get("b") or {}).get("dir", ""),
                        "runs": [r[0] for r in runs_]})
    return sorted(out, key=lambda s: s["updated"], reverse=True)


def run_info(db: Path, run_id: str) -> dict | None:
    with _db(db) as con:
        r = con.execute("SELECT r.run_id, r.scope_id, r.created, r.status, r.pdf_url, r.pdf_url_a, r.pdf_state, r.xlsx_name, s.state, s.name, "
                        "s.a_label, s.b_label, r.manifest, r.snapshot FROM runs r JOIN scopes s USING (scope_id) WHERE r.run_id=?", (run_id,)).fetchone()
    if not r:
        return None
    d = dict(zip(["run_id", "scope_id", "updated", "status", "pdf_url", "pdf_url_a", "pdf_state", "xlsx_name", "state", "name",
                  "a_label", "b_label"], r))
    d["manifest"] = json.loads(r[12])
    d["snapshot"] = json.loads(r[13] or "{}")
    return d


def newest_run(db: Path, scope_id: str) -> str | None:
    with _db(db) as con:
        r = con.execute("SELECT run_id FROM runs WHERE scope_id=? ORDER BY created DESC, rowid DESC LIMIT 1", (scope_id,)).fetchone()
    return r[0] if r else None


def load(db: Path, run_id: str) -> list[dict]:
    """Rows of ONE run in 項次 order with the reply that belongs to each: the one of the run's scope with the row's own fingerprint.
    Added per row: 指紋, 版次 (0 = no reply yet), 舊回覆 ('unconfirmed' = typed before the upgrade and not confirmed: shown, never
    counted as filled), 歷史 = replies of the same key for another engineering content (newest first, never filled into the form)."""
    with _db(db) as con:
        r = con.execute("SELECT scope_id FROM runs WHERE run_id=?", (run_id,)).fetchone()
        if not r:
            return []
        sid = r[0]
        rows = con.execute("SELECT key, fp, data FROM run_rows WHERE run_id=? ORDER BY n", (run_id,)).fetchall()
        rep: dict[str, list] = {}
        for k, fp, *rest in con.execute(f"SELECT key, fp, {_RCOLS}, filled, rev, legacy, updated, reply_source, batch_id, last_run_id "
                                        "FROM replies WHERE scope_id=?", (sid,)):
            rep.setdefault(k, []).append((fp, rest))
        then = _severity_then(con, {(v[10], k) for k, vs in rep.items() for _, v in vs if v[10]} if rep else set(), run_id)
    out = []
    for key, fp, data in rows:
        d = json.loads(data)
        d.update(_reply_of(rep.get(key, []), fp))
        for h in d["歷史"]:                         # v0.5.5: the severity the finding had when that reply was typed (livestate.raised)
            h["當時"] = then.get((h.pop("比對"), key))
        if RULEFILE_RECORD in d and d["版次"]:      # v0.6.0: the kept reply of a rule-file row, and the result it was typed for
            at = next((v[10] for f, v in rep.get(key, []) if f == fp), None)
            if at and at != run_id:
                d["回覆當時"] = then.get((at, key))
        fp2 = (d.get(BOTH) or {}).get("指紋")
        if fp2:                                   # v0.5.2 livestate.py: the same finding with a switch the other way has a reply of its own
            d["另一回覆"] = _reply_of(rep.get(key, []), fp2)
            for h in d["另一回覆"]["歷史"]:
                h["當時"] = then.get((h.pop("比對"), key))
        out.append(d)
    return out


BOTH = "另一狀態"                                  # = livestate.BOTH (no import: this module stands alone)


def _severity_then(con, asked: set[tuple[str, str]], now: str) -> dict:
    """(run, key) -> {"嚴重度", "比對時降級"} of that row in that compare."""
    out = {}
    for r in sorted({r for r, _ in asked if r != now}):
        keys = sorted(k for q, k in asked if q == r)
        for i in range(0, len(keys), 500):
            part = keys[i:i + 500]
            for k, data in con.execute(f"SELECT key, data FROM run_rows WHERE run_id=? AND key IN ({','.join('?' * len(part))})", (r, *part)):
                d = json.loads(data)
                out[r, k] = {f: d.get(f) for f in ("嚴重度", "比對時降級")}
                if RULEFILE_RECORD in d:           # v0.6.0: what that compare stored with the result the reply answered
                    out[r, k][RULEFILE_RECORD] = d[RULEFILE_RECORD]
    return out


def _reply_of(reps: list, fp: str) -> dict:
    """The reply columns of one finding in one content (fp) out of every stored reply of its key."""
    mine = next((v for f, v in reps if f == fp), None)
    d = {f: (mine[i] if mine else "") or "" for i, f in enumerate(REPLY_FIELDS)}
    d[DATE_FIELD] = (mine[4] if mine else "") or ""
    d["指紋"], d["版次"], d["舊回覆"] = fp, (mine[5] if mine else 0), (mine[6] if mine else "")
    d["回覆來源"], d["批次編號"] = ((mine[8] or "INDIVIDUAL"), (mine[9] or "")) if mine else ("", "")
    d["歷史"] = [dict(zip(REPLY_FIELDS + [DATE_FIELD, "版次", "舊回覆", "更新"], v), 指紋=f, 比對=v[10])
               for f, v in sorted(reps, key=lambda x: x[1][7], reverse=True) if f != fp and any(v[:4])]
    return d


def _fps(con, run_id: str, key: str | None = None) -> dict[str, set[str]]:
    """key -> the fingerprints a reply to that row may carry: the one of the compare and, for a row stored in both states of a switch
    (livestate.py), the one of the other state. Nothing else is ever accepted."""
    out = {}
    for k, fp, data in con.execute(f"SELECT key, fp, CASE WHEN instr(data, '\"{BOTH}\"') > 0 THEN data END FROM run_rows WHERE run_id=?"
                                   + (" AND key=?" if key is not None else ""), (run_id,) if key is None else (run_id, key)):
        two = (json.loads(data).get(BOTH) or {}).get("指紋") if data else None
        out[k] = {fp, two} if two else {fp}
    return out


def counts_as_filled(d: dict) -> bool:
    return bool(d.get("處置")) and d.get("舊回覆") != "unconfirmed"


def history(db: Path, scope_id: str, limit: int = 200) -> list[dict]:
    with _db(db) as con:
        cur = con.execute("SELECT at, key, field, old, new, via, host FROM history WHERE scope_id=? ORDER BY id DESC LIMIT ?", (scope_id, limit))
        return [dict(zip(["時間", "追蹤 Key", "欄位", "原值", "新值", "途徑", "電腦"], r)) for r in cur.fetchall()]


# ------------------------------------------------------------------ the one way to store a reply
def save(db: Path, scope_id: str, run_id: str, key: str, fp: str, fields: dict, expect_rev: int, via: str = "form") -> dict:
    """Store the changed fields of ONE reply. Everything is checked inside the writing transaction:
    the scope exists and is not waiting for a decision; the run belongs to it and is usable; that run really has this key with this
    fingerprint; the reply still has the revision the caller started from (0 = there was none).
    -> {"status": "saved", "rev", "n"} | {"status": "same", "rev"} (nothing differs) |
       {"status": "conflict", "rev", "theirs": {field: value}} (someone stored in between: nothing written; the caller keeps the input).
    Refused(code) for a target that must not be written at all. A stored value is stripped; None = ''."""
    want = {f: ("" if v is None else str(v)).strip() for f, v in fields.items() if f in REPLY_FIELDS}
    with _db(db, write=True) as con:
        s = con.execute("SELECT state FROM scopes WHERE scope_id=?", (scope_id,)).fetchone()
        if not s:
            raise Refused("no_scope")
        if s[0] not in ("normal", "unconfirmed"):
            raise Refused("scope_" + s[0])
        r = con.execute("SELECT scope_id, status FROM runs WHERE run_id=?", (run_id,)).fetchone()
        if not r or r[0] != scope_id:
            raise Refused("run_not_in_scope")
        if r[1] not in ("complete", "legacy"):
            raise Refused("run_" + r[1])
        if fp not in _fps(con, run_id, key).get(key, ()):
            raise Refused("no_such_finding")
        cur = con.execute(f"SELECT {_RCOLS}, rev, legacy FROM replies WHERE scope_id=? AND key=? AND fp=?", (scope_id, key, fp)).fetchone()
        old = dict(zip(REPLY_FIELDS, cur[:4])) if cur else {f: "" for f in REPLY_FIELDS}
        rev = cur[4] if cur else 0
        if rev != int(expect_rev):
            return {"status": "conflict", "rev": rev, "theirs": old}
        diff = {f: v for f, v in want.items() if v != (old.get(f) or "")}
        if not diff:
            return {"status": "same", "rev": rev}
        now, today = _now(), _dt.date.today().isoformat()
        if cur:
            sets = ", ".join(f"{_SQL[f]}=?" for f in diff)
            done = con.execute(f"UPDATE replies SET {sets}, filled=?, updated=?, rev=rev+1, last_run_id=?, "
                               "reply_source='INDIVIDUAL', batch_id='', "          # a later single edit of a batch reply is the reader's own
                               "legacy=CASE legacy WHEN 'unconfirmed' THEN 'confirmed' ELSE legacy END "
                               "WHERE scope_id=? AND key=? AND fp=? AND rev=?",
                               [*diff.values(), today, now, run_id, scope_id, key, fp, rev]).rowcount
        else:
            cols = ", ".join(_SQL[f] for f in diff)
            done = con.execute(f"INSERT OR IGNORE INTO replies(scope_id, key, fp, {cols}, filled, updated, rev, last_run_id) "
                               f"VALUES (?,?,?,{','.join('?' * len(diff))},?,?,1,?)",
                               [scope_id, key, fp, *diff.values(), today, now, run_id]).rowcount
        if done != 1:                                         # cannot happen under the write lock; never write history for nothing
            raise Refused("lost_race")
        con.executemany("INSERT INTO history(scope_id, key, fp, run_id, field, old, new, rev, at, via, host) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        [(scope_id, key, fp, run_id, f, old.get(f) or "", v, rev + 1, now, via, host()) for f, v in diff.items()])
        return {"status": "saved", "rev": rev + 1, "n": len(diff)}


def save_batch(db: Path, scope_id: str, run_id: str, changes: dict[str, dict[str, str]], base: dict[str, tuple[str, int]],
               batch_id: str, via: str = "batch") -> dict:
    """批次回覆: store `changes` (key -> fields) for several findings in ONE transaction, all or nothing. Checked first, inside the
    write lock: the scope takes replies, the run belongs to it and is usable, every key exists in that run with the fingerprint the
    page showed (base: key -> (fp, rev)) and every reply still has the revision the page showed. Any mismatch -> Refused (nothing
    written; .info["keys"] = the findings that moved on). Written rows get reply_source BATCH and this batch_id.
    -> {"status": "saved", "rows": findings written, "cells": cells written, "revs": {key: new rev}}."""
    want = {k: {f: ("" if v is None else str(v)).strip() for f, v in fs.items() if f in REPLY_FIELDS} for k, fs in changes.items()}
    want = {k: v for k, v in want.items() if v}
    with _db(db, write=True) as con:
        s = con.execute("SELECT state FROM scopes WHERE scope_id=?", (scope_id,)).fetchone()
        if not s:
            raise Refused("no_scope")
        if s[0] not in ("normal", "unconfirmed"):
            raise Refused("scope_" + s[0])
        r = con.execute("SELECT scope_id, status FROM runs WHERE run_id=?", (run_id,)).fetchone()
        if not r or r[0] != scope_id:
            raise Refused("run_not_in_scope")
        if r[1] not in ("complete", "legacy"):
            raise Refused("run_" + r[1])
        olds, moved = {}, []
        for key in want:
            if key not in base:
                raise Refused("no_such_finding", keys=[key])
            fp, expect = base[key]
            if fp not in _fps(con, run_id, key).get(key, ()):
                raise Refused("no_such_finding", keys=[key])
            cur = con.execute(f"SELECT {_RCOLS}, rev FROM replies WHERE scope_id=? AND key=? AND fp=?", (scope_id, key, fp)).fetchone()
            rev = cur[4] if cur else 0
            if rev != int(expect):
                moved.append(key)
            olds[key] = (dict(zip(REPLY_FIELDS, cur[:4])) if cur else {f: "" for f in REPLY_FIELDS}, rev, bool(cur))
        if moved:
            raise Refused("stale", keys=moved)
        now, today, hs = _now(), _dt.date.today().isoformat(), host()
        out = {"status": "saved", "rows": 0, "cells": 0, "revs": {}}
        for key, fs in want.items():
            fp = base[key][0]
            old, rev, exists = olds[key]
            diff = {f: v for f, v in fs.items() if v != (old.get(f) or "")}
            if not diff:
                continue
            if exists:
                sets = ", ".join(f"{_SQL[f]}=?" for f in diff)
                done = con.execute(f"UPDATE replies SET {sets}, filled=?, updated=?, rev=rev+1, last_run_id=?, reply_source='BATCH', batch_id=?, "
                                   "legacy=CASE legacy WHEN 'unconfirmed' THEN 'confirmed' ELSE legacy END "
                                   "WHERE scope_id=? AND key=? AND fp=? AND rev=?",
                                   [*diff.values(), today, now, run_id, batch_id, scope_id, key, fp, rev]).rowcount
            else:
                cols = ", ".join(_SQL[f] for f in diff)
                done = con.execute(f"INSERT OR IGNORE INTO replies(scope_id, key, fp, {cols}, filled, updated, rev, last_run_id, reply_source, batch_id) "
                                   f"VALUES (?,?,?,{','.join('?' * len(diff))},?,?,1,?,'BATCH',?)",
                                   [scope_id, key, fp, *diff.values(), today, now, run_id, batch_id]).rowcount
            if done != 1:
                raise Refused("lost_race", keys=[key])           # rolls the whole batch back
            con.executemany("INSERT INTO history(scope_id, key, fp, run_id, field, old, new, rev, at, via, host) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                            [(scope_id, key, fp, run_id, f, old.get(f) or "", v, rev + 1, now, f"{via}:{batch_id}", hs)
                             for f, v in diff.items()])
            out["rows"] += 1
            out["cells"] += len(diff)
            out["revs"][key] = rev + 1
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)",
                    (now, "batch_reply", _canon({"batch_id": batch_id, "run_id": run_id, "rows": out["rows"], "keys": sorted(out["revs"])}), hs))
        return out


def last_key(db: Path, scope_id: str) -> str:
    if not Path(db).exists():
        return ""
    with _db(db) as con:
        r = con.execute("SELECT last_key FROM scopes WHERE scope_id=?", (scope_id,)).fetchone()
    return (r[0] if r else "") or ""


def set_last_key(db: Path, scope_id: str, key: str) -> None:
    with _db(db, write=True) as con:
        con.execute("UPDATE scopes SET last_key=? WHERE scope_id=?", (key or "", scope_id))


def xlsx_of(db: Path, run_id: str) -> tuple[str, bytes] | None:
    """The tracker this very run wrote (its own copy, checked against its sha256)."""
    with _db(db) as con:
        r = con.execute("SELECT xlsx_name, xlsx, xlsx_sha FROM runs WHERE run_id=?", (run_id,)).fetchone()
    if not r or not r[1] or _sha(r[1]) != r[2]:
        return None
    return r[0], r[1]


# ------------------------------------------------------------------ which review does a pending run continue
def _pending_run(con, run_id: str):
    r = con.execute("SELECT r.scope_id, r.status, s.state, s.name, r.refdes_a, r.refdes_b FROM runs r JOIN scopes s USING (scope_id) "
                    "WHERE r.run_id=?", (run_id,)).fetchone()
    if not r:
        raise Refused("no_run")
    if r[1] == "invalid_input":
        raise Refused("run_invalid_input")
    return r


def _movable(con, scope_id: str, state: str) -> bool:
    """Runs may leave their scope only while nobody has typed in it: a pending one (all its runs were fed the same input and go
    together), or a brand-new normal one that holds this run alone."""
    if state not in ("pending", "normal"):
        return False
    n_runs = con.execute("SELECT COUNT(*) FROM runs WHERE scope_id=?", (scope_id,)).fetchone()[0]
    n_rep = con.execute("SELECT COUNT(*) FROM replies WHERE scope_id=?", (scope_id,)).fetchone()[0]
    n_hist = con.execute("SELECT COUNT(*) FROM history WHERE scope_id=?", (scope_id,)).fetchone()[0]
    return (state == "pending" or n_runs == 1) and n_rep == 0 and n_hist == 0


def candidates(db: Path, run_id: str) -> list[dict]:
    """Reviews this run could continue: every normal / unconfirmed scope but its own, those of the same name first, then by overlap of
    the RefDes sets (A with A, B with B; None = cannot be computed). A hint for the reader, never a decision."""
    with _db(db) as con:
        sid, _status, _state, name, ra, rb = _pending_run(con, run_id)
        ra, rb = json.loads(ra), json.loads(rb)
        out = []
        for osid, oname, ostate in con.execute("SELECT scope_id, name, state FROM scopes WHERE state IN ('normal', 'unconfirmed') AND scope_id != ?",
                                               (sid,)).fetchall():
            last = _latest(con, osid)
            if not last:
                continue
            m = json.loads(last[1])
            n_rep = con.execute("SELECT COUNT(*) FROM replies WHERE scope_id=? AND (disp != '' OR owner != '' OR target_rev != '' OR note != '')",
                                (osid,)).fetchone()[0]
            out.append({"scope_id": osid, "name": oname, "state": ostate, "same_name": oname == name, "updated": last[4],
                        "dir_a": (m.get("a") or {}).get("dir", ""), "dir_b": (m.get("b") or {}).get("dir", ""),
                        "overlap_a": jaccard(ra, json.loads(last[2])), "overlap_b": jaccard(rb, json.loads(last[3])), "replies": n_rep})
    def rank(c):
        both = [x for x in (c["overlap_a"], c["overlap_b"]) if x is not None]
        return (not c["same_name"], -(min(both) if both else -1.0), c["updated"])
    return sorted(out, key=rank)


def _preview(con, run_id: str, target: str) -> dict:
    """Counted against the rows of run_id. The token also names every run that would move (all runs of run_id's scope) and the
    target's state, so anything that changed between the preview and the click makes the click a new preview."""
    rows = _fps(con, run_id)
    moving = [r[0] for r in con.execute("SELECT run_id FROM runs WHERE scope_id=(SELECT scope_id FROM runs WHERE run_id=?) ORDER BY run_id",
                                        (run_id,)).fetchall()]
    tstate = con.execute("SELECT state FROM scopes WHERE scope_id=?", (target,)).fetchone()
    carry, changed_, gone = [], [], []
    for key, fp, rev in con.execute("SELECT key, fp, rev FROM replies WHERE scope_id=? AND (disp != '' OR owner != '' OR target_rev != '' "
                                    "OR note != '') ORDER BY key, fp", (target,)).fetchall():
        (carry if fp in rows.get(key, ()) else changed_ if key in rows else gone).append((key, fp, rev))
    token = _sha(_canon([run_id, target, carry, changed_, gone, moving, tstate and tstate[0]]).encode())
    return {"carry": len(carry), "changed": len(changed_), "gone": len(gone), "carry_keys": [k for k, _f, _r in carry],
            "changed_keys": sorted({k for k, _f, _r in changed_}), "gone_keys": sorted({k for k, _f, _r in gone}), "token": token}


def attach_preview(db: Path, run_id: str, target: str) -> dict:
    """What continuing `target` with this run would mean: how many of its replies still fit a row of the run (same key, same
    engineering content), how many are about a finding that changed, how many about a finding that is gone. token = to be handed back."""
    with _db(db) as con:
        _pending_run(con, run_id)
        return _preview(con, run_id, target)


def attach(db: Path, run_id: str, target: str, token: str) -> dict:
    """Continue the review `target` with this run: the run moves into that scope; no reply is copied (which reply fits which row is
    decided by the fingerprint). All or nothing, checked again inside the transaction:
    the run still sits alone in a scope without replies, the target still exists and takes runs, and the preview the reader agreed
    to is still what would happen (else {"status": "preview_changed", "preview": ...}: show it and ask again).
    The emptied scope stays as a 'merged' record. A second call (two tabs, double click) finds the run moved: Refused('not_movable')."""
    with _db(db, write=True) as con:
        sid, _status, state, _name, _ra, _rb = _pending_run(con, run_id)
        if sid == target or not _movable(con, sid, state):
            raise Refused("not_movable")
        t = con.execute("SELECT state FROM scopes WHERE scope_id=?", (target,)).fetchone()
        if not t or t[0] not in ("normal", "unconfirmed"):
            raise Refused("bad_target")
        pv = _preview(con, run_id, target)
        if pv["token"] != token:
            return {"status": "preview_changed", "preview": pv}
        if con.execute("UPDATE runs SET scope_id=? WHERE scope_id=?", (target, sid)).rowcount < 1:
            raise Refused("not_movable")
        con.execute("UPDATE scopes SET state='merged', merged_into=? WHERE scope_id=?", (target, sid))
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)",
                    (_now(), "attach", _canon({"run": run_id, "from": sid, "to": target, "carry": pv["carry"], "changed": pv["changed"],
                                               "gone": pv["gone"]}), host()))
        return {"status": "attached", "scope_id": target, **{k: pv[k] for k in ("carry", "changed", "gone")}}


def decide_new(db: Path, run_id: str) -> None:
    """The reader says: another board. The pending scope becomes a normal one, empty."""
    with _db(db, write=True) as con:
        sid, _status, state, *_ = _pending_run(con, run_id)
        if state != "pending":
            raise Refused("not_pending")
        con.execute("UPDATE scopes SET state='normal' WHERE scope_id=? AND state='pending'", (sid,))
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)", (_now(), "new_board", _canon({"run": run_id, "scope": sid}), host()))


# ------------------------------------------------------------------ what came from the old file
def confirm_board(db: Path, scope_id: str) -> None:
    """The owner says which board an old scope is: it becomes a normal scope. Says NOTHING about its old replies or its old drawing."""
    with _db(db, write=True) as con:
        if con.execute("UPDATE scopes SET state='normal', board_confirmed=? WHERE scope_id=? AND state='unconfirmed'",
                       (_now(), scope_id)).rowcount != 1:
            raise Refused("not_unconfirmed")
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)", (_now(), "confirm_board", _canon({"scope": scope_id}), host()))


def confirm_replies(db: Path, scope_id: str, keys: list[str] | None = None) -> int:
    """The owner has looked at old replies and says they belong here (keys = which findings; None = every unconfirmed one of the scope).
    One history line each. Returns how many."""
    with _db(db, write=True) as con:
        rows = con.execute("SELECT key, fp, rev FROM replies WHERE scope_id=? AND legacy='unconfirmed'", (scope_id,)).fetchall()
        rows = [r for r in rows if keys is None or r[0] in set(keys)]
        now = _now()
        for key, fp, rev in rows:
            con.execute("UPDATE replies SET legacy='confirmed', rev=rev+1 WHERE scope_id=? AND key=? AND fp=? AND rev=?", (scope_id, key, fp, rev))
            con.execute("INSERT INTO history(scope_id, key, fp, field, old, new, rev, at, via, host) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (scope_id, key, fp, "升級前回覆", "未確認", "已確認", rev + 1, now, "confirm", host()))
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)",
                    (now, "confirm_replies", _canon({"scope": scope_id, "n": len(rows), "all": keys is None}), host()))
        return len(rows)


def _old_reply_hashes(con) -> dict[str, str]:
    return {f"{run}\n{key}": _sha(_canon(list(rest)).encode())
            for run, key, *rest in con.execute("SELECT run, key, disp, owner, target_rev, note, filled FROM replies")}


def migrate(old: Path, new: Path, static_root: Path | None = None) -> dict:
    """Build the new file from the old one, once. The old file is only read (through SQLite's online backup, so a file in use and its
    WAL come out as one consistent snapshot). The new file appears under its name only when everything was copied and checked; a
    stopped attempt leaves <new>.tmp, which the next attempt throws away. An existing new file is NEVER rebuilt.
    Every old compare name -> one 'unconfirmed' scope + one 'legacy' run; every old reply -> a reply marked legacy 'unconfirmed'
    (shown, exported, not counted as filled); every history line is kept. static_root: also copy the drawings the old run points at
    into static/_review/<run id>/, marked 'legacy_unverified' (nobody can prove they were made by the same compare as the rows).
    Returns a report dict; {"status": "exists"} / {"status": "no_old"} when there is nothing to do."""
    old, new = Path(old), Path(new)
    if new.exists():
        return {"status": "exists"}
    if not old.exists():
        return {"status": "no_old"}
    tmp, snap = new.with_name(new.name + ".tmp"), new.with_name(new.name + ".snap")
    for p in (tmp, snap, Path(str(tmp) + "-wal"), Path(str(tmp) + "-shm")):
        if p.exists():
            p.unlink()
    new.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(f"file:{old.as_posix()}?mode=ro", uri=True, timeout=15)
    dst = sqlite3.connect(str(snap))
    try:
        src.backup(dst)
    finally:
        src.close()
        dst.close()
    rep = {"status": "migrated", "scopes": 0, "rows": 0, "replies": 0, "orphans": 0, "history": 0, "drawings": 0}
    s = sqlite3.connect(str(snap))
    try:
        if s.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise Refused("old_file_damaged")
        cols = {r[1] for r in s.execute("PRAGMA table_info(runs)")}
        base = {"history_max": s.execute("SELECT COALESCE(MAX(id), 0) FROM history").fetchone()[0], "replies": _old_reply_hashes(s)}
        with _db(tmp, write=True) as con:
            copies = []
            for run, a, b, updated, pdf_url, xname, xblob, *more in s.execute(
                    "SELECT run, a_label, b_label, updated, pdf_url, xlsx_name, xlsx"
                    + (", pdf_url_a" if "pdf_url_a" in cols else ", ''") + (", last_key" if "last_key" in cols else ", ''") + " FROM runs").fetchall():
                sid, rid = uuid.uuid4().hex, uuid.uuid4().hex
                at = ((updated or "") + ".000")[:23] if updated else _now()
                con.execute("INSERT INTO scopes(scope_id, name, a_label, b_label, state, created, last_key) VALUES (?,?,?,?,?,?,?)",
                            (sid, run, a or "", b or "", "unconfirmed", at, more[1] or ""))
                urls, files = [pdf_url or "", more[0] or ""], {}
                for i, u in enumerate(urls):                # a drawing is offered only as this run's own copy; anything else: none
                    name_ = u.rsplit("/", 1)[-1] if u else ""
                    tail = f"{run}/{name_}"
                    srcf = Path(static_root) / run / name_ if name_ and static_root and u.endswith(tail) else None
                    if srcf and srcf.is_file():
                        copies.append((srcf, Path(static_root) / REVIEW_DIR / rid / name_))
                        files[name_] = file_entry(srcf)["sha256"]
                        urls[i] = u[: -len(tail)] + f"{REVIEW_DIR}/{rid}/{name_}"
                    else:
                        urls[i] = ""
                con.execute("INSERT INTO runs(run_id, scope_id, created, status, pdf_url, pdf_url_a, files, pdf_state, xlsx_name, xlsx, xlsx_sha) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                            (rid, sid, at, "legacy", urls[0], urls[1], _canon(files), "legacy_unverified" if files else "missing",
                             xname or "", xblob, _sha(xblob) if xblob else ""))
                fps = {}
                for key, n, data in s.execute("SELECT key, n, data FROM rows WHERE run=? ORDER BY n", (run,)).fetchall():
                    fps[key] = fingerprint(json.loads(data))
                    con.execute("INSERT INTO run_rows(run_id, key, n, fp, data) VALUES (?,?,?,?,?)", (rid, key, n, fps[key], data))
                    rep["rows"] += 1
                for key, disp, owner, trev, note, filled, upd in s.execute(
                        "SELECT key, disp, owner, target_rev, note, filled, updated FROM replies WHERE run=?", (run,)).fetchall():
                    fp = fps.get(key) or orphan_fp(run, key)
                    rep["orphans"] += key not in fps
                    con.execute("INSERT INTO replies(scope_id, key, fp, disp, owner, target_rev, note, filled, updated, rev, last_run_id, legacy) "
                                "VALUES (?,?,?,?,?,?,?,?,?,1,?,'unconfirmed')",
                                (sid, key, fp, disp or "", owner or "", trev or "", note or "", filled or "", upd or "", rid))
                    rep["replies"] += 1
                for key, field, o, n_, at_ in s.execute("SELECT key, field, old, new, at FROM history WHERE run=? ORDER BY id", (run,)).fetchall():
                    con.execute("INSERT INTO history(scope_id, key, fp, run_id, field, old, new, rev, at, via, host) VALUES (?,?,?,?,?,?,?,0,?,?,'')",
                                (sid, key, fps.get(key) or orphan_fp(run, key), rid, field or "", o or "", n_ or "", at_ or "", "before_upgrade"))
                    rep["history"] += 1
                rep["scopes"] += 1
            # nothing may be lost: every old reply and history line is in the new file (also those of a run name without a runs row)
            left = s.execute("SELECT COUNT(*) FROM replies WHERE run NOT IN (SELECT run FROM runs)").fetchone()[0] \
                + s.execute("SELECT COUNT(*) FROM history WHERE run NOT IN (SELECT run FROM runs)").fetchone()[0]
            n_old = (s.execute("SELECT COUNT(*) FROM replies").fetchone()[0], s.execute("SELECT COUNT(*) FROM history").fetchone()[0])
            if left or (rep["replies"], rep["history"]) != n_old:
                raise Refused("migration_incomplete", left=left, old=n_old, new=(rep["replies"], rep["history"]))
            con.execute("INSERT OR REPLACE INTO meta(k, v) VALUES ('baseline', ?)", (_canon(base),))
            con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)", (_now(), "migrate", _canon(rep), host()))
        chk = sqlite3.connect(str(tmp))
        try:
            ok = chk.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            chk.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            chk.close()
        if not ok:
            raise Refused("new_file_damaged")
        for srcf, dstf in copies:                           # copies first: a new file that names a drawing has that drawing
            dstf.parent.mkdir(parents=True, exist_ok=True)
            dstf.write_bytes(srcf.read_bytes())
            rep["drawings"] += 1
        if new.exists():                                    # somebody else finished meanwhile: theirs stays
            return {"status": "exists"}
        os.replace(tmp, new)
    finally:
        s.close()
        for p in (snap, Path(str(tmp) + "-wal"), Path(str(tmp) + "-shm")):
            try:
                p.unlink()
            except OSError:
                pass
    return rep


def old_file_drift(old: Path, new: Path) -> dict:
    """Has the OLD file been written since the upgrade (an old program still in use)? Compared with what the snapshot held:
    replies added / changed / removed and the number of new history lines. Empty dict = untouched or nothing to compare.
    The two files are never merged; this only lets the page say so."""
    old, new = Path(old), Path(new)
    if not old.exists() or not new.exists():
        return {}
    with _db(new) as con:
        r = con.execute("SELECT v FROM meta WHERE k='baseline'").fetchone()
    if not r:
        return {}
    base = json.loads(r[0])
    s = sqlite3.connect(f"file:{old.as_posix()}?mode=ro", uri=True, timeout=15)
    try:
        now = _old_reply_hashes(s)
        hist = s.execute("SELECT COUNT(*) FROM history WHERE id > ?", (base["history_max"],)).fetchone()[0]
    finally:
        s.close()
    was = base["replies"]
    out = {"added": sorted(k for k in now if k not in was), "changed": sorted(k for k in now if k in was and now[k] != was[k]),
           "removed": sorted(k for k in was if k not in now), "history_new": hist}
    return out if any(out.values()) else {}


# ------------------------------------------------------------------ re-run after a TP / Coupon switch change (owner 2026-12-11)
def add_op(db: Path, kind: str, detail: dict) -> None:
    """One ops record (「依新開關重跑開始」 = rerun_start, 「重跑失敗」 = rerun_fail)."""
    with _db(db, write=True) as con:
        con.execute("INSERT INTO ops(at, kind, detail, host) VALUES (?,?,?,?)", (_now(), kind, _canon(detail), host()))


def ops_of(db: Path, kinds: tuple[str, ...]) -> list[dict]:
    """ops records of these kinds, oldest first: {id, at, kind, detail}."""
    if not Path(db).exists():
        return []
    with _db(db) as con:
        q = "SELECT id, at, kind, detail FROM ops WHERE kind IN (%s) ORDER BY id" % ",".join("?" * len(kinds))
        return [{"id": i, "at": at, "kind": k, "detail": json.loads(d or "{}")} for i, at, k, d in con.execute(q, kinds).fetchall()]


def newer_in_folder(db: Path, run_id: str) -> list[dict]:
    """{run_id, created, snapshot} of every finished compare for the output folder of this run that was made after it, newest first. Only
    the runs made since are read. Whether its files got there: rerun.files_of_folder."""
    with _db(db) as con:
        me = con.execute("SELECT created, rowid, snapshot FROM runs WHERE run_id=?", (run_id,)).fetchone()
        if not me:
            return []
        rows = con.execute("SELECT run_id, created, snapshot FROM runs WHERE status='complete' AND (created>? OR (created=? AND rowid>?)) "
                           "ORDER BY created DESC, rowid DESC", (me[0], me[0], me[1])).fetchall()
    folder = lambda s: ((s.get("compare_params") or {}).get("out_dir") or "")      # noqa: E731
    mine = folder(json.loads(me[2] or "{}")) if rows else ""
    got = [{"run_id": rid, "created": created, "snapshot": json.loads(snap or "{}")} for rid, created, snap in rows] if mine else []
    return [r for r in got if folder(r["snapshot"]) and norm_path(folder(r["snapshot"])) == norm_path(mine)]


def runs_newest(db: Path) -> list[dict]:
    """Every run, newest first: run_id, created, status, scope_id, a_label, b_label, manifest, snapshot."""
    if not Path(db).exists():
        return []
    with _db(db) as con:
        rows = con.execute("SELECT r.run_id, r.created, r.status, r.scope_id, s.a_label, s.b_label, r.manifest, r.snapshot "
                           "FROM runs r JOIN scopes s USING (scope_id) ORDER BY r.created DESC, r.rowid DESC").fetchall()
    return [{"run_id": r[0], "created": r[1], "status": r[2], "scope_id": r[3], "a_label": r[4], "b_label": r[5],
             "manifest": json.loads(r[6] or "{}"), "snapshot": json.loads(r[7] or "{}")} for r in rows]
