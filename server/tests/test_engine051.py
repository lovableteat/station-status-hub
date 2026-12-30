"""Portable engine contracts, including optional comparison to a read-only desktop distribution."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
import pytest

from autocheck_api.app import create_app, DEFAULT_DIR

FIXTURES = DEFAULT_DIR.parents[1] / "tests/comparison/fixtures"
sys.path.insert(0, str(FIXTURES))
from board_051 import build, inputs
from board_054 import write_features

DESKTOP = Path(os.environ.get("AUTOCHECK_DESKTOP", DEFAULT_DIR / "engine"))
REFERENCE = DESKTOP.parent / "desktop-result-EVT_vs_DVT"


def binary(result, key):
    return base64.b64decode(next(x["bytes"] for x in result["artifacts"] if x["key"] == key))


@pytest.fixture(scope="module")
def app():
    # A second app must receive page events even if the Python wrappers are already installed.
    create_app(token="").state.engine.load()
    app = create_app(token="")
    app.state.engine.load()
    return app


def cells(sheet):
    return {cell.coordinate: cell.value for row in sheet for cell in row if cell.value is not None}


def test_the_drawing_marks_the_page_mirrors(app):
    """tests/comparison/bomPage.test.mjs holds the page's marksOf() to the same file: the two cannot drift apart unseen."""
    import copy
    from autocheck import lookup
    from autocheck.config import _merge, load_config
    from autocheck.stuffing import StuffingError
    cases = json.loads((FIXTURES / "dnp_marks.json").read_text(encoding="utf8"))
    assert len(cases) >= 15
    for case in cases:
        cfg = load_config(None)
        _merge(cfg, {"dnp": copy.deepcopy(case["dnp"])})
        try:
            marks = lookup.dnp_of(cfg)
        except StuffingError:
            marks = None
        assert marks == case["marks"], case["dnp"]


# features_sku: the no-BOM feature board with the SKU columns chosen by hand, as the page's 上件組合（SKU） picker sends them.
SKU_CASE = {"skuA": "SKU_A", "skuB": "SKU_B"}


