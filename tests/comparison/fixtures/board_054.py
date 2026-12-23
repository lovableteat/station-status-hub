"""Synthetic board that uses what engine 0.5.2 - 0.5.4 added, for the desktop contract test: voltage sources (ground-word and
weak net names, 0 ohm ties, series resistors, conflicting sources, a rail in voltage conflict), equivalent two-pin swaps,
pin names wrapped in backslashes, Power parts, the 1.2x capacitor rating compared directly, and - without a BOM - the install
marks of the drawing (general columns, SKU columns, a value that says not fitted). Every name here is made up."""
import csv
from collections import defaultdict
from pathlib import Path

from dsn_revisions import revision_dsn


def write_features(base: Path, new: bool, bom: bool):
    """One revision of the board into base. new = the later revision; bom = with a company BOM (without one the
    drawing's own install marks decide what is fitted)."""
    from autocheck.fakeschem import make_fake_schematic

    base.mkdir(parents=True, exist_ok=True)
    parts, nets, descriptions = {}, defaultdict(list), {}

    def part(ref, symbol, value, pairs, page=1, description=None):
        parts[ref] = (symbol, value, page, pairs)
        if description:
            descriptions[ref] = description
        for i, (pin, net) in enumerate(pairs, 1):
            if net:
                nets[net].append((ref, i, pin))

    def two(a, b, swap=False):
        return [("1", b), ("2", a)] if swap and new else [("1", a), ("2", b)]

    # rails
    part("J20", "QA_PWR_IN", "QA_PWR_IN", [("DC_IN", "P12V"), ("GND", "GND"), ("EN_IN", "AUX_EN")])
    part("U20", "QA_REGULATOR", "QA_REGULATOR", [("VIN", "P12V"), ("VOUT", "P3V3"), ("GND", "GND"), ("EN", "AUX_EN")])
    part("U40", "QA_LDO5", "QA_LDO5", [("VIN", "P12V"), ("VOUT", "P5V"), ("GND", "GND")])
    part("C1", "QA_CAP1", "1uF 6.3V", two("P12V", "GND"))
    part("C2", "QA_CAP2", "1uF 6.3V", two("P3V3", "GND"))
    # 1.2x rating, compared directly: 5 V on a 6.3 V part passes, 7 V across a 6.3 V part does not
    part("C44", "QA_CAP44", "1uF 6.3V", two("P5V", "GND"))
    part("C45", "QA_CAP45", "1uF 6.3V", two("P12V", "P5V"))
    # I2C
    part("U5", "ZZ9000GF", "ZZ9000GF", [("VDD", "P3V3"), ("GND", "GND"), ("SDA", "I2C_QA_SDA"), ("SCL", "I2C_QA_SCL"), ("A0", "GND")])
    part("R1", "PU_2200", "2.2Kohm", two("I2C_QA_SDA", "P3V3"))
    part("R2", "PU2_2200", "2.2Kohm", two("I2C_QA_SCL", "P3V3"))
    part("J5", "I2C_QA_PORT", "I2C_QA_PORT", [("SDA", "I2C_QA_SDA"), ("SCL", "I2C_QA_SCL"), ("GND", "GND")])
    # ground-word net: 0 V through a 0 ohm tie
    part("R40", "QA_R0_A", "0ohm", two("VR_P3V3_AGND", "GND"))
    part("C40", "QA_CAP40", "1uF 6.3V", two("P3V3", "VR_P3V3_AGND"))
    part("U44", "QA_ANALOG", "QA_ANALOG", [("VDD", "P3V3"), ("AGND", "VR_P3V3_AGND"), ("GND", "GND")])
    # weak name: the name says 3.3 V, the 0 ohm tie brings 12 V
    part("R41", "QA_R0_B", "0ohm", two("VR_P3V3_VIN", "P12V"))
    part("C41", "QA_CAP41", "1uF 25V", two("VR_P3V3_VIN", "GND"))
    part("U45", "QA_BUCK33", "QA_BUCK33", [("VIN", "VR_P3V3_VIN"), ("SW", "QA_SW33"), ("GND", "GND")])
    # weak name through one series resistor: upper bound
    part("R42", "QA_R10", "10ohm", two("VR_P5V_VIN", "P12V"))
    part("C42", "QA_CAP42", "1uF 16V", two("VR_P5V_VIN", "GND"))
    part("U42", "QA_BUCK5", "QA_BUCK5", [("VIN", "VR_P5V_VIN"), ("SW", "QA_SW5"), ("GND", "GND")])
    # weak name with no way upstream
    part("C43", "QA_CAP43", "1uF 6.3V", two("VR_P1V8_VIN", "GND"))
    part("U43", "QA_BUCK18", "QA_BUCK18", [("VIN", "VR_P1V8_VIN"), ("SW", "QA_SW18"), ("GND", "GND")])
    # weak name with two resistors to two rails
    part("R44", "QA_R22", "22ohm", two("VR_P1V2_VIN", "P12V"))
    part("R45", "QA_R33", "33ohm", two("VR_P1V2_VIN", "P3V3"))
    part("C47", "QA_CAP47", "1uF 25V", two("VR_P1V2_VIN", "GND"))
    part("U46", "QA_BUCK12", "QA_BUCK12", [("VIN", "VR_P1V2_VIN"), ("SW", "QA_SW12"), ("GND", "GND")])
    # two-hop series resistors to two different rails
    part("R60", "QA_R15A", "15ohm", two("VR_P0V8_VIN", "QA_MID_A"))
    part("R61", "QA_R15B", "15ohm", two("QA_MID_A", "P12V"))
    part("R62", "QA_R15C", "15ohm", two("VR_P0V8_VIN", "QA_MID_B"))
    part("R63", "QA_R15D", "15ohm", two("QA_MID_B", "P5V"))
    part("U47", "QA_BUCK08", "QA_BUCK08", [("VIN", "VR_P0V8_VIN"), ("SW", "QA_SW08"), ("GND", "GND")])
    # ground-word net that takes a rail
    part("R46", "QA_R0_C", "0ohm", two("QA_AGND", "P5V"))
    part("U48", "QA_ANALOG2", "QA_ANALOG2", [("VDD", "P5V"), ("AGND", "QA_AGND"), ("GND", "GND")])
    part("C48", "QA_CAP48", "1uF 16V", two("P5V", "QA_AGND"))
    # one rail group whose two members name different voltages (supply word first, joined by a 0 ohm tie): voltage conflict in the tree
    part("U60", "QA_LDO25", "QA_LDO25", [("VIN", "P12V"), ("VOUT", "VCC_QA_2V5"), ("GND", "GND")])
    part("R65", "QA_R0_D", "0ohm", two("VCC_QA_2V5", "VCC_QB_1V5"))
    part("U62", "QA_LOAD25", "QA_LOAD25", [("VDD", "VCC_QA_2V5"), ("GND", "GND")])
    part("U63", "QA_LOAD15", "QA_LOAD15", [("VDD", "VCC_QB_1V5"), ("GND", "GND")])
    part("C60", "QA_CAP60", "1uF 6.3V", two("VCC_QA_2V5", "GND"))
    part("C61", "QA_CAP61", "1uF 6.3V", two("VCC_QB_1V5", "GND"))
    # a weak net behind a resistor above the series limit
    part("R66", "QA_R150", "150ohm", two("VR_P1V1_VIN", "P12V"))
    # pin names wrapped in backslashes
    part("U41", "QA_BSLASH_REG", "QA_BSLASH_REG", [("\\VIN\\", "P12V"), ("\\VOUT\\", "P1V0"), ("\\GND\\", "GND"), ("\\EN\\", "AUX_EN"), ("\\AVDDL#5\\", "P3V3")])
    part("C46", "QA_CAP46", "1uF 6.3V", two("P1V0", "GND"))
    # equivalent two-pin swaps between the revisions
    part("U51", "QA_SWAP_IC", "QA_SWAP_IC", [("IN", "SWAP_A"), ("OUT", "SWAP_B"), ("GND", "GND")], 2)
    part("J51", "QA_SWAP_PORT", "QA_SWAP_PORT", [("A", "SWAP_A"), ("B", "SWAP_B"), ("GND", "GND")], 2)
    part("R50", "QA_R10K", "10Kohm", two("SWAP_A", "SWAP_B", swap=True), 2)
    part("C50", "QA_CAP50", "1uF 6.3V", two("SWAP_A", "SWAP_B", swap=True), 2)
    part("C51", "QA_CAP51", "10uF 16V", two("SWAP_A", "SWAP_B", swap=True), 2, description="TANTALUM 10uF 16V")
    part("L50", "QA_IND50", "1uH", two("SWAP_A", "SWAP_B", swap=True), 2)
    part("D50", "QA_DIODE50", "QA_DIODE50", two("SWAP_A", "SWAP_B", swap=True), 2)
    part("U52", "QA_THREE", "QA_THREE", [("A", "SWAP_B" if new else "SWAP_A"), ("B", "SWAP_A" if new else "SWAP_B"), ("GND", "GND")], 2)
    # two capacitors on one net drawn the other way round in the new revision (must not be a short)
    part("C52", "QA_CAP52", "1uF 6.3V", two("P3V3", "GND", swap=True), 2)
    part("C53", "QA_CAP53", "1uF 6.3V", two("P3V3", "GND", swap=True), 2)
    # power-section parts: swap, value change, added part
    part("PU1", "QA_PWR_IC", "QA_PWR_IC", [("IN", "PWR_A"), ("OUT", "PWR_B"), ("GND", "GND")])
    part("PQ1", "QA_PWR_FET", "QA_PWR_FET", [("G", "AUX_EN"), ("D", "P12V"), ("S", "PWR_A")])
    part("PR1", "QA_PR10K", "10Kohm", two("PWR_A", "PWR_B", swap=True))
    part("PC1", "QA_PCAP1", "1uF 6.3V", two("PWR_A", "PWR_B", swap=True))
    part("PL1", "QA_PIND1", "1uH", two("PWR_B", "PWR_C", swap=True))
    part("PC2", "QA_PCAP2", "1uF 6.3V", two("PWR_C", "GND"))
    part("PR2", "QA_PR20K" if new else "QA_PR10K2", "20Kohm" if new else "10Kohm", two("PWR_C", "GND"))
    if new:
        part("PR3", "QA_PR33", "33ohm", two("PWR_C", "GND"))
        part("R70", "QA_R47K", "47Kohm", two("SWAP_A", "GND"), 2)
    else:
        part("PR4", "QA_PR44", "44ohm", two("PWR_C", "GND"))
    if not bom:
        # board without a BOM: an NI_ value is a part that is not there, it must not carry the voltage on
        part("R47", "QA_NI_R0", "NI_0ohm", two("VR_P0V9_VIN", "P12V"))
        part("C49", "QA_CAP49", "1uF 25V", two("VR_P0V9_VIN", "GND"))
        part("U49", "QA_BUCK09", "QA_BUCK09", [("VIN", "VR_P0V9_VIN"), ("SW", "QA_SW09"), ("GND", "GND")])
        part("FB1", "QA_NI_BEAD", "NI_BEAD", two("P3V3_AUX", "P3V3"))
        part("U53", "QA_AUX_IC", "QA_AUX_IC", [("VDD", "P3V3_AUX"), ("GND", "GND")])
        part("C54", "QA_CAP54", "1uF 6.3V", two("P3V3_AUX", "GND"))

    page_titles = {1: "POWER", 2: "CONTROL"}
    primitives, placements, connections = [], [], []
    page_parts = {page: [] for page in page_titles}
    for ref, (symbol, value, page, pairs) in parts.items():
        pins = "".join(f"  '{pin}':\n    PIN_NUMBER='({number})';\n" for number, (pin, _) in enumerate(pairs, 1))
        primitives.append(f"primitive '{symbol}';\npin\n{pins}end_pin;\nbody\nVALUE='{value}';\nend_body;\nend_primitive;\n")
        placements.append(f"PART_NAME\n{ref} '{symbol}':;\nP_PATH=':page{page}_{page_titles[page]}';\n")
        page_parts[page].append((ref, value))
    for net, ends in nets.items():
        connections.append(f"NET_NAME\n'{net}'\n")
        connections.extend(f"NODE_NAME {ref} {number}\n\n '{pin}':;\n" for ref, number, pin in ends)
    for filename, lines in (("pstchip.dat", primitives), ("pstxprt.dat", placements), ("pstxnet.dat", connections)):
        (base / filename).write_text("".join(lines), encoding="ascii")
    if bom:
        with (base / "assembly_bom.csv").open("w", newline="", encoding="ascii") as stream:
            writer = csv.writer(stream)
            writer.writerow(["Part Number", "Description", "Spec", "Qty", "Reference"])
            for ref, (symbol, value, _, _) in parts.items():
                description = descriptions.get(ref) or ("MLCC " + value if ref.startswith(("C", "PC")) else value)
                writer.writerow([symbol, description, value, 1, ref])
    make_fake_schematic(base / "board_sch.pdf", page_titles, page_parts, page_order=[1, 2] if not new else [2, 1],
                        nets=["P12V", "P3V3", "P5V", "I2C_QA_SDA", "I2C_QA_SCL", "AUX_EN", "SWAP_A", "SWAP_B"])
    extra = [("U20", {"SKU_A": "", "SKU_B": "NI"}), ("R41", {"SKU_A": "NI", "SKU_B": ""})]
    if not bom:
        extra += [("R42", {"Optional": "NI", "POP?": "POP"}), ("C41", {"Optional": "NI"}), ("R44", {"SKU_A": "MAYBE"})]
    (base / "synthetic-power.dsn").write_bytes(revision_dsn(new, extra=extra))
    (base / "i2c_map_declared_01.csv").write_text(
        "kind,label,refdes,mpn,addr7,net\ndevice,QA_SENSOR,U5,ZZ9000GF,0x4A,I2C_QA_SDA\n", encoding="ascii")
