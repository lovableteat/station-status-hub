"""Where the rule files of this installation live: import, preview, apply, roll back, export (v0.6.0 stage C; design v1.5 5.1 / 5.2).
The data layer; the Rule pool page and the main page draw it (ui_rulefile.py). A compare still runs the file it is GIVEN
(pipeline.run(rulefile=...)); in_use() is what a caller that wants "the file in use" asks.

<root>/review/rulefile/            review/ is what the installer carries over on an update (like the Rule pool profiles)
    index.json                     {"schema": 1, "rev": n, "active": name | None, "previous": name | None, "versions": [entry, newest
                                   import first], "skipped": [..], "seen": {version: file sha256}, "left": [name, ..]}
    files/<name>.json              the imported file, byte for byte; name = "rules-<version>-<first 8 of file sha256>"

Rules kept here, each from the design:
  * a file is checked by the loader before anything is written; one that is refused changes nothing (5.1)
  * the bytes are read ONCE by the caller and handed in: preview and apply of the same bytes see the same file (5.1, shared folder)
  * the same version with other content is refused (5.1); the same version and content is "already here"
  * versions compare piece by piece as numbers: 2026.12.20 < 2026.12.20-2 < 2026.12.21 (5.2)
  * apply never overwrites the version in use: it is written beside it and the index is switched last, by one os.replace
  * the 5 newest imports are kept, and always the one in use and the one that was in use just before it (5.2); roll back picks
    from that list
  * export gives the stored bytes: same sha256, signatures still good (5.1)
  * in_use(): the stored bytes are checked against the sha256 written at import and loaded again; one that fails falls back to
    the newest other version that still loads, and the line says which one broke and which one is used (5, start-up)
  * every change (apply, switch, skip, rebuild) holds the operating-system lock of the folder (outlock.FolderLock) from reading the
    index to writing it: two programs on a shared installation cannot lose each other's change (QA 2026-12-23 P1-5). apply() and
    use() can be given the `rev` the preview / listing showed: when somebody changed the index since, nothing is done and it says so
  * a version number that was ever imported here keeps its content for good ("seen"), also after its file was cleared away: the
    same number with other content is refused (P2-6)
  * a version the user switched AWAY from by hand ("left") is never picked by the automatic fall-back of in_use() (P2-8)
Not here: the trial run of a preview against the last compare, the shared-folder watch, the confirmation ticks (the page's part)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from .loader import Env, Loaded, load
from .parse import LoadError

SCHEMA = 1
KEEP = 5
LOCK_TRIES, LOCK_WAIT = 25, 0.2         # another program holds the folder: wait up to 5 s, then say so
STALE = 3600                            # a .tmp file older than this was left by a program that died
_NUM = re.compile(r"\d+")
_SAFE = re.compile(r"[^A-Za-z0-9._-]")
_ENV: dict = {}                         # shipped_env()
_LOADED: dict = {}                      # _load(): (sha256 of the file, id of the Env) -> (Env, Loaded)


class StoreError(Exception):
    """Something the caller shows as it is (Chinese); nothing was changed. rebuild: the list of versions can be made anew from the kept
    files (rebuild()); not so for a list a newer program wrote."""
    rebuild = False


def _bad_index(text: str) -> StoreError:
    e = StoreError(text)
    e.rebuild = True
    return e


def home() -> Path:
    """The installation whose rule files count: the program folder, as ui_rulepool.ROOT (the environment variable: tests only)."""
    return Path(os.environ.get("AUTOCHECK_RULEPOOL_ROOT") or Path(__file__).resolve().parents[2])


def shipped_env() -> Env:
    """What the pages load a rule file with: the built-in rules and lists as the program ships them. The compare itself loads the
    file once more with its own config (bridge.prepare). Kept while default.yaml is the same file: a page asks several times per
    draw, and reading the YAML is the slow part of it (50 ms against 2 ms for the rule file)."""
    from ..config import DEFAULT, load_config
    from . import host
    s = DEFAULT.stat()
    if _ENV.get("of") != (str(DEFAULT), s.st_mtime_ns, s.st_size):
        cfg = load_config(None)
        _ENV.update(of=(str(DEFAULT), s.st_mtime_ns, s.st_size), env=host.env(cfg, cfg))
    return _ENV["env"]


def folder(root) -> Path:
    return Path(root) / "review" / "rulefile"


def version_key(v: str) -> tuple:
    """2026.12.20-2 -> (2026, 12, 20, 2): the digit runs as numbers, nothing else is compared."""
    return tuple(int(x) for x in _NUM.findall(v or ""))


def _name(version: str, file_sha: str) -> str:
    return f"rules-{_SAFE.sub('_', version)[:40]}-{file_sha[:8]}"


def _empty() -> dict:
    return {"schema": SCHEMA, "rev": 0, "active": None, "previous": None, "versions": [], "skipped": [], "seen": {}, "left": []}


def _read_index(root) -> dict:
    p = folder(root) / "index.json"
    if not p.exists():
        kept = len(list((p.parent / "files").glob("rules-*.json"))) if (p.parent / "files").is_dir() else 0
        if kept:                                # deleted by hand or by a clean-up tool (QA 2026-12-23 S-14): not the same as "never had one"
            raise _bad_index(f"規則檔的版本清單不見了（{p}），但是還留著 {kept} 個規則檔。沒有動任何檔案。")
        return _empty()
    try:
        idx = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise _bad_index(f"規則檔的版本清單讀不了（{p}：{type(e).__name__}）。沒有動任何檔案；請把這個檔交給維護的人。") from None
    if isinstance(idx, dict) and isinstance(idx.get("schema"), int) and idx["schema"] > SCHEMA:
        raise StoreError(f"規則檔的版本清單是較新版本的 AutoCheck 寫的（{p}），這一版讀不了，請先更新程式。沒有動任何檔案。")
    if not isinstance(idx, dict) or idx.get("schema") != SCHEMA or not isinstance(idx.get("versions"), list):
        raise _bad_index(f"規則檔的版本清單格式不認得（{p}）。沒有動任何檔案；請把這個檔交給維護的人。")
    if not all(isinstance(e, dict) and all(isinstance(e.get(k), str) and e.get(k) for k in ("name", "version", "file_sha256"))
               for e in idx["versions"]):       # QA 2026-12-23 P2-7: said as a sentence, not a KeyError in the middle of a compare
        raise _bad_index(f"規則檔的版本清單內容不完整（{p}：有一筆版本缺名稱、版號或檔案雜湊）。沒有動任何檔案；請把這個檔交給維護的人。")
    for k, v in (("skipped", []), ("left", []), ("seen", {}), ("rev", 0), ("previous", None)):
        if not isinstance(idx.get(k), type(v)) and not (v is None and isinstance(idx.get(k), str)):
            idx[k] = v
    for e in idx["versions"]:                   # an index written before "seen" existed
        idx["seen"].setdefault(e["version"], e["file_sha256"])
    return idx


def _replace(tmp: Path, dst: Path) -> None:
    try:
        os.replace(tmp, dst)
    except OSError as e:                        # Windows: the target is open in another program (P2-9)
        tmp.unlink(missing_ok=True)
        raise StoreError(f"寫不進 {dst.name}（{type(e).__name__}：可能被別的程式開著或被防毒軟體擋住）。沒有套用，現行版本不變；關掉佔用的程式再試一次。") from None


def _write(path: Path, data: bytes) -> Path:
    """The bytes in a temporary file beside `path`, flushed to the disk; the caller renames it."""
    tmp = path.with_name(path.name + f".tmp{os.getpid()}")
    try:
        with open(tmp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
    except OSError as e:
        tmp.unlink(missing_ok=True)
        raise StoreError(f"寫不進 {path.parent}（{type(e).__name__}: {e}）。沒有套用，現行版本不變。") from None
    return tmp


def _write_index(root, idx: dict) -> None:
    d = folder(root)
    d.mkdir(parents=True, exist_ok=True)
    idx["rev"] = int(idx.get("rev") or 0) + 1
    _replace(_write(d / "index.json", json.dumps(idx, ensure_ascii=False, indent=1).encode("utf-8")), d / "index.json")


@contextmanager
def _locked(root):
    """One program at a time between reading the index and writing it. The lock is the operating system's: a program that dies
    gives it back at once."""
    from ..outlock import FolderBusy, FolderLock
    lock = FolderLock(folder(root))
    for i in range(LOCK_TRIES):
        try:
            lock.acquire()
            break
        except FolderBusy:
            if i == LOCK_TRIES - 1:
                raise StoreError("另一個 AutoCheck 正在改這裡的規則檔，這一次沒有動任何東西；請稍後再試。") from None
            time.sleep(LOCK_WAIT)
    try:
        yield
    finally:
        lock.release()


def _moved(idx: dict, rev, preview: bool) -> None:
    if rev is not None and int(idx.get("rev") or 0) != int(rev):
        act = next((e["version"] for e in idx["versions"] if e["name"] == idx.get("active")), "")
        raise StoreError(f"{'你看預覽' if preview else '這一頁打開'}之後，這裡的規則檔已經被別人（或另一個視窗）改過，"
                         f"現在{f'使用中的版本是 {act}' if act else '沒有使用中的規則檔'}。"
                         + ("這一次沒有套用；請重新預覽再決定。" if preview else "這一次沒有換；這一頁已重新整理，請看過再按一次。"))


def _sweep(root, idx: dict, now: float | None = None) -> None:
    """Under the lock, after the index is written: files no version of the index names, and temporary files a dead program left."""
    names = {e["name"] for e in idx["versions"]}
    t = time.time() if now is None else now
    for d in (folder(root), folder(root) / "files"):
        for p in (d.iterdir() if d.is_dir() else ()):
            try:
                if ".tmp" in p.name and p.is_file() and t - p.stat().st_mtime > STALE:
                    p.unlink()
                elif d.name == "files" and p.suffix == ".json" and p.stem not in names:
                    p.unlink()
            except OSError:
                pass


def _file(root, name: str) -> Path:
    return folder(root) / "files" / f"{name}.json"


@dataclass
class Checked:
    """A file the loader accepted."""
    data: bytes
    loaded: Loaded
    file_sha256: str
    name: str = ""
    entry: dict = field(default_factory=dict)


def check(data: bytes, env: Env | None = None) -> Checked:
    """LoadError (its .message is for the user) when the file is refused as a whole."""
    loaded = load(data, env or Env())
    sha = hashlib.sha256(data).hexdigest()
    doc = loaded.doc
    c = Checked(data, loaded, sha, _name(doc["version"], sha))
    c.entry = {"name": c.name, "version": doc["version"], "sha256": doc["sha256"], "file_sha256": sha, "bytes": len(data),
               "rules": len(doc["rules"]), "tune": len(doc.get("tune") or []), "exceptions": len(doc.get("exceptions") or []),
               "min_engine": doc.get("min_engine")}
    return c


def listing(root) -> dict:
    """{"active": entry | None, "versions": [entry, ...] newest import first, "skipped": [...], "rev": what use() can be given,
    "previous": the entry that was in use just before the active one | None,
    "lost": the name the index calls in use when no kept version has it (else "")}."""
    idx = _read_index(root)
    act = next((e for e in idx["versions"] if e["name"] == idx.get("active")), None)
    was = next((e for e in idx["versions"] if e["name"] == idx.get("previous")), None)
    return {"active": act, "previous": was, "versions": list(idx["versions"]), "skipped": list(idx["skipped"]), "rev": idx["rev"],
            "lost": idx["active"] if act is None and idx.get("active") else ""}


def catalog(root, entry: dict, env: Env | None = None) -> list[dict]:
    """The rules and tune entries of a kept version for a list (host.catalog_of). StoreError when its file cannot be used."""
    from . import host
    try:
        return host.catalog_of(_load(_read_checked(root, entry), env or Env()))
    except LoadError as e:
        raise StoreError(e.what) from None


def _load(data: bytes, env: Env) -> Loaded:
    """load() of a kept file; the last few are remembered by their content and the Env they were loaded with: a page asks for the same
    files several times per draw. Only read from, never changed; a compare loads its file itself (bridge.prepare)."""
    key = (hashlib.sha256(data).hexdigest(), id(env))
    hit = _LOADED.get(key)
    if hit is None or hit[0] is not env:
        hit = (env, load(data, env))
        while len(_LOADED) >= 8:
            _LOADED.pop(next(iter(_LOADED)), None)
        _LOADED[key] = hit
    return hit[1]


def _rules(loaded: Loaded) -> dict:
    """id -> (name, what runs, hash of what is judged). A rename changes the name only."""
    from . import host
    return {r["id"]: {"name": r.get("name") or "", "runs": loaded.plan.get(r["id"]), "severity": r.get("severity"), "hash": host.judged(r, loaded.doc)}
            for r in loaded.doc["rules"]}


def preview(root, data: bytes, env: Env | None = None) -> dict:
    """What applying these bytes would do, nothing written. Raises LoadError for a refused file. Keys:
      entry          version, sha256, counts
      against        "first" | "newer" | "older" | "same" (same version and content) | "conflict" (same version, other content)
      can_apply      False for "same" and "conflict"; why_not says it
      repair         "same", but the kept copy cannot be read or was changed: applying puts these bytes back (can_apply is True)
      added / removed / changed / renamed   rules against the version in use, each [{id, name, severity}], changed with "was" when the
                     severity is another one now
      not_running    rules of this file this engine will not run, with the loader's sentence
      not_applied    tune / exception entries that will not be applied, with the sentence
      builtin        counts of what acts on built-in rules: {"tune": n, "exceptions": n, "replaces": n}
      must_confirm   the things design v1.5 wants a tick for before applying: removed rules, words the version in use adds to a built-in list
                     and this one does not, rules this engine will not run, exceptions, replaces, an older version
      catalog        the rules and tune entries of this file as the pages list them (host.catalog_of), for what depends on the profile
                     (rulepool.usr_asks)
      rev            hand it to apply(): the index as this preview saw it"""
    c = check(data, env)
    idx = _read_index(root)
    cur_entry = next((e for e in idx["versions"] if e["name"] == idx.get("active")), None)
    out = {"entry": c.entry, "against": "first", "can_apply": True, "why_not": "", "added": [], "removed": [], "changed": [],
           "renamed": [], "must_confirm": []}
    new = _rules(c.loaded)
    out["rev"] = idx["rev"]
    if idx["seen"].get(c.entry["version"], c.file_sha256) != c.file_sha256:
        out.update(against="conflict", can_apply=False,
                   why_not=f"這裡匯入過一份版號 {c.entry['version']} 的規則檔，內容跟這一份不同。同一個版號不可以有兩種內容，請向出檔的人確認哪一份才對。")
    old, was = {}, None
    if cur_entry is not None:
        try:
            was = _load(_file(root, cur_entry["name"]).read_bytes(), env or Env())
            old = _rules(was)
        except (OSError, LoadError):
            old, was = {}, None
            out["current_unreadable"] = True
        if out["against"] != "conflict":
            if cur_entry["file_sha256"] == c.file_sha256:
                out.update(against="same", can_apply=False, why_not="這一份就是現在使用中的規則檔（版號與內容都相同）。")
                try:
                    _read_checked(root, cur_entry)
                except StoreError:      # in_use() asks for exactly this: import the broken version again (screens, 2026-12-23)
                    out.update(can_apply=True, why_not="", repair=True)
            else:
                a, b = version_key(c.entry["version"]), version_key(cur_entry["version"])
                out["against"] = "newer" if a > b else "older"
    for rid, r in new.items():
        if rid not in old:
            out["added"].append({"id": rid, "name": r["name"], "severity": r["severity"]})
        elif old[rid]["hash"] != r["hash"] or old[rid]["severity"] != r["severity"]:
            out["changed"].append({"id": rid, "name": r["name"], "severity": r["severity"],
                                   **({"was": old[rid]["severity"]} if old[rid]["severity"] != r["severity"] else {})})
        elif old[rid]["name"] != r["name"]:
            out["renamed"].append({"id": rid, "name": r["name"], "severity": r["severity"], "was": old[rid]["name"]})
    out["removed"] = [{"id": rid, "name": r["name"], "severity": r["severity"]} for rid, r in old.items() if rid not in new]
    ev = c.loaded.env.engine_version
    out["not_running"] = [{"item": t.item, "why": t.message(ev)} for t in c.loaded.too_new if not t.applied]
    out["not_applied"] = [{"item": t.item, "why": t.message(ev)} for t in c.loaded.too_new if t.applied]
    doc = c.loaded.doc
    out["builtin"] = {"tune": len(doc.get("tune") or []), "exceptions": len(doc.get("exceptions") or []),
                      "replaces": sum(1 for r in doc["rules"] if r.get("replaces"))}
    if out["removed"]:
        out["must_confirm"].append(f"新檔沒有這 {len(out['removed'])} 條規則{errors_of(out['removed'])}，套用後就不再檢查："
                                   + ids_of(out["removed"]) + "。要保留請交給負責人收錄。")
    from . import host
    from .. import rulepool as rp
    out["catalog"] = host.catalog_of(c.loaded)
    for key, ws in host.words_lost(host.Catalog(tune=host.tunes(was)), out["catalog"], c.loaded.env) if was else ():
        out["must_confirm"].append(f"使用中的規則檔多加的這 {len(ws)} 個字，這一份沒有加：{'、'.join(ws)}。"
                                   f"套用後名稱含這些字的 net 不再檢查{host.looks_at(key)}（{host.REST}）。")
    if stays := [{"id": rid, "severity": r["severity"]} for rid, r in new.items() if not r["runs"]]:        # design v1.5 section 4, QA S-4
        out["must_confirm"].append(f"這一版引擎不會跑其中 {len(stays)} 條規則{errors_of(stays)}，這幾條抓得到的問題這裡不會列出：{ids_of(stays)}。")
    exc = list(doc.get("exceptions") or [])
    merged = [e for e in exc if e["rule"] in host.GROUPED]
    if exc:
        out["must_confirm"].append(f"這一份有 {len(exc)} 筆例外，符合的內建規則結果（WARN）會降成 INFO 並加標記，照樣列出；ERROR 不會降。")
    if merged:                          # QA 2026-12-23 P2-4: said before applying, not after the first compare
        out["must_confirm"].append(f"其中 {len(merged)} 筆例外不會生效（" + "、".join(f"{e['id']}→{e['rule']}" for e in merged)
                                   + "）：這幾條內建規則的結果是整組合併成一列的，這一版的例外不套用在它們上面，結果照原等級列出。")
    nets = [e for e in exc if host.on_net(e["rule"])]
    if nets:                            # coordinator 2026-12-23 (QA P2-3)
        out["must_confirm"].append(f"其中 {len(nets)} 筆例外不會生效（" + "、".join(f"{e['id']}→{e['rule']}" for e in nets)
                                   + "）：這幾條內建規則的結果是掛在 net 上的，料號例外不涵蓋掛在 net 上的結果，結果照原等級列出。")
    reps = [(r["id"], [x for x in r.get("replaces") or [] if x in rp.RULES]) for r in doc["rules"] if r.get("replaces")]
    if reps:
        out["must_confirm"].append(f"這一份有 {len(reps)} 條規則取代內建規則：新規則在同一個對象、同一條 net 同樣抓到的舊結果不會列入清單。"
                                   "原本是 ERROR 的舊結果不會拿掉，照 ERROR 列出並標明已有新規則取代；新規則被設定組關掉時不取代任何舊結果。")
    diff = [(rid, [x for x in olds if host.is_diff(x)]) for rid, olds in reps]
    if any(d for _, d in diff):
        out["must_confirm"].append("其中這幾條取代不會生效（" + "、".join(f"{rid}→{'、'.join(d)}" for rid, d in diff if d)
                                   + "）：被取代的內建規則報的是兩版之間改了什麼，規則檔的規則只看新版，舊結果全部照列。")
    flat = [(rid, host.merged_only(olds)) for rid, olds in reps]
    if any(m for _, m in flat):         # re-check 2026-12-23 M-1
        out["must_confirm"].append("其中這幾條取代不會生效（" + "、".join(f"{rid}→{'、'.join(m)}" for rid, m in flat if m)
                                   + "）：這幾條內建規則的結果是整組合併成一列的，分不出是哪幾筆，舊結果全部照列。")
    if out["against"] == "older":
        out["must_confirm"].append(f"這一份的版號 {c.entry['version']} 比使用中的 {cur_entry['version']} 舊。")
    return out


def errors_of(rules: list[dict]) -> str:
    """"（其中 ERROR 2 條）" of rules with their severity, "" when none is an ERROR."""
    n = sum(1 for r in rules if r["severity"] == "ERROR")
    return f"（其中 ERROR {n} 條）" if n else ""


def ids_of(rules: list[dict], most: int = 20) -> str:
    """The ids of up to `most` rules, ERROR first: a file of 300 rules must not fill the page (QA 2026-12-23 S-11)."""
    first = sorted(rules, key=lambda r: r["severity"] != "ERROR")
    return "、".join(r["id"] for r in first[:most]) + (f" 等 {len(rules)} 條" if len(rules) > most else "")


def apply(root, data: bytes, env: Env | None = None, source: str = "", now: float | None = None, rev=None) -> dict:
    """Store these bytes and make them the version in use. The caller has shown preview() and has the ticks; this checks again
    what must hold (the file loads, no version conflict, with `rev`: nobody changed the index since the preview). Returns the
    entry. StoreError / LoadError = nothing changed."""
    c = check(data, env)
    with _locked(root):
        idx = _read_index(root)
        _moved(idx, rev, True)
        if idx["seen"].get(c.entry["version"], c.file_sha256) != c.file_sha256:
            raise StoreError(f"這裡匯入過一份版號 {c.entry['version']} 而內容不同的規則檔，這一份沒有套用。")
        path = _file(root, c.name)
        path.parent.mkdir(parents=True, exist_ok=True)
        if not (path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == c.file_sha256):
            tmp = _write(path, data)
            if hashlib.sha256(tmp.read_bytes()).hexdigest() != c.file_sha256:
                tmp.unlink(missing_ok=True)
                raise StoreError("規則檔寫進本機之後內容對不上（磁碟或防毒軟體問題），沒有套用，現行版本不變。")
            _replace(tmp, path)
        entry = {**c.entry, "imported_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(now)), "source": source}
        idx["versions"] = [entry] + [e for e in idx["versions"] if e["name"] != c.name]
        idx["previous"] = idx.get("active") if idx.get("active") != c.name else idx.get("previous")
        idx["active"] = c.name
        idx["seen"][c.entry["version"]] = c.file_sha256
        idx["left"] = [n for n in idx["left"] if n != c.name]
        drop = [e for e in idx["versions"][KEEP:] if e["name"] not in (idx["active"], idx.get("previous"))]
        idx["versions"] = [e for e in idx["versions"] if e not in drop]
        idx["left"] = [n for n in idx["left"] if any(e["name"] == n for e in idx["versions"])]
        _write_index(root, idx)
        _sweep(root, idx, now)              # after the index no longer names them
    return entry


def use(root, name: str | None, env: Env | None = None, rev=None) -> dict | None:
    """Roll back / switch to a kept version by its name, or to none (compare without a rule file). The file is checked and
    loaded before the switch. Returns the entry now in use. The version switched away from is remembered ("left", also when it was
    switched off for none, QA 2026-12-23 S-13): the automatic fall-back of in_use() never goes back to it."""
    with _locked(root):
        idx = _read_index(root)
        _moved(idx, rev, False)
        if name is None:
            if (was := idx.get("active")) is not None:
                idx["previous"], idx["active"] = was, None
                idx["left"] = [n for n in idx["left"] if n != was] + [was]
                _write_index(root, idx)
            return None
        entry = next((e for e in idx["versions"] if e["name"] == name), None)
        if entry is None:
            raise StoreError(f"保留的版本裡沒有「{name}」。")
        data = _read_checked(root, entry)
        try:
            load(data, env or Env())
        except LoadError as e:
            raise StoreError(f"版本 {entry['version']} 這一版程式不收，沒有切換。{e.what}") from None
        if idx.get("active") != name:
            was = idx.get("active")
            idx["previous"], idx["active"] = was, name
            idx["left"] = [n for n in idx["left"] if n != name] + ([was] if was else [])
            _write_index(root, idx)
        return entry


def rebuild(root, env: Env | None = None, now: float | None = None) -> dict:
    """The index made anew from the files that are still in files/ (the index is empty, cut off or not readable; QA 2026-12-23
    P2-7). The unreadable index is kept beside it. Every file that loads becomes a kept version, newest version first; NONE is
    in use: the user picks one. Returns listing() with "note": what the user must be told (the version numbers whose files were
    cleared away earlier are forgotten: such a number could come in again with other content; re-check 2026-12-23 N-3)."""
    with _locked(root):
        d = folder(root)
        p = d / "index.json"
        if had := p.exists():
            try:
                _read_index(root)
            except StoreError as e:
                if not e.rebuild:
                    raise
                _replace(p, d / f"index.json.broken-{time.strftime('%Y%m%d-%H%M%S', time.localtime(now))}")
            else:
                raise StoreError("版本清單讀得了，不需要重建。")
        idx, found = _empty(), []
        for f in sorted((d / "files").glob("*.json")) if (d / "files").is_dir() else []:
            try:
                data = f.read_bytes()
                c = check(data, env)
            except (OSError, LoadError):
                continue
            if c.name != f.stem or c.entry["version"] in idx["seen"]:
                continue
            idx["seen"][c.entry["version"]] = c.file_sha256
            found.append({**c.entry, "imported_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(f.stat().st_mtime)), "source": "重建"})
        idx["versions"] = sorted(found, key=lambda e: version_key(e["version"]), reverse=True)
        _write_index(root, idx)
    return dict(listing(root), note=f"版本清單已經從留著的 {len(found)} 個規則檔重建{'，原本那份另存在旁邊' if had else ''}。現在沒有使用中的版本，請重新選一個。"
                "更早以前匯入過、檔案已經清掉的版號，這裡不再記得：同一個版號如果有人拿不同內容來匯入，擋不到，匯入舊版號前請先跟出檔的人確認。")


def _read_checked(root, entry: dict) -> bytes:
    p = _file(root, entry["name"])
    try:
        data = p.read_bytes()
    except OSError as e:
        raise StoreError(f"版本 {entry['version']} 的檔案讀不到（{type(e).__name__}）。") from None
    if hashlib.sha256(data).hexdigest() != entry["file_sha256"]:
        raise StoreError(f"版本 {entry['version']} 的檔案內容跟匯入時不同（被改過或壞了）。")
    return data


def export(root, entry: dict | None = None) -> tuple[str, bytes]:
    """(file name with the version, the bytes as imported) of `entry` (the one in_use() gives), left out = the version in use."""
    act = entry or listing(root)["active"]
    if act is None:
        raise StoreError("現在沒有使用中的規則檔，沒有東西可以匯出。")
    return f"rules-{_SAFE.sub('_', act['version'])}.json", _read_checked(root, act)


def skip(root, version: str) -> None:
    """"略過這一版": a shared-folder notice for this version is not shown again (5.2); a newer one still is."""
    with _locked(root):
        idx = _read_index(root)
        if version not in idx["skipped"]:
            idx["skipped"].append(version)
            _write_index(root, idx)


def notice(root, version: str, file_sha: str) -> str:
    """What a file found elsewhere (the shared folder) is to this installation: "" = say nothing, "newer", "conflict"."""
    idx = _read_index(root)
    if idx["seen"].get(version, file_sha) != file_sha:
        return "conflict"
    act = next((e for e in idx["versions"] if e["name"] == idx.get("active")), None)
    if version in idx["skipped"] or (act is not None and version_key(version) <= version_key(act["version"])):
        return ""
    return "newer"


def kept_name(path) -> str:
    """The name of a version by the path of its stored file; "" for any other file (--rulefile of the command line)."""
    p = Path(path or "")
    return p.stem if p.parent.name == "files" and p.parent.parent.name == "rulefile" else ""


def version_of(name: str) -> str:
    """rules-2026.12.20-2-1a2b3c4d -> 2026.12.20-2, also when the version is not kept any more."""
    m = re.fullmatch(r"rules-(.+)-[0-9a-f]{8}", name or "")
    return m[1] if m else name or ""


def called(f: dict) -> str:
    """What to call the file a compare was given (f = its summary "file", bridge.open_file), also when it was not loaded: its version, else
    the name of the file."""
    path = str(f.get("path") or "")
    return str(f.get("version") or version_of(kept_name(path)) or path.replace("\\", "/").rsplit("/", 1)[-1] or "（檔名不明）")


def refusal(f: dict) -> str:
    """Why that file did not run, for a sentence; "" = it ran."""
    if f.get("loaded"):
        return ""
    e = f["error"] if isinstance(f.get("error"), dict) else {}
    return f"原因：{e.get('reason') or '沒有記下來'}" + (f"（{e['code']}，位置 {e.get('where') or '不明'}）" if e.get("code") else "")


def moved(params: dict, root=None, env: Env | None = None) -> dict | None:
    """Would the next compare take another rule file than a stored compare did? params = its compare_params. None = the same one, or
    a file of the command line, which the Rule pool page has no say in. Else {"then", "now": versions, "" = no rule file,
    "skip": that compare was started with 這次不帶規則檔, "broken": there is one chosen now, but none that can be used}. The path of a
    version stays on the disk when another one is taken into use, so the fingerprint of the inputs alone (rerun.inputs_fp) does not notice."""
    given = params.get("rulefile") or ""
    then = kept_name(given)
    if given and not then:
        return None
    path, _entry, lines = in_use(root or home(), env or shipped_env())
    now = path.stem if path else ""
    return None if then == now else {"then": version_of(then), "now": version_of(now), "skip": bool(params.get("rulefile_skip")),
                                     "broken": bool(lines) and not now}


def in_use(root, env: Env | None = None) -> tuple[Path | None, dict | None, list[str]]:
    """(path of the file a compare should be given, its entry, first-page lines). None = no rule file. A version in use that
    cannot be read, was changed or no longer loads is NOT used: the newest other kept version that loads is (never one the user
    rolled back FROM), and the lines say so every time until somebody fixes it (design v1.5 section 5, start-up). The index is not rewritten here."""
    try:
        idx = _read_index(root)
    except StoreError as e:
        return None, None, [f"{e} 這次比對不帶規則檔，內建規則照常執行。"]
    act = next((e for e in idx["versions"] if e["name"] == idx.get("active")), None)
    if act is None:
        if idx.get("active"):           # the index names a version it does not keep: say it, never silently no rule file
            return None, None, [f"版本清單記的使用中規則檔「{idx['active']}」不在保留的版本裡（清單被改過或壞了）：這次比對不帶規則檔，"
                                "內建規則照常執行。請到規則檔那一區重新選一個版本。"]
        return None, None, []

    def good(entry) -> str:
        try:
            _load(_read_checked(root, entry), env or Env())
            return ""
        except StoreError as e:
            return str(e)
        except LoadError as e:
            return e.what
    why = good(act).rstrip("。")              # said in brackets below
    if not why:
        return _file(root, act["name"]), act, []
    for e in idx["versions"]:           # newest import first; never one the user switched away from by hand
        if e["name"] != act["name"] and e["name"] not in idx["left"] and not good(e):
            return _file(root, e["name"]), e, [f"使用中的規則檔 {act['version']} 不能用（{why}），這次改用保留的版本 {e['version']}"
                                               f"（{e.get('imported_at', '')} 匯入）。請重新匯入 {act['version']} 或退回別的版本。"]
    return None, None, [f"使用中的規則檔 {act['version']} 不能用（{why}），也沒有可以自動改用的版本：這次比對不帶規則檔，內建規則照常執行。"]
