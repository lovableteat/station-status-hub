"""Synthetic engineering cases layered on the same board used by the adapter tests."""
from pathlib import Path

from dsn_revisions import revision_dsn
from parity_board import write_board


def build(folder: Path, new: bool, extended=True):
    write_board(folder, "B" if new else "A")
    if not extended:
        return
    chip, net, prt = [folder / ("pst" + s + ".dat") for s in ("chip", "xnet", "xprt")]
    if new:
        chip.write_text(chip.read_text().replace("PIN_NUMBER='(1)'", "PIN_NUMBER='(7)'", 1))
        net.write_text(net.read_text().replace("NODE_NAME U20 1", "NODE_NAME U20 7"))
        bom = folder / "assembly_bom.csv"
        bom.write_text(bom.read_text().replace("CTRL_IN_40,", "CTRL_IN_40_NEW,", 1))
    parts = [("GF1", "GOLD_FINGER")]
    if new:
        parts.extend([("TP101", "POINT"), ("X101", "COUPON")])
    for rd, sym in parts:
        with chip.open("a") as stream:
            stream.write(f"primitive '{sym}';\npin\n  'A':\n    PIN_NUMBER='(1)';\nend_pin;\nbody\nVALUE='{sym}';\nend_body;\nend_primitive;\n")
        with prt.open("a") as stream:
            stream.write(f"PART_NAME\n{rd} '{sym}':;\nP_PATH=':page1_POWER';\n")
        with net.open("a") as stream:
            stream.write(f"NET_NAME\n'CHECK_{rd}'\nNODE_NAME {rd} 1\n\n 'A':;\n")
    (folder / "synthetic-power.dsn").write_bytes(revision_dsn(new, extra=[
        ("GF1", {"Optional": "NI", "PartType": "Gold Finger"}), ("U20", {"SKU_A": "NI"})]))


def inputs(root):
    parts, payload = {}, {"aLabel": "EVT", "bLabel": "DVT", "options": {}}
    for side in "ab":
        payload[side] = []
        for file in sorted((root / side).iterdir()):
            part = f"f{len(parts)}"
            payload[side].append({"path": file.name, "part": part})
            parts[part] = file.read_bytes()
    return payload, parts
