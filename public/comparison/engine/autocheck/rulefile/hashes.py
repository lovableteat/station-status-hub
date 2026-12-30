"""The hashes of spec section 5 (and 4, `base`). Written from the spec text; tools/refhash_v10.py is not imported.

General rules (spec 5): as written in the file, no defaults filled in; arrays keep the file order unless the spec says
"sorted" (then the 64-character hashes are sorted as strings); "explanation removed" = keys starting with x_ dropped at
every level, except the keys of pin_map, which are pin numbers; "only if written" = no key when the file has none."""
from __future__ import annotations

from .jcs import H

JUDGE_KEYS = ("target", "applies", "params", "when", "expect", "list")
SHARED_KEYS = ("id", "rev", "severity", "replaces")


def strip(o, _keep: bool = False):
    if isinstance(o, dict):
        return {k: strip(v, k == "pin_map") for k, v in o.items() if _keep or not k.startswith("x_")}
    if isinstance(o, list):
        return [strip(v) for v in o]
    return o


def pick(o: dict, keys) -> dict:
    return {k: o[k] for k in keys if k in o}


def file_hash(doc: dict) -> str:                                     # 5.1
    return H({k: v for k, v in doc.items() if k != "sha256"})


def table_content(t: dict) -> str:                                   # 5.2
    return H({"kind": "table", "body": strip(pick(t, ("key", "cols", "pin_map", "ignore", "rows")))})


def table_signed(t: dict) -> str:
    return H({"kind": "table_signed", "content": table_content(t), "source": t["source"]})


def fact_content(f: dict, fact_types: dict) -> str:                  # 5.3
    return H({"kind": "fact", "body": strip(pick(f, ("part", "pin", "fact", "value", "cond"))), "type": strip(fact_types[f["fact"]])})


def fact_signed(f: dict, fact_types: dict) -> str:
    return H({"kind": "fact_signed", "content": fact_content(f, fact_types), "source": f["source"]})


def judge_body(j: dict) -> dict:                                     # 5.4: one copy, the judging fields only
    b = strip(pick(j, JUDGE_KEYS))
    if isinstance(b.get("params"), dict):
        b["params"] = {n: ({k: v for k, v in p.items() if k != "note"} if isinstance(p, dict) else p) for n, p in b["params"].items()}
    return b


def leaves(j: dict):
    """(fixed path, leaf condition) of every leaf of when / expect of one copy, any included, in file order."""
    for seg in ("when", "expect"):
        for i, c in enumerate(j.get(seg) or []):
            if isinstance(c, dict) and "any" in c:
                for k, s in enumerate(c["any"]):
                    yield "%s[%d].any[%d]" % (seg, i, k), s
            else:
                yield "%s[%d]" % (seg, i), c


def fact_refs(j: dict) -> list[tuple[str, str]]:
    """5.6: fixed path -> fact name of every `fact` measure reference of one copy; static, nothing short-circuits."""
    out = []
    for path, c in leaves(j):
        if c.get("m") == "fact":
            out.append((path + ".L", c["a"]["name"]))
        if isinstance(c.get("v"), dict) and c["v"].get("m") == "fact":
            out.append((path + ".R", c["v"]["a"]["name"]))
    if isinstance(j.get("list"), dict) and j["list"].get("m") == "fact":
        out.append(("list", j["list"]["a"]["name"]))
    return out


def col_refs(j: dict) -> set:
    return {c["v"]["col"] for _, c in leaves(j) if isinstance(c.get("v"), dict) and "col" in c["v"]}


def deps(j: dict, doc: dict) -> dict:
    ft = doc.get("fact_types", {})
    names = sorted({n for _, n in fact_refs(j)})
    tabs = [j["target"]["table"]] if "table" in j.get("target", {}) else []
    return {"tables": {n: table_content(doc["tables"][n]) for n in tabs},
            "facts": {n: {"type": strip(ft[n]), "items": sorted(fact_content(f, ft) for f in doc.get("facts", []) if f.get("fact") == n)} for n in names}}


def rule_hash(r: dict, doc: dict) -> str:
    return H({"kind": "rule", **pick(r, SHARED_KEYS), "body": judge_body(r), "deps": deps(r, doc)})


def fallback_hash(r: dict, doc: dict) -> str:
    return H({"kind": "fallback", **pick(r, SHARED_KEYS), "body": judge_body(r["fallback"]), "deps": deps(r["fallback"], doc)})


def tune_hash(t: dict) -> str:                                       # 5.7
    return H({"kind": "tune", "body": strip(pick(t, ("id", "key", "add", "remove", "base")))})


def exception_hash(e: dict) -> str:
    return H({"kind": "exception", "body": strip({k: v for k, v in e.items() if k not in ("reason", "signed")})})


def base_hash(key: str, builtin_values) -> str:                      # section 4
    return H({"kind": "tune_base", "key": key, "values": sorted(set(builtin_values))})


def object_hash(r: dict, doc: dict, run: str, *, row_key: str | None = None, candidates: dict | None = None, whole_part: bool = False) -> str:
    """5.6, one per row of result. run: "main" | "fallback". row_key: the table row's spec pin number. candidates:
    {fixed path: [indexes into facts]} = all candidates of spec 3.6 before F02. whole_part: one of the three whole-part results."""
    j = r if run == "main" else r["fallback"]
    ft = doc.get("fact_types", {})
    table, facts = None, {}
    if not whole_part:
        if "table" in j["target"]:
            t = doc["tables"][j["target"]["table"]]
            row = next(x for x in t["rows"] if x[t["key"]] == row_key)
            table = {"key": t["key"], "cols": {c: strip(t["cols"][c]) for c in col_refs(j) if c in t["cols"]}, "row": strip(row)}
            if row_key in t.get("pin_map", {}):
                table["pin_map"] = {row_key: t["pin_map"][row_key]}
        for path, name in fact_refs(j):
            facts[path] = {"name": name, "items": sorted(fact_content(doc["facts"][i], ft) for i in (candidates or {}).get(path, []))}
    return H({"kind": "object", "run": run, "rule": {**pick(r, SHARED_KEYS), "body": judge_body(j)}, "table": table, "facts": facts})
