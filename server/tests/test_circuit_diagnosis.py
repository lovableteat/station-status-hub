"""Synthetic design pairs for supplementary AutoCheck engineering notes."""
import copy
import runpy
import sys
from pathlib import Path


ASSETS = Path(__file__).resolve().parents[2] / "public/comparison"
sys.path.insert(0, str(ASSETS / "engine"))
from autocheck.model import Design, Part, Primitive


diagnose = runpy.run_path(str(ASSETS / "circuit_diagnosis.py"))["circuit_diagnoses"]


def component(d, ref, value, pins, name=""):
    d.parts[ref] = Part(ref, ref)
    d.primitives[ref] = Primitive(ref, props={"VALUE": value, "PART_NAME": name})
    for pad, pin, net in pins:
        d.pin_name[ref, pad] = pin
        d.pin_net[ref, pad] = net
        d.nets.setdefault(net, []).append((ref, pad))


def board(power, function="SWDIO"):
    d = Design("sample")
    for i in (1, 2, 3):
        supply, signal = f"VCC_{i}", f"CHANNEL{i}_{function}"
        component(d, f"U{i}", "MCU-A", [("A2", "P0", signal), ("A4", "VDD", supply)])
        component(d, f"R{i}", "4.7 kOhm", [("1", "1", power if i == 1 else supply), ("2", "2", signal)])
    return d


MOVED = dict(rule="PIN_MOVED", pins=["R1.1"], refdes=["R1"], evidence={"class": "E3"})


def test_peer_supplies_use_actual_ic_pin_and_preserve_inputs():
    a, b = board("VCC_1"), board("VCC_3")
    row = copy.deepcopy(MOVED)
    item, = diagnose(a, b, [row])
    assert row == MOVED
    assert item["level"] == "likely" and "燒錄" in item["summary"]
    assert item["before"] == "R1.1 → VCC_1" and item["after"] == "R1.1 → VCC_3"
    assert item["peers"] == ["U2.A2 經 R2 接 VCC_2", "U3.A2 經 R3 接 VCC_3"]
    # Same-looking signal names without the corresponding supply pin are insufficient.
    b.pin_name["U3", "A4"] = "GPIO2"
    item, = diagnose(a, b, [row])
    assert item["level"] == "review" and len(item["peers"]) == 1
    b.ni_applies, b.ni = True, {"R2"}
    item, = diagnose(a, b, [row])
    assert not item["peers"] and item["level"] == "review"


def test_dual_gate_requires_section_proof_to_infer_test_selection():
    a, b = board("VCC_1", "LEAK_DETECT_TEST"), board("AUX", "LEAK_DETECT_TEST")
    for d in (a, b):
        pins = [("1", "S2", "GND"), ("2", "G2", "CHANNEL1_LEAK_DETECT_TEST"),
                ("3", "D1", "OTHER"), ("4", "S1", "GND"), ("5", "G1", "CTRL"), ("6", "D2", "SELECT")]
        component(d, "Q9", "N-FET", [(p, n if d is a else n[:1], s) for p, n, s in pins], name="N_MOS")
        component(d, "R7", "10k", [("1", "1", "VCC_1"), ("2", "2", "SELECT")])
        component(d, "U9", "TMUX1119", [("1", "SEL", "SELECT"), ("2", "VDD", "VCC_1"),
                                        ("4", "S1", "SENSOR"), ("6", "S2", "TEST_SIGNAL")])
    item, = diagnose(a, b, [MOVED])
    assert item["level"] == "review" and "漏液" in item["summary"]
    assert "U9.1" in item["action"] and "TEST_SIGNAL" in item["action"]
    a.pin_name["Q9", "2"] = "G"
    item, = diagnose(a, b, [MOVED])
    assert "TEST_SIGNAL" not in item["action"]


def test_single_design_distinguishes_margin_from_voltage_and_unknown():
    b = board("VCC_1")
    cap = dict(rule="MLCC_DERATING", refdes=["C1"], nets=["VCC_1", "GND"],
               evidence=dict(rated=10, stress=9, required=12))
    result = diagnose(None, b, [cap, dict(rule="CUSTOM_RULE")])
    assert result[0]["before"] == "" and "餘量" in result[0]["summary"] and "9 V" in result[0]["reason"]
    assert result[1]["level"] == "unknown"
    cap["evidence"].update(stress=11, upper_bound=True)
    item, = diagnose(None, b, [cap])
    assert item["level"] == "review" and "超過" in item["summary"]


def test_rename_is_only_a_possible_false_alarm_if_no_voltage_conflict():
    a, b = Design("original"), Design("revision")
    for d, net in [(a, "OLD"), (b, "NEW")]:
        for i in (1, 2):
            component(d, f"U{i}", "controller", [("1", "IN", net)])
    row = dict(rule="PIN_MOVED", pins=["U1.1"])
    rename, conflict = diagnose(a, b, [row, dict(row, evidence={"class": "E2"})])
    assert rename["level"] == "unlikely"
    assert conflict["level"] == "likely"
    component(b, "U3", "controller", [("1", "IN", "NEW")])
    assert diagnose(a, b, [row])[0]["level"] == "unknown"
