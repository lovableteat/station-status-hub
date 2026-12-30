"""`autocheck ds ...`: thin shell over the library (CLI + bat in phase 1, no UI page yet)."""
from __future__ import annotations

import shutil
from pathlib import Path

from . import convert
from .compile import publish
from .seed import seed_doc
from .sign import sign
from .validate import validate


def _load(path: str) -> dict:
    p = Path(path)
    if p.suffix.lower() == ".json":
        return convert.read_json(p)
    doc, warns = convert.read_xlsx(p)
    for w in warns:
        print("  note:", w)
    return doc


def _save(doc: dict, path: str) -> None:
    p = Path(path)
    if p.exists():
        bak = p.with_name(p.stem + ".bak" + p.suffix)
        shutil.copy2(p, bak)
        print(f"  備份 {bak.name}")
    (convert.write_json if p.suffix.lower() == ".json" else convert.write_xlsx)(doc, p)
    print(f"  寫入 {p}")


def _default_compiled(args) -> Path:
    from ..config import DEFAULT, load_config
    cfg = load_config(getattr(args, "config", None), with_datasheet_lib=False)     # a broken live file can be replaced
    rel = (cfg.get("datasheet_lib", {}) or {}).get("path") or "ds_compiled.yaml"
    p = Path(rel)
    return p if p.is_absolute() else DEFAULT.parent / p


def run(args) -> int:
    act = args.ds_cmd
    if act == "convert":
        doc = _load(args.src)
        _save(doc, args.out)
        return 0
    if act == "migrate":
        doc, notes = convert.migrate(_load(args.src))
        for n in notes:
            print("  ", n)
        _save(doc, args.out or args.src)
        return 0
    if act == "seed":
        from ..config import DEFAULT
        lib = Path(args.lib) if args.lib else DEFAULT.parent / "i2c_devices.yaml"
        doc = seed_doc(lib, _load(args.src) if args.src and Path(args.src).exists() else None)
        _save(doc, args.out)
        return 0
    if act == "validate":
        issues = validate(_load(args.src))
        for x in issues:
            print(x.text())
        n = {lv: sum(1 for x in issues if x.level == lv) for lv in ("ERROR", "DRAFT", "WARN")}
        print(f"ERROR {n['ERROR']}（擋發布）  DRAFT {n['DRAFT']}（草稿列，簽之前要修）  WARN {n['WARN']}")
        return 1 if n["ERROR"] else 0
    if act == "sign":
        doc = _load(args.src)
        bad = {(x.sheet, x.row) for x in validate(doc) if x.level in ("ERROR", "DRAFT") and x.row}
        res = sign(doc, set(filter(None, (args.resign or "").split(","))), args.mark_stale, skip=bad)
        for k, label in (("signed", "已寫雜湊"), ("stale", "失效待重簽"), ("problems", "沒簽")):
            for x in res[k]:
                print(f"  {label}: {x}")
        print(f"寫雜湊 {len(res['signed'])} 列，失效 {len(res['stale'])} 列，有問題 {len(res['problems'])} 列")
        if res["signed"] or (args.mark_stale and res["stale"]):
            _save(doc, args.out or args.src)
        return 0
    if act == "compile":
        out = Path(args.out) if args.out else _default_compiled(args)
        from ..checks.i2c_map import lib_paths
        from ..config import load_config
        builtin, _ = lib_paths(load_config(args.config, with_datasheet_lib=False))      # the file this config's engine reads
        ok, msgs = publish(_load(args.src), out, builtin)
        for m in msgs:
            print(m)
        return 0 if ok else 1
    raise SystemExit(f"unknown ds action {act}")


def add_parser(sub) -> None:
    ds = sub.add_parser("ds", help="datasheet library (Excel master): convert / migrate / seed / validate / sign / compile")
    s = ds.add_subparsers(dest="ds_cmd", required=True)
    c = s.add_parser("convert", help="xlsx <-> json (by file extension), lossless")
    c.add_argument("src")
    c.add_argument("out")
    m = s.add_parser("migrate", help="template v0.2 -> phase-1 columns (POWER_DOMAIN / STRAP package_id, I2C extra columns)")
    m.add_argument("src")
    m.add_argument("--out")
    d = s.add_parser("seed", help="add the built-in I2C library (config/i2c_devices.yaml) as seed rows S0001..")
    d.add_argument("out")
    d.add_argument("--src", help="existing library to add the seeds to (default: a blank library)")
    d.add_argument("--lib", help="I2C yaml (default: config/i2c_devices.yaml)")
    v = s.add_parser("validate", help="list problems; exit 1 when something blocks publishing")
    v.add_argument("src")
    g = s.add_parser("sign", help="write the hash of rows an RD marked 已簽核 (簽核人 + 簽核日 filled, hash empty)")
    g.add_argument("src")
    g.add_argument("--out")
    g.add_argument("--resign", help="part_ids re-checked by the RD: re-hash their 已簽核 rows even when stale (P0001,P0004)")
    g.add_argument("--mark-stale", action="store_true", help="write 失效待重簽 into rows whose hash no longer matches")
    k = s.add_parser("compile", help="validate + compile + atomic publish of the compiled yaml the engine reads")
    k.add_argument("src")
    k.add_argument("--out", help="default: config datasheet_lib.path (config/ds_compiled.yaml)")
    k.add_argument("--config")
    ds.set_defaults(func=run)
