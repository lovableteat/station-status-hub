"""0.6.0 website integration, with a generated rule file and synthetic design."""
import base64
import hashlib
import io
import json
import sys

import pytest
from openpyxl import load_workbook

from autocheck_api.app import DEFAULT_DIR, create_app

sys.path.insert(0, str(DEFAULT_DIR.parents[1] / "tests/comparison/fixtures"))
from board_051 import build, inputs

RULE = "USR_TEST_VOLT"
TUNE = "netrules.ctrl_pull.tokens"


@pytest.fixture(scope="module")
def engine():
    instance = create_app(token="").state.engine
    instance.load()
    return instance


def rule_file(version="2026.12.29", volts=15, words=("RST",), severity="ERROR"):
    from autocheck.config import load_config
    from autocheck.rulefile import hashes, host

    signature = dict(proposed_by="test", approved_by="test", date="2026-12-29")
    rule = dict(id=RULE, rev=1, severity=severity, name="測試電壓", help="測試用電壓下限", source="test",
                target=dict(kind="net", net="*"), expect=[dict(m="net.volts", op="ge", v=dict(q=volts, u="V"))])
    doc = dict(format=1, version=version, rules=[rule])
    rule["signed"] = dict(signature, hash=hashes.rule_hash(rule, doc))
    if words:
        tune = dict(id="TUNE_TEST", key=TUNE, remove=list(words), base=host.base_of(TUNE, load_config(None)), reason="測試")
        tune["signed"] = dict(signature, hash=hashes.tune_hash(tune))
        doc["tune"] = [tune]
    doc["sha256"] = hashes.file_hash(doc)
    return json.dumps(doc, ensure_ascii=False)


def test_preview_and_confirmations_belong_to_the_profile_and_rule(engine):
    from autocheck import rulepool

    def request(action, **kwargs):
        return engine.run("rulepool", dict(action=action, **kwargs), {})

    raw = rule_file()
    first = request("preview", candidate=raw)
    assert first["entry"]["file_sha256"] == hashlib.sha256(raw.encode()).hexdigest()
    assert first["can_apply"] and first["against"] == "first" and first["added"][0]["id"] == RULE
    assert len(first["must_confirm"]) == 1 and "RST" in first["must_confirm"][0]
    assert first["tuneEffects"][0]["removed"] == ["RST"]
    last = request("preview", candidate=raw, config="netrules: {ctrl_pull: {tokens: [RST]}}")
    assert last["tuneEffects"][0]["last"] == ["RST"]
    assert not last["must_confirm"] and not last["confirmations"]
    assert request("preview", candidate=raw, ruleFile=raw)["against"] == "same"
    conflict = request("preview", candidate=rule_file(volts=16), ruleFile=raw)
    assert conflict["against"] == "conflict" and not conflict["can_apply"] and not conflict["confirmations"]
    next_file = rule_file("2026.12.29-2", 16, ("RST", "EN"))
    new = request("preview", candidate=next_file, ruleFile=raw, confirmations=first["confirmations"])
    assert new["against"] == "newer" and new["changed"][0]["id"] == RULE
    assert len(new["must_confirm"]) == 1 and "EN" in new["must_confirm"][0] and "RST" not in new["must_confirm"][0]
    assert request("preview", candidate=raw, ruleFile=next_file)["against"] == "older"
    with pytest.raises(ValueError, match="sha256"):
        request("preview", candidate=raw.replace("測試電壓", "失效"))

    description = request("describe", ruleFile=raw)
    assert description["defaults"]["i2c_speed_khz"] == 400
    assert {"NI", "DNP"} <= set(description["notPopulated"])
    assert request("describe", config="dnp: {value_map: {not_populated: [CUSTOM]}}")["notPopulated"] == ["CUSTOM"]
    with pytest.raises(ValueError, match="同時列在"):
        request("validate", config="dnp: {value_map: {populated: [CUSTOM]}}",
                profile=rulepool.new_profile("設定二", options={"not_populated": ["CUSTOM"]}))
    assert {RULE, "I2C_RISE_BUDGET"} <= {r["id"] for r in description["rules"]}
    profile = rulepool.new_profile("設定一", ["BOM_VALUE_MISMATCH"])
    incoming = request("import", profile=profile, ruleFile=raw)
    assert incoming["newRules"] == ["測試電壓"]
    assert "BOM_VALUE_MISMATCH" in {x["rule"] for x in incoming["importChecks"]}
    assert incoming["importConfirmIds"]
    saved = request("validate", profile=profile, ruleFile=raw, save=True)["profile"]
    assert rulepool.beside(saved) == {RULE}
    assert request("import", profile=saved, ruleFile=raw)["newRules"] == []
    off = request("force_step", ruleFile=raw, profile=profile, rule=RULE, turnOn=False)["profile"]
    assert RULE in {x["rule"] for x in request("import", profile=off, ruleFile=raw)["importChecks"]}
    assert set(off["disabled_rule_ids"]) == {"BOM_VALUE_MISMATCH", RULE}
    waiting = request("evaluate", ruleFile=raw, profile=off, confirmations=first["confirmations"])
    assert not waiting["appliedProfile"]["disabled_rule_ids"]
    assert waiting["appliedProfile"]["_no_cut"] == [[TUNE, "RST"]]
    assert all(g["message"] for g in waiting["unconfirmed"])
    assert request("validate", ruleFile=raw, profile=off, confirm=True, confirmIds=[])["confirmations"] == {}
    accepted = request("preview", candidate=raw, profile=off)["confirmations"]
    assert all(v["gap"].startswith("usr_tune:") for v in accepted.values())
    approved = request("validate", ruleFile=raw, profile=off, confirm=True, confirmations=accepted)["confirmations"]
    approved.update(accepted)
    assert not request("evaluate", profile=off, ruleFile=raw, confirmations=approved)["unconfirmed"]
    assert request("evaluate", profile=off, ruleFile=next_file, confirmations=approved)["unconfirmed"]
    previous = request("evaluate", profile=off, catalog=first["catalog"], tunes=first["tunes"],
                       ruleFile=next_file, confirmations=approved)
    assert not previous["unconfirmed"] and previous["effective"][RULE]["setting"] == "hidden"