@pytest.mark.parametrize("case", ["parity", "extended", "features", "features_nobom", "features_sku"] + (["reference"] if REFERENCE.is_dir() else []))
def test_desktop_contract(app, tmp_path, case):
    for side, label in zip("ab", ["EVT", "DVT"]):
        if case == "reference":
            shutil.copytree(DESKTOP.parent / "boards" / label, tmp_path / side)
        elif case.startswith("features"):
            write_features(tmp_path / side, side == "b", case == "features")
        else:
            build(tmp_path / side, side == "b", case == "extended")
    payload, parts = inputs(tmp_path)
    payload["structuredProgress"] = True
    if case == "features_sku":
        payload.update(SKU_CASE)
    with TestClient(app) as client:
        response = client.post("/api/autocheck/run", data={"request": json.dumps(payload)},
                               files={k: (k, data) for k, data in parts.items()})
    frames = [json.loads(line) for line in response.iter_lines()]
    assert "result" in frames[-1], str(frames[-1])[:250]
    web = frames[-1]["result"]
    events = [f["progress"] for f in frames[:-1]]
    assert sorted(set(e["step"] for e in events)) == [1, 2, 3, 4, 5], events
    assert events[-1]["percent"] == 100
    assert len(events[-1]["sides"]) == 2
    assert [e["percent"] for e in events] == sorted(e["percent"] for e in events)
    info = web["engine051"]
    assert web["rows"] and web["findings"] and not web.get("partial")
    for side in "ab":
        clean = binary(web, "schematic_clean_" + side)
        descriptor = json.loads(binary(web, "viewer"))["sides"][side]
        assert descriptor["sha256"] == hashlib.sha256(clean).hexdigest()
        assert descriptor["bytes"] == len(clean)
        assert info["manifest"][side]["files"]["pdf"]["sha256"] == hashlib.sha256((tmp_path / side / "board_sch.pdf").read_bytes()).hexdigest()
    assert len(json.loads(binary(web, "viewer"))["sides"]) == 2
    assert str(tmp_path) not in json.dumps([info, web["bomLookup"]], ensure_ascii=False).replace("\\\\", "\\")
    if case == "extended":
        assert "SYMBOL_PINS_CHANGED" in {r["rule"] for r in web["rows"]}
        assert "TP101" in info["downgradeSnapshot"]["tp"]["refdes"]
        assert "X101" in info["downgradeSnapshot"]["coupon"]["excludable"]
        assert "金手指 GF1" in str(info["inputNotes"]) and "SKU_A" in str(info["inputNotes"])
        assert any(p["company_pn"]["A"] != p["company_pn"]["B"] for p in web["bomLookup"]["parts"])
    sku = [SKU_CASE["skuA"], SKU_CASE["skuB"]] if case == "features_sku" else []
    direct = subprocess.run([sys.executable, "-B", str(FIXTURES / "direct_051.py"), str(DESKTOP.resolve()),
                             web["meta"]["generated"], info["runId"], *sku], cwd=tmp_path, capture_output=True,
                            text=True, encoding="utf8", timeout=300)
    assert direct.returncode == 0, direct.stderr
    out = tmp_path / "direct"
    expected = json.loads((out / "expected.json").read_text(encoding="utf8"))
    files = {a["name"]: base64.b64decode(a["bytes"]) for a in web["artifacts"]}
    web["bom_compare"] = json.loads(binary(web, "bom_compare"))
    if case.startswith("features"):
        rules = {f["rule"] for f in web["findings"]}
        assert {"GND_WORD_NONZERO", "VOLT_TRACE_CONFLICT", "PIN_SWAP_EQUIV", "PINS_SWAPPED"} <= rules, rules
        lowered = [r for r in web["rows"] if r["dgReason"] == "Power"]
        assert {r["toolSeverity"] for r in lowered} >= {"WARN", "INFO"} and {r["severity"] for r in lowered} == {"INFO"}
        assert any(f.get("power_part") and f.get("tool_severity") == "WARN" for f in web["findings"])
        notes = info["inputNotes"]
        assert "腳名外包反斜線" in str(notes["lines"])
        assert notes["skuAlert"] == "；".join(notes["alerts"]) and set(notes["alerts"]) <= set(notes["lines"])
        volts = files["volt_source_DVT.csv"].decode("utf8")
        assert all(word in volts for word in ("等電位", "無上游路徑", "來源衝突")), volts
        tree = files["power_tree_DVT.html"].decode("utf8")
        assert "電壓衝突" in tree and "電壓來源: 電壓衝突" not in tree
        if case == "features_nobom":
            assert {"STUFF_MARK_CONFLICT", "NON_MLCC_RATIO"} <= rules and "有未上件的直通件" in volts
            starts = ("尚未指定 SKU 上件組合", "上件標示互相矛盾", "零件值寫不上件")
            assert len(notes["alerts"]) == 3 and all(a.startswith(s) for a, s in zip(notes["alerts"], starts)), notes["alerts"]
        elif case == "features_sku":
            assert not any(a.startswith("尚未指定 SKU 上件組合") for a in notes["alerts"]), notes["alerts"]
        else:
            assert "MLCC_DERATING" in rules and "電阻追蹤" in volts and "上界" in volts
    for name, value in expected.items():
        if isinstance(value, list):
            assert len(web[name]) == len(value)
            for i, row in enumerate(value):
                assert web[name][i] == row, (name, i)
        else:
            assert web[name] == value, name
    actual = load_workbook(io.BytesIO(binary(web, "xlsx")))
    wanted = load_workbook(out / "AutoCheck_tracker_EVT_vs_DVT.xlsx")
    assert actual.sheetnames == wanted.sheetnames
    assert web["meta"]["config_hash"] in actual["版本資訊"]["B3"].value
    assert actual["版本資訊"]["B5"].value == "AutoCheck_EVT_vs_DVT_schematic_DVT.pdf"
    for address in ("B3", "B5"):
        wanted["版本資訊"][address] = actual["版本資訊"][address].value
    for sheet in actual:
        assert cells(sheet) == cells(wanted[sheet.title]), sheet.title
    if case.startswith("features"):
        assert "電壓來源表 (DVT)" in actual.sheetnames
    # Every report file both sides write by the same name. Tables and text match byte for byte; the pages differ only by
    # the link to the desktop's own local viewer and the time they were written.
    local = re.compile(r"http://localhost:\d+/app/static/_review/[0-9a-f]+/")
    stamp = re.compile(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?")
    compared = 0
    for path in sorted(out.iterdir()):
        if path.name not in files or path.suffix not in (".csv", ".txt", ".html", ".drawio"):
            continue
        mine, theirs = files[path.name], path.read_bytes()
        if path.suffix in (".html", ".drawio"):
            mine, theirs = [stamp.sub("", local.sub("", x.decode("utf8"))) for x in (mine, theirs)]
        assert mine == theirs, path.name
        compared += 1
    assert compared >= 6, sorted(files)
    print(case, "findings", len(web["findings"]), "rows", len(web["rows"]), "sheets", len(actual.sheetnames),
          "cells", sum(len(cells(s)) for s in actual), "lookup bytes",
          len(json.dumps(web["bomLookup"], ensure_ascii=False, separators=(",", ":")).encode()))
    if case == "reference":
        original = json.loads((REFERENCE / "findings_EVT_vs_DVT.json").read_text(encoding="utf8"))
        for f in original["findings"]:
            f["detail"] = f["detail"].replace("AutoCheck\\datasheets", "datasheets")
        assert original["findings"] == web["findings"]
        original_bom = json.loads((REFERENCE / "bom_compare_EVT_vs_DVT.json").read_text(encoding="utf8"))
        for side in original_bom["sides"].values():
            side["bom_file"] = side["bom_file"].replace("\\", "/").split("/")[-1]
        assert original_bom == web["bom_compare"]


def test_profiles_export_force_gaps_and_gp(app):
    from autocheck import rulepool as rp
    from autocheck.model import Design, Primitive, Part, BomItem
    from autocheck.checks.diff import diff_designs
    from autocheck.config import load_config

    def request(action, **fields):
        return app.state.engine.run("rulepool", dict(action=action, **fields), {})

    def design(label, symbol):
        d = Design(label)
        d.primitives[symbol] = Primitive(symbol, {"A": ["1"], "B": ["2"]}, {"VALUE": symbol})
        d.parts["L1"] = Part("L1", symbol)
        d.bom = {"L1": BomItem("SAME", "", "SERIES-1001", 1, ["L1"])}
        d.nets = {"IN": [("L1", "1")], "OUT": [("L1", "2")]}
        d.pin_net = {("L1", "1"): "IN", ("L1", "2"): "OUT"}
        return d

    cfg = load_config()
    a, b = design("A", "IND-1uH-GP"), design("B", "IND-10uH")
    def grade():
        return next(f.severity for f in diff_designs(a, b, cfg, {}) if f.rule == "PART_SYMBOL_CHANGED")
    assert grade() == "WARN"
    cfg["gp_suffix"] = {"enabled": True}
    assert grade() == "WARN"        # a changed value is never lowered, a pure rename is
    b = design("B", "IND-1000nH")
    assert grade() == "INFO"
    desc = request("describe")
    assert {r["id"] for r in desc["rules"]} == set(rp.RULES)
    assert desc["lockedOptions"] == {}
    kept = request("validate", profile=rp.new_profile("測試", options={"gp_keep_warn": False}))["profile"]
    assert kept["options"]["gp_keep_warn"] is False
    p = rp.new_profile("測試", ["PINS_SWAPPED"])
    evaluation = request("evaluate", profile=p)
    assert evaluation["unconfirmed"] and evaluation["needs_confirm"]["PINS_SWAPPED"]
    validated = request("validate", profile=p, confirm=True)
    assert not request("evaluate", profile=p, confirmations=validated["confirmations"])["unconfirmed"]
    exported = request("export", profile=p)
    assert exported == {"profile": rp._plain(p), "content_sha": rp.content_sha(p)}
    copy = request("import", profile=json.dumps(exported["profile"]), existingNames=[p["name"]])["profile"]
    assert copy["name"] != p["name"] and copy["profile_id"] != p["profile_id"]
    assert copy["disabled_rule_ids"] == p["disabled_rule_ids"]
    with pytest.raises(ValueError, match="管理員"):
        request("force_step", profile=p, rule="BOM_DUP_REFDES", turnOn=False)
    admin = request("force_step", profile=p, rule="BOM_DUP_REFDES", turnOn=False, isAdmin=True)["profile"]
    assert admin["options"]["dev_unlock"] and "BOM_DUP_REFDES" in admin["disabled_rule_ids"]
    with pytest.raises(ValueError, match="管理員"):
        request("validate", profile=admin)
    config = "i2c: {enabled: false}"
    rule = desc["switches"]["i2c.enabled"]["rules"][0]
    with pytest.raises(ValueError, match="管理員"):
        request("force_step", profile=p, config=config, rule=rule, turnOn=True)
    forced = request("force_step", profile=p, rule=rule, turnOn=True, config=config, isAdmin=True)["profile"]
    assert forced["schema_version"] == 2 and forced["force_on"] == ["i2c.enabled"]
    imported = request("import", profile=forced)
    assert imported["note"] and not imported["profile"].get("force_on") and not imported["profile"]["options"]["dev_unlock"]
    cancelled = request("force_cancel", profile=forced, switch="i2c.enabled", config=config, isAdmin=True)["profile"]
    assert "force_on" not in cancelled and cancelled["schema_version"] == 1


@pytest.mark.parametrize("cross", ["off", "on"])
@pytest.mark.parametrize("ref, old, new, changed", [
    ("L1", ("IND-1D5UH-34-GP", ""), ("IND-2D2UH-10-GP", ""), True),
    ("PL1", ("COIL-D47UH-3-GP", ""), ("COIL-1UH", ""), True),
    ("L1", ("IND-A-GP", "CHIP IND 1uH 20% 0603"), ("IND-B", "CHIP IND 10uH 20% 0603"), True),
    ("FB1", ("BEAD-A-GP", "BEAD 120OHM 0402"), ("BEAD-B", "BEAD 600OHM 0402"), True),
    ("R1", ("10KR2F-2-GP", ""), ("100KR2F", ""), True),
    ("R1", ("4K7R2J-2-GP", ""), ("10KOhm", ""), True),
    ("R1", ("4.7K 0402", ""), ("10K 0402", ""), True),
    ("C1", ("SCD1U16V2KX-3-GP", ""), ("SC1U16V2KX-3-GP", ""), True),
    ("C1", ("SC-A-GP", "MLCC 0.1UF/25V(0402)X7R"), ("SC-B", "MLCC 0.1UF/10V(0402)X7R"), True),
    ("L1", ("IND-1uH-GP", ""), ("IND-1uH", ""), False),
    ("R1", ("10KR2F-2-GP", ""), ("10KR2F", ""), False),
    ("R1", ("2R2J-2-GP", ""), ("2.2OHM", ""), False),
    ("U1", ("NCT75MNR2G-GP", ""), ("NCT75MNR2G", ""), False),
])
def test_a_known_value_change_is_never_lowered(app, cross, ref, old, new, changed):
    """2026-12-17: a changed inductor, bead, resistor or capacitor was listed as INFO."""
    from autocheck.model import Design, Primitive, Part, BomItem
    from autocheck.checks.diff import diff_designs
    from autocheck.config import load_config

    def design(label, symbol, desc):
        d = Design(label)
        d.primitives[symbol] = Primitive(symbol, {"A": ["1"], "B": ["2"]}, {"VALUE": symbol})
        d.parts[ref] = Part(ref, symbol)
        d.bom = {ref: BomItem("SAME", desc, "SERIES-1001", 1, [ref])}
        d.nets = {"IN": [(ref, "1")], "OUT": [(ref, "2")]}
        d.pin_net = {(ref, "1"): "IN", (ref, "2"): "OUT"}
        return d

    cfg = load_config()
    cfg["cross_design"] = dict(cfg["cross_design"], mode=cross)
    rows = []
    for lowering in (False, True):
        cfg["gp_suffix"] = {"enabled": lowering}
        found = diff_designs(design("A", *old), design("B", *new), cfg, {})
        rows.append([(f.severity, f.detail) for f in found if f.rule == "PART_SYMBOL_CHANGED"])
    if changed:
        assert rows[0][0][0] == "WARN" and rows[0] == rows[1]       # same text too, so a stored reply still fits
    else:
        assert [severity for severity, _ in rows[1]] in (["INFO"], [])


def test_the_built_in_set_lists_power_parts_as_info(app, tmp_path):
    """2026-12-17: the built-in set left wiring and voltage rows of Power parts out of the list. Since 0.5.4 (upstream v0.5.2)
    they are listed for every profile, lowered to INFO and marked Power, and Rule pool "Power 料" keeps their own severity."""
    from autocheck import rulepool
    for side in "ab":
        build(tmp_path / side, side == "b", extended=False)
    for name, text in [("chip", "primitive 'PWR_IC';\npin\n  'A':\n    PIN_NUMBER='(1)';\n  'B':\n    PIN_NUMBER='(2)';\nend_pin;\nbody\nVALUE='PWR_IC';\nend_body;\nend_primitive;\n"),
                       ("xprt", "PART_NAME\nPU901 'PWR_IC':;\nP_PATH=':page1_POWER';\n"),
                       ("xnet", "NET_NAME\n'PWR_X'\nNODE_NAME PU901 1\n\n 'A':;\nNET_NAME\n'PWR_Y'\nNODE_NAME PU901 2\n\n 'B':;\n")]:
        with (tmp_path / "b" / ("pst" + name + ".dat")).open("a") as stream:
            stream.write(text)
    payload, parts = inputs(tmp_path)

    def power(rows):
        return {r["rule"]: r for r in rows if r["refdes"] and all(x.startswith("PU") for x in r["refdes"])}

    built_in = app.state.engine.run("run", payload, parts)
    shown = power(built_in["rows"])
    assert {"PART_ADDED", "SINGLE_PIN_NET"} <= set(shown) and not power(built_in["heldRows"])
    assert all(r["severity"] == "INFO" and r["dgReason"] == "Power" for r in shown.values())
    assert any(r["toolSeverity"] != "INFO" for r in shown.values()), "the tool severity is kept for the switch"
    snapshot = built_in["engine051"]["downgradeSnapshot"]
    assert "power" in snapshot
    payload["options"]["ruleProfile"] = rulepool.new_profile("測試", options={"include_power": True})
    listed = power(app.state.engine.run("run", payload, parts)["rows"])
    assert set(listed) == set(shown)
    assert all(r["severity"] == r["toolSeverity"] and r["dgReason"] == "" for r in listed.values())
    cfg = {"compare": {"power_parts": built_in["engine051"]["powerParts"]}}
    for row in shown.values():
        stored = {"規則": row["rule"], "RefDes": ", ".join(row["refdes"]), "判定位置號": row["refdesAll"]}
        assert rulepool.live_hidden(stored, None, cfg, snapshot) == "", "a run that lists Power parts hides none of them"
        assert rulepool.live_hidden(stored, None, cfg) == "power", "a run before 0.5.2 keeps them hidden as it did"
    # The Excel download follows the page's Power switches; without them it keeps the rows as the compare listed them.
    data = dict(rows=built_in["rows"], engine051=built_in["engine051"], template=dict(part="t"))
    for power_switch, want in [(None, "INFO"), ([True, True], "tool")]:
        switches = dict(tp_review=True, coupon_review=True, **({"power": power_switch} if power_switch else {}))
        tracker = app.state.engine.run("tracker", dict(data, switches=switches), {"t": binary(built_in, "xlsx")})
        book = load_workbook(io.BytesIO(base64.b64decode(tracker["bytes"])))
        assert "Power 件：" + ("列入審查" if power_switch else "降為 INFO") in book["版本資訊"]["B6"].value
        lines = book["追蹤表"].values
        names = list(next(lines))
        actual = {line[names.index("追蹤 Key")]: line[names.index("嚴重度")] for line in lines}
        assert all(actual[r["key"]] == ("INFO" if want == "INFO" else r["toolSeverity"]) for r in shown.values())


NOT_FOLLOWED = "尚未套用的設定"      # 版本資訊 label of browser_bridge.NOT_FOLLOWED


def _download(engine, source, profile, **extra):
    """The Excel download as the page asks for it: the listed rows, the rows the compare held back, and the set in use."""
    from autocheck import rulepool
    options = rulepool.options_of(profile)
    data = dict(rows=source["rows"], heldRows=source["heldRows"], engine051=source["engine051"], generated=source["meta"]["generated"],
                switches={key: options[key] for key in ("tp_review", "coupon_review")}, ruleProfile=profile, template=dict(part="t"))
    data.update(extra)
    return load_workbook(io.BytesIO(base64.b64decode(engine.run("tracker", data, {"t": binary(source, "xlsx")})["bytes"])))


def _tracked(book):
    """(headers, 追蹤 Key -> {header: value}) of 追蹤表."""
    lines = book["追蹤表"].values
    names = list(next(lines))
    return names, {line[names.index("追蹤 Key")]: dict(zip(names, line)) for line in lines if line[names.index("追蹤 Key")]}


def _about(book):
    """版本資訊 as label -> text."""
    return {line[0]: line[1] for line in book["版本資訊"].values if line[0]}


def test_the_downloaded_copy_follows_the_set_in_use(app, tmp_path):
    """The page sends its current set with the download. A row that set takes off the review list stays in the sheet as 不適用
    under the column 目前設定適用 and is left out of the counts; with the settings of the compare the stored copy is handed out
    as it is. Older web results did not keep the alternate -GP and PC capacitor states."""
    from autocheck import livestate, review, rulepool
    from autocheck.checks import input_notes
    engine = app.state.engine
    for side in "ab":
        build(tmp_path / side, side == "b", True)
    payload, parts = inputs(tmp_path)
    first = engine.run("run", payload, parts)
    rule_of = {row["key"]: row["rule"] for row in first["rows"]}
    off = sum(rule == "PART_ADDED" for rule in rule_of.values())
    assert off and not first["heldRows"]
    # The reply copy with nothing rewritten: the stored sheet plus the two reply-source columns at the right end.
    plain = load_workbook(io.BytesIO(base64.b64decode(engine.run(
        "tracker", dict(rows=first["rows"], template=dict(part="t")), {"t": binary(first, "xlsx")})["bytes"])))
    stored_names, stored = _tracked(plain)
    assert review.VALID_COL not in stored_names and stored_names[-2:] == ["回覆來源", "批次編號"]

    # The set of the compare: nothing to follow, so no column and no "rewritten" line.
    same = _download(engine, first, None)
    assert same.sheetnames == plain.sheetnames and all(cells(sheet) == cells(plain[sheet.title]) for sheet in same)
    assert "下載時依目前設定重寫" not in _about(same)["審核開關"] and review.VALID_COL not in _about(same)

    # One rule switched off after the compare.
    without = rulepool.new_profile("審查", ["PART_ADDED"])
    book = _download(engine, first, without)
    names, lines = _tracked(book)
    assert names == [*stored_names[:-2], review.VALID_COL, *stored_names[-2:]] and set(lines) == set(stored)
    for key, line in lines.items():
        gone = rule_of[key] == "PART_ADDED"
        assert line[review.VALID_COL] == ("否" if gone else "是"), key
        assert line["嚴重度"] == (review.NOT_VALID if gone else stored[key]["嚴重度"]), key
    about = _about(book)
    assert about[review.VALID_COL] == (f"Excel 的列數跟比對當時一樣（{len(stored)} 列），其中 {off} 列目前設定下不適用，"
                                       f"嚴重度寫「不適用」，不算進統計。" + review.PDF_LINE)
    assert "-GP 符號名變更：維持 WARN；PC 電容：算去耦證據" in about["審核開關"] and "下載時依目前設定重寫" in about["審核開關"]
    assert NOT_FOLLOWED not in about
    severity = get_column_letter(names.index("嚴重度") + 1)
    counts = [cell.value for row in book["統計"] for cell in row if isinstance(cell.value, str) and "追蹤表!" in cell.value]
    assert counts and all(f"追蹤表!${severity}$" in formula for formula in counts), "every count leaves the 不適用 rows out"
    assert any(formula.endswith(f'"<>{review.NOT_VALID}")') for formula in counts)

    # The same rule switched off at the compare: its rows are not in the sheet, and the copy says how many the list has more.
    payload["options"]["ruleProfile"] = without
    held = engine.run("run", payload, parts)
    assert len(held["heldRows"]) == off and len(held["rows"]) == len(first["rows"]) - off
    back = _download(engine, held, None)
    names, lines = _tracked(back)
    assert names[-3] == review.VALID_COL and len(lines) == len(held["rows"])
    assert {line[review.VALID_COL] for line in lines.values()} == {"是"}
    assert _about(back)[review.VALID_COL] == (f"Excel 的列數跟比對當時一樣（{len(lines)} 列）；審查頁另有 {off} 筆不在這份 Excel，"
                                              f"重跑比對後才會有。" + review.PDF_LINE)
    assert review.VALID_COL not in _tracked(_download(engine, held, without))[0], "its own set: the stored copy"

    # Since 0.5.5 TP / Coupon OFF omits the rows the previous version marked instead. Compare every other cell
    # with the old switches-only caller, following the formula to the new worksheet position.
    lowered = rulepool.new_profile("審查", options=dict(tp_review=False, coupon_review=False))
    hidden_copy = _download(engine, first, lowered)
    names, lines = _tracked(hidden_copy)
    alone = dict(rows=first["rows"], engine051=first["engine051"], generated=first["meta"]["generated"], template=dict(part="t"),
                 switches=dict(tp_review=False, coupon_review=False))
    old_names, old = _tracked(load_workbook(io.BytesIO(base64.b64decode(
        engine.run("tracker", alone, {"t": binary(first, "xlsx")})["bytes"]))))
    assert old_names == stored_names and sorted(names) == sorted([*stored_names, review.VALID_COL])
    hidden = {key for key, line in old.items() if line["說明 (工具)"] != stored[key]["說明 (工具)"]}
    assert hidden and set(lines) == set(old) - hidden
    assert all(old[key]["嚴重度"] == "INFO" and stored[key]["嚴重度"] != "ERROR" for key in hidden)
    assert "已隱藏" in _about(hidden_copy)["審核開關"]
    positions = {key: i for i, key in enumerate(old, 2)}
    for j, (key, line) in enumerate(lines.items(), 2):
        expected = {**old[key], review.VALID_COL: "是"}
        if expected.get("PDF"):
            expected["PDF"] = review._renumber(expected["PDF"], positions[key], j)
        assert expected == line, key

    # The new web snapshot follows both switches. Older snapshots keep the original rows and say why.
    other = rulepool.new_profile("審查", options=dict(gp_keep_warn=False, pc_decouple=False))
    about = _about(_download(engine, first, other))
    assert "-GP 符號名變更：分級，多數列為 INFO；PC 電容：不算去耦證據" in about["審核開關"]
    assert NOT_FOLLOWED not in about
    legacy_info = {k: v for k, v in first["engine051"].items() if k != "liveVariants"}
    book = _download(engine, first, other, engine051=legacy_info)
    names, lines = _tracked(book)
    assert {key: line["嚴重度"] for key, line in lines.items()} == {key: line["嚴重度"] for key, line in stored.items()}
    about = _about(book)
    assert "-GP 符號名變更：維持 WARN；PC 電容：算去耦證據" in about["審核開關"]
    assert about[NOT_FOLLOWED] == ("-GP 符號名變更：這份 Excel 還是比對當時的「維持 WARN」，目前設定是「分級，多數列為 INFO」，"
                                   "重新比對後才會換過來。PC 電容：這份 Excel 還是比對當時的「算去耦證據」，目前設定是「不算去耦證據」，"
                                   "重新比對後才會換過來。")
    # The state of the compare is read from what the result says about itself, not only from the set it ran with.
    payload["options"]["ruleProfile"] = other
    graded = engine.run("run", payload, parts)
    assert graded["engine051"]["gpSuffix"] and input_notes.pc_line(False) in graded["engine051"]["inputNotes"]["lines"]
    about = _about(_download(engine, graded, None))
    assert "-GP 符號名變更：維持 WARN；PC 電容：算去耦證據" in about["審核開關"]
    assert NOT_FOLLOWED not in about
    about = _about(_download(engine, graded, None, engine051={k: v for k, v in graded["engine051"].items() if k != "liveVariants"}))
    assert "-GP 符號名變更：分級，多數列為 INFO；PC 電容：不算去耦證據" in about["審核開關"]
    assert "還是比對當時的「分級，多數列為 INFO」" in about[NOT_FOLLOWED] and "還是比對當時的「不算去耦證據」" in about[NOT_FOLLOWED]
    assert NOT_FOLLOWED not in _about(_download(engine, graded, other))
    by_config = dict(legacy_info, inputNotes=dict(first["engine051"]["inputNotes"], lines=[
        input_notes.pc_line(False) if line == input_notes.pc_line(True) else line for line in first["engine051"]["inputNotes"]["lines"]]))
    assert by_config["inputNotes"]["lines"] != first["engine051"]["inputNotes"]["lines"]
    assert "PC 電容：這份 Excel 還是比對當時的「不算去耦證據」" in _about(_download(engine, first, None, engine051=by_config))[NOT_FOLLOWED]

    # A result of an earlier engine (no snapshot) follows the rule switches too, as the review list of the page does.
    names, lines = _tracked(_download(engine, first, without, engine051=None))
    assert sorted(key for key, line in lines.items() if line[review.VALID_COL] == "否") == sorted(
        key for key, rule in rule_of.items() if rule == "PART_ADDED")

    # Refused, not guessed: a set only an administrator may use, rows that are not a list, a sheet that does not fit the rows.
    with pytest.raises(ValueError, match="管理員"):
        _download(engine, first, rulepool.new_profile("審查", options=dict(dev_unlock=True)))
    with pytest.raises(ValueError, match="追蹤列"):
        _download(engine, first, without, heldRows="x")
    with pytest.raises(ValueError, match="沒辦法照目前的設定重寫.*請重新比對一次"):
        _download(engine, first, without, rows=first["rows"][1:], heldRows=[])
    assert livestate.OPTION.keys() == {"gp", "pc"}, "a third switch of this kind needs its own line in the bridge"


# Sets used for desktop download parity, including switches that change the statement itself.
def _download_sets():
    from autocheck import rulepool
    new = rulepool.new_profile
    return {"same": None, "rule": new("審查", ["PART_ADDED"]), "rules": new("審查", ["PART_ADDED", "NET_RENAMED", "SINGLE_PIN_NET"]),
            "variants": new("審查", options=dict(gp_keep_warn=False, pc_decouple=False)),
            "lowered": new("審查", options=dict(tp_review=False, coupon_review=False)),
            "power": new("審查", options=dict(include_power=True)),
            "mixed": new("審查", ["NET_RENAMED"], options=dict(tp_review=False, include_power=True, power_net_review=False))}


def _add_power_part(root):
    """One Power IC on side B (synthetic), as test_the_built_in_set_lists_power_parts_as_info adds it: rows for the Power switches."""
    for name, text in [("chip", "primitive 'PWR_IC';\npin\n  'A':\n    PIN_NUMBER='(1)';\n  'B':\n    PIN_NUMBER='(2)';\nend_pin;\nbody\nVALUE='PWR_IC';\nend_body;\nend_primitive;\n"),
                       ("xprt", "PART_NAME\nPU901 'PWR_IC':;\nP_PATH=':page1_POWER';\n"),
                       ("xnet", "NET_NAME\n'PWR_X'\nNODE_NAME PU901 1\n\n 'A':;\nNET_NAME\n'PWR_Y'\nNODE_NAME PU901 2\n\n 'B':;\n")]:
        with (root / "b" / ("pst" + name + ".dat")).open("a") as stream:
            stream.write(text)


def _add_switch_cases(root):
    """U5 moved libraries without changing MPN. PC2 is the only capacitor on the IC supply."""
    for name in ("pstchip.dat", "pstxprt.dat"):
        path = root / "a" / name
        path.write_text(path.read_text().replace("ZZ9000GF", "ZZ9000GF-GP"))
    for side in "ab":
        folder = root / side
        net, part, bom = (folder / name for name in ("pstxnet.dat", "pstxprt.dat", "assembly_bom.csv"))
        text = net.read_text().replace("NODE_NAME C2 1\n\n '1':;\n", "")
        text = text.replace("NODE_NAME C2 2", "NODE_NAME PC2 2")
        net.write_text(text.replace("'P3V3'\n", "'P3V3'\nNODE_NAME PC2 1\n\n '1':;\n"))
        part.write_text(part.read_text().replace("C2 'QA_CAP2'", "PC2 'QA_CAP2'"))
        bom.write_text(bom.read_text().replace(",C2\n", ",PC2\n"))


@pytest.mark.parametrize("compared_with", ["built_in", "rule"])
def test_the_downloaded_copy_is_the_desktop_download(app, tmp_path, compared_with):
    """Cell by cell: the copy the website hands out under a set is the one the desktop's review page hands to its download
    button for the same compare and the same set (tests/comparison/fixtures/direct_download.py)."""
    from autocheck import review
    engine, sets = app.state.engine, _download_sets()
    for side in "ab":
        build(tmp_path / side, side == "b", True)
    _add_power_part(tmp_path)
    _add_switch_cases(tmp_path)
    payload, parts = inputs(tmp_path)
    payload["options"]["ruleProfile"] = sets[compared_with] if compared_with != "built_in" else None
    web = engine.run("run", payload, parts)
    variants = web["engine051"]["liveVariants"]
    assert all(v["on"] and v["ok"] for v in variants.values())
    assert any(r["key"] == "DECOUPLE_MISSING|P3V3" for r in variants["pc"]["rows"])
    assert all(r["key"] != "DECOUPLE_MISSING|P3V3" for r in web["rows"])
    gp = next(r for r in web["rows"] if r["key"] == "PART_SYMBOL_CHANGED|U5")
    alt = next(r for r in variants["gp"]["rows"] if r["key"] == gp["key"])
    assert gp["severity"] == "WARN" and alt["severity"] == "INFO" and alt["fingerprint"] == gp["fingerprint"]
    (tmp_path / "sets.json").write_text(json.dumps(sets, ensure_ascii=False), encoding="utf8")
    profile = []
    if payload["options"]["ruleProfile"]:
        (tmp_path / "profile.json").write_text(json.dumps(payload["options"]["ruleProfile"], ensure_ascii=False), encoding="utf8")
        profile = ["auto", "auto", "profile.json"]
    for script, args in (("direct_051.py", [web["meta"]["generated"], web["engine051"]["runId"], *profile]), ("direct_download.py", ["sets.json"])):
        direct = subprocess.run([sys.executable, "-B", str(FIXTURES / script), str(DESKTOP.resolve()), *args], cwd=tmp_path,
                                capture_output=True, text=True, encoding="utf8", timeout=300)
        assert direct.returncode == 0, direct.stderr
    out = tmp_path / "direct"
    expected = json.loads((out / "expected.json").read_text(encoding="utf8"))
    assert [row["key"] for row in web["rows"]] == [row["key"] for row in expected["rows"]]
    assert [row["key"] for row in web["heldRows"]] == [row["key"] for row in expected["heldRows"]]
    rewritten = json.loads((out / "downloads.json").read_text(encoding="utf8"))
    assert rewritten == {name: name != ("same" if compared_with == "built_in" else compared_with) for name in sets}
    stamp = re.compile(r"；(?:比對|下載)時間 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}")
    levels, said = {}, {}
    for name, chosen in sets.items():
        actual, wanted = _download(engine, web, chosen), load_workbook(out / f"download_{name}.xlsx")
        assert actual.sheetnames == wanted.sheetnames, name
        note = [row for row in range(1, wanted["版本資訊"].max_row + 1) if wanted["版本資訊"].cell(row, 1).value == review.DOWNLOAD_NOTE]
        assert len(note) == 1 and note[0] == wanted["版本資訊"].max_row, "the desktop's own last line: when it was exported"
        wanted["版本資訊"].delete_rows(note[0])
        for book in (actual, wanted):
            book["版本資訊"]["B6"] = stamp.sub("", book["版本資訊"]["B6"].value)
        for address in ("B3", "B5"):          # config hash and drawing name: each side's own, held by test_desktop_contract
            wanted["版本資訊"][address] = actual["版本資訊"][address].value
        assert (review.VALID_COL in _about(actual)) == rewritten[name], name
        for sheet in actual:
            assert cells(sheet) == cells(wanted[sheet.title]), (name, sheet.title)
        levels[name] = {key: line["嚴重度"] for key, line in _tracked(wanted)[1].items()}
        said[name] = _about(wanted).get(review.VALID_COL, "")
    # What was compared is the real thing: rows marked 不適用, severities the switches moved, rows the list has more.
    assert levels["variants"][gp["key"]] == "INFO" and "筆不在這份 Excel" in said["variants"]
    if compared_with == "built_in":
        assert review.NOT_VALID in levels["rule"].values() and "列目前設定下不適用" in said["rules"]
        assert levels["lowered"] != levels["same"] and levels["power"] != levels["same"] and levels["mixed"] != levels["power"]
    else:
        assert "筆不在這份 Excel" in said["same"] and review.NOT_VALID in levels["rules"].values()
        assert "筆不在這份 Excel" in said["mixed"] and review.NOT_VALID in levels["mixed"].values()


def test_the_voltage_source_table_reaches_the_result(app, tmp_path):
    """0.5.4: ground-word and weak nets are listed in an Excel sheet and in volt_source_<B>.csv (synthetic nets only)."""
    import csv
    for side in "ab":
        build(tmp_path / side, side == "b")
    for name, text in [("chip", "primitive 'TEST_IC';\npin\n  'A':\n    PIN_NUMBER='(1)';\n  'B':\n    PIN_NUMBER='(2)';\nend_pin;\nbody\nVALUE='TEST_IC';\nend_body;\nend_primitive;\n"),
                       ("xprt", "PART_NAME\nU901 'TEST_IC':;\nP_PATH=':page1_POWER';\n"),
                       ("xnet", "NET_NAME\n'AGND_TEST'\nNODE_NAME U901 1\n\n 'A':;\nNET_NAME\n'VIN_TEST'\nNODE_NAME U901 2\n\n 'B':;\n")]:
        with (tmp_path / "b" / ("pst" + name + ".dat")).open("a") as stream:
            stream.write(text)
    result = app.state.engine.run("run", *inputs(tmp_path))
    names = {a["key"]: a["name"] for a in result["artifacts"]}
    assert names["volt_src"] == "volt_source_DVT.csv" and len(set(names.values())) == len(names)
    rows = list(csv.DictReader(io.StringIO(binary(result, "volt_src").decode("utf-8-sig"))))
    assert {r["net"]: r["class"] for r in rows} == {"AGND_TEST": "地字", "VIN_TEST": "弱名稱"}
    sheet = load_workbook(io.BytesIO(binary(result, "xlsx")))["電壓來源表 (DVT)"]
    assert [sheet.cell(i, 1).value for i in range(2, sheet.max_row + 1)] == ["AGND_TEST", "VIN_TEST"]


@pytest.mark.parametrize("missing", ["a", "b", "bom"])
def test_partial_inputs_and_current_switches(app, tmp_path, missing):
    from autocheck import rulepool
    for side in "ab":
        build(tmp_path / side, side == "b")
        if side == missing:
            (tmp_path / side / "board_sch.pdf").unlink()
        if missing == "bom":
            (tmp_path / side / "assembly_bom.csv").unlink()
    engine = app.state.engine
    payload, parts = inputs(tmp_path)
    profile = rulepool.new_profile("檢查", ["PART_ADDED"], options=dict(tp_review=False, coupon_review=False))
    payload["options"]["ruleProfile"] = profile
    events = []
    result = engine.run("run", payload, parts, events.append)
    assert all(isinstance(e, str) for e in events)
    assert result["rows"] and result["findings"] and result["heldRows"] and not result.get("partial")
    # 0.5.5+ stores the omitted TP/Coupon rows beside the ones hidden by a specific rule.
    assert any(r["rule"] == "PART_ADDED" for r in result["heldRows"])
    assert all(r["rule"] == "PART_ADDED" or r["dgReason"] in ("TP", "Coupon") for r in result["heldRows"])
    # The fixture's only extra Coupon finding is the missing-BOM-entry check, which cannot run without the BOM.
    hidden_reasons = {r["dgReason"] for r in result["heldRows"] if r["dgReason"]}
    assert hidden_reasons == ({"TP"} if missing == "bom" else {"TP", "Coupon"})
    assert not any(r["dgReason"] in ("TP", "Coupon") for r in result["rows"])
    info = result["engine051"]
    assert info["settings"] == profile
    keys = {a["key"] for a in result["artifacts"]}
    assert {"pdf", "xlsx", "json"} <= keys
    if missing == "bom":
        assert info["inputNotes"]["skuAlert"] and "viewer" in keys
        return
    assert ("schematic" in keys) == (missing == "a")
    assert ("schematic_a" in keys) == (missing == "b")
    assert "viewer" not in keys and "bom_compare" in keys
    rows = result["rows"] + result["heldRows"]
    assert {r["dgReason"] for r in rows} >= {"TP", "Coupon"}
    data = dict(rows=rows, engine051=info)
    export = engine.run("bom_export", dict(data, bomLookup=result["bomLookup"], ruleProfile=profile), {})
    book = load_workbook(io.BytesIO(base64.b64decode(export["bytes"])))
    assert len(book.sheetnames) == 5 and all(s.max_row > 0 for s in book)
    tracker = engine.run("tracker", dict(data, switches=dict(tp_review=True, coupon_review=True),
                                        template=dict(part="t")), {"t": binary(result, "xlsx")})
    book = load_workbook(io.BytesIO(base64.b64decode(tracker["bytes"])))
    assert "TP：列入審查" in book["版本資訊"]["B6"].value
    lines = book["追蹤表"].values
    names = list(next(lines))
    actual = {line[names.index("追蹤 Key")]: line[names.index("嚴重度")] for line in lines}
    assert not set(actual).intersection(r["key"] for r in result["heldRows"])
    assert all(actual[r["key"]] == r["toolSeverity"] for r in result["rows"] if r["dgReason"])


def _sku_request(client, folder, choice=None, dsn=None):
    """One side's 上件組合（SKU） peek over HTTP, laid out as the page sends it (DSN + part list, no BOM here)."""
    sources = {"dsn": dsn or folder / "synthetic-power.dsn", "pstxprt": folder / "pstxprt.dat"}
    payload = {key: {"path": f"board/{path.name}", "part": f"f{i}"} for i, (key, path) in enumerate(sources.items())}
    payload["options"] = {}
    if choice is not None:
        payload["choice"] = choice
    response = client.post("/api/autocheck/sku", data={"request": json.dumps(payload)},
                           files={f"f{i}": (path.name, path.read_bytes()) for i, path in enumerate(sources.values())})
    assert response.status_code == 200, response.text
    return response.json()


def test_the_sku_picker_answers_as_the_engine_reads_the_dsn(app, tmp_path):
    """The picker of each side is ui_sku.choice() + block() of the desktop: compared with stuffing.peek / apply on the same files."""
    from autocheck import stuffing
    from autocheck.config import load_config
    from dsn_revisions import revision_dsn
    folder = tmp_path / "b"
    write_features(folder, True, bom=False)
    cfg = load_config(None)
    files = {"dsn": folder / "synthetic-power.dsn", "pstxprt": folder / "pstxprt.dat"}

    def engine(choice):
        d = stuffing.peek(files, cfg)
        stuffing.apply(d, cfg, choice)
        return d

    with TestClient(app) as client:
        # None = let the tool pick; a column chosen by hand; "" = not specified; a column this DSN does not have = the tool picks.
        for choice, applied in [(None, stuffing.AUTO), ("SKU_A", "SKU_A"), ("", ""), ("SKU_Z", stuffing.AUTO)]:
            got, d = _sku_request(client, folder, choice), engine(applied)
            assert got["available"] is True, choice
            assert got["columns"] == [{"name": n, **{k: c[k] for k in ("ni", "on", "blank", "unknown", "missing")}}
                                      for n, c in d.sku_cols.items()]
            assert (got["sku"], got["how"], got["why"]) == (d.sku, d.sku_how, d.sku_why), choice
            assert got["bomDecides"] is stuffing.bom_decides(files, cfg) is False
            assert got["open"] == [dict(x) for x in d.sku_open][:500] and got["openCount"] == len(d.sku_open)
            assert got["openMissing"] == sum(x["why"] == "missing" for x in d.sku_open)
            assert got["openMissing"] + got["openOdd"] == got["openCount"]
            assert got["conflicts"] == list(d.mark_conflict)[:10] and got["conflictCount"] == len(d.mark_conflict)
            sp = stuffing.spec(cfg)
            used = {stuffing.norm(n) for props in d.dsn_props.values() for n, _v, _k in stuffing.general(props, sp)}
            assert [stuffing.norm(n) for n in got["general"]] == [p for p in sp.props if p in used]
            if choice == "SKU_A":
                assert got["how"] == "manual" and any(x["why"] == "unknown" for x in got["open"]), got["open"]
            if choice is None:
                assert got["sku"] == "" and got["why"] == "many", "two columns carry marks: nothing is picked by itself"
        # A DSN without any SKU column: no picker.
        plain = tmp_path / "plain.dsn"
        plain.write_bytes(revision_dsn(False))
        assert _sku_request(client, folder, dsn=plain) == {"available": False}
        # A file that is no DSN: no picker; when the engine could not read it, the reason is given in plain words.
        broken = tmp_path / "broken.dsn"
        broken.write_bytes(b"SKU_A not a design file")
        answer = _sku_request(client, folder, dsn=broken)
        assert answer["available"] is False and answer.get("error", "讀不到 DSN 的 SKU 欄位").startswith("讀不到 DSN 的 SKU 欄位"), answer
        assert str(tmp_path) not in json.dumps(answer, ensure_ascii=False)


def test_the_single_board_check_takes_the_sku_column(app, tmp_path):
    """skuB reaches run_single: the drawings say which column they show, a column the DSN lacks stops the check."""
    folder = tmp_path / "b"
    write_features(folder, True, bom=False)
    parts, refs = {}, []
    for path in sorted(folder.iterdir()):
        refs.append({"path": path.name, "part": f"f{len(parts)}"})
        parts[refs[-1]["part"]] = path.read_bytes()
    engine = app.state.engine

    def single(**sku):
        return engine.run("single", {"b": refs, "bLabel": "DVT", "options": {}, **sku}, parts)

    # The page with the picker always names skuB (None = the tool picks) and is pointed at the picker.
    auto = single(skuB=None)
    assert "要看某一個 SKU，請在上方的「上件組合（SKU）」選擇。" in " ".join(auto["warnings"]), auto["warnings"]
    assert "指令列" not in " ".join(auto["warnings"])
    chosen = single(skuB="SKU_A")
    assert "DVT：上件組合 SKU_A（手動選擇）。" in chosen["warnings"], chosen["warnings"]
    # A tab opened before the picker existed sends no skuB: the same result, and the sentence says to reload first.
    older = single()
    assert "要看某一個 SKU，請重新整理頁面，再到檔案表下方的「上件組合（SKU）」選擇。" in " ".join(older["warnings"]), older["warnings"]
    assert "指令列" not in " ".join(older["warnings"]) and len(older["warnings"]) == len(auto["warnings"])
    assert [w for w in older["warnings"] if "上件組合（SKU）" not in w] == [w for w in auto["warnings"] if "上件組合（SKU）" not in w]
    assert single(skuB=5)["warnings"] == auto["warnings"], "anything that is not a string is left to the tool"
    with pytest.raises(ValueError, match="SKU_Z"):
        single(skuB="SKU_Z")