def test_rulefile_run_download_and_one_run_skip(engine, tmp_path):
    from autocheck import rulepool

    for side in "ab":
        build(tmp_path / side, side == "b")
    payload, parts = inputs(tmp_path)
    profile = rulepool.new_profile("測試", options={"i2c_speed_khz": 1000})
    payload["options"].update(ruleFile=rule_file(), ruleProfile=profile)
    result = engine.run("run", payload, parts)
    rf = result["engine051"]["ruleFile"]
    assert rf["file"]["loaded"] and rf["file"]["version"] == "2026.12.29"
    assert rf["builtin"]["tune"][0]["held"] == ["RST"]
    assert rf["total"]["抓到"] > 0 and rf["total"]["無法判定"] > 0
    assert result["ruleNames"][RULE] == "測試電壓"
    matches = [r for r in result["rows"] if r["rule"] == RULE]
    assert all(r["fingerprint"].startswith("rf1:") for r in matches)
    assert any(r["severity"] == "ERROR" for r in matches)
    audit = result["circuitAudit"]
    expected = [r["key"] for r in result["rows"] + result.get("heldRows", [])
                if "ERROR" in (r["severity"], r.get("toolSeverity"))]
    assert [row["key"] for row in audit["errors"]] == expected
    power = audit["power"]
    assert power["checked"] + sum(power["skipped"].values()) == power["total"]
    unknown = next(r for r in matches if r["evidence"]["rulefile"]["state"] == "無法判定")
    assert unknown["severity"] == "INFO"
    assert any(r["speed"] == 1000 and r["fail"] for r in result["i2cMap"]["rise"] if r["judged"])
    assert any(r["rule"] == "I2C_RISE_BUDGET" for r in result["rows"])
    key = unknown["key"]
    xlsx = base64.b64decode(next(a["bytes"] for a in result["artifacts"] if a["key"] == "xlsx"))
    download = engine.run("tracker", dict(template=dict(part="t"), rows=result["rows"],
                                           replies={key: dict(note="=1+1")}, earlierReplies={key: "先前文字"}), {"t": xlsx})
    book = load_workbook(io.BytesIO(base64.b64decode(download["bytes"])))
    assert "沒有對到列的舊回覆" not in book.sheetnames
    unknown_rows = iter(book["無法判定"])
    cols = {cell.value: cell.column - 1 for cell in next(unknown_rows)}
    row = next(r for r in unknown_rows if r[cols["追蹤 Key"]].value == key)
    assert row[cols["備註"]].value == "=1+1" and row[cols["備註"]].data_type == "s"
    assert row[cols["先前回覆"]].value == "先前文字"
    assert any("上升時間預算" in str(c.value) for row in book["I2C pull-up (DVT)"] for c in row)

    payload["options"]["ruleFileSkip"] = True
    skipped = engine.run("run", payload, parts)
    assert skipped["engine051"]["ruleFileSkip"] and "ruleFile" not in skipped["engine051"]
    assert not any(r["rule"] == RULE for r in skipped["rows"])
    assert any("這次不帶規則檔" in text for text in skipped["warnings"])
