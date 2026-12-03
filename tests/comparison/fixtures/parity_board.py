"""Build two synthetic board revisions with a regulator, an addressable IC and 56 reset pairs."""
import csv
from collections import defaultdict
from pathlib import Path


def write_board(base, revision):
    from autocheck.fakeschem import make_fake_schematic

    base.mkdir(parents=True, exist_ok=True)
    parts, nets = {}, defaultdict(list)

    def part(ref, symbol, value, pairs, page=1):
        parts[ref] = (symbol, value, page, pairs)
        for i, (pin, net) in enumerate(pairs, 1):
            if net:
                nets[net].append((ref, i, pin))

    part('U20', 'QA_REGULATOR', 'QA_REGULATOR', [('VIN','P12V'),('VOUT','P3V3'),('GND','GND'),('EN','AUX_EN')])
    part('J20', 'QA_PWR_IN', 'QA_PWR_IN', [('DC_IN','P12V'),('GND','GND'),('EN_IN','AUX_EN')])
    part('U5', 'ZZ9000GF', 'ZZ9000GF', [('VDD','P3V3'),('GND','GND'),('SDA','I2C_QA_SDA'),('SCL','I2C_QA_SCL'),('A0','GND')])
    part('R1', 'PU_2200', '2.2Kohm', [('1','I2C_QA_SDA'),('2','P3V3')])
    part('R2', 'PU2_2200', '2.2Kohm', [('1','I2C_QA_SCL'),('2','P3V3')])
    part('J5', 'I2C_QA_PORT', 'I2C_QA_PORT', [('SDA','I2C_QA_SDA'),('SCL','I2C_QA_SCL'),('GND','GND')])
    part('U6', 'QA_GPIO_DRIVER', 'QA_GPIO_DRIVER', [('GPIO5','BMC_GPIO5'),('VDD','P3V3'),('GND','GND')], 2)
    part('J6', 'QA_GPIO_PORT', 'QA_GPIO_PORT', [('GPIO5','BMC_GPIO5'),('GND','GND')], 2)
    part('U8', 'QA_CTRL_BAD', 'QA_CTRL_BAD', [('RESET','QA_RST_BAD'),('GND','GND')], 2)
    part('R8', 'QA_RES_UNKNOWN', 'UNKNOWN_RESISTANCE', [('1','QA_RST_BAD'),('2','GND')], 2)
    part('J8', 'QA_CTRL_PORT', 'QA_CTRL_PORT', [('RST','QA_RST_BAD'),('GND','GND')], 2)
    for i in range(1, 57):
        net = ['CARD_RST', 'CARD_RST_N'][i - 1] if i < 3 else f'CARD_RST_{i:02}'
        before = f'QA_LEGACY_{i:02}' if revision == 'A' and i > 2 else net
        part(f'U{30+i}', f'CTRL_IN_{i}', f'CTRL_IN_{i}', [('RST',before),('GND','GND')], 2)
        part(f'J{30+i}', f'CTRL_PORT_{i}', f'CTRL_PORT_{i}', [('RST',before),('GND','GND')], 2)
    for ref, net in [('U90','SHORT_X'),('U91','SHORT_X'),('U92','SHORT_Y'),('U93','SHORT_Y')]:
        part(ref, f'QA_LOGIC_{ref}', f'QA_LOGIC_{ref}', [('DATA','SHORT_X' if revision == 'B' else net),('GND','GND')])
    part('C1', 'QA_CAP1', '1uF 6.3V', [('1','P12V'),('2','GND')])
    part('C2', 'QA_CAP2', '1uF 6.3V', [('1','ISOLATED_QA'),('2','GND')])
    part('C3', 'QA_CAP3', '1uF 6.3V', [('1','ISOLATED_QA'),('2','GND')])
    part('U98', 'QA_ISLAND_IC', 'QA_ISLAND_IC', [('DATA','ISOLATED_QA' if revision == 'A' else 'UNCONNECTED_QA'),('GND','GND')])
    page_titles = {1: "POWER", 2: "CONTROL"}
    primitives, placements, connections = [], [], []
    page_parts = {page: [] for page in page_titles}
    for ref, (symbol, value, page, pairs) in parts.items():
        pins = "".join(
            f"  '{pin}':\n    PIN_NUMBER='({number})';\n"
            for number, (pin, _) in enumerate(pairs, 1)
        )
        primitives.append(f"primitive '{symbol}';\npin\n{pins}end_pin;\nbody\nVALUE='{value}';\nend_body;\nend_primitive;\n")
        placements.append(f"PART_NAME\n{ref} '{symbol}':;\nP_PATH=':page{page}_{page_titles[page]}';\n")
        page_parts[page].append((ref, value))
    for net, ends in nets.items():
        connections.append(f"NET_NAME\n'{net}'\n")
        connections.extend(f"NODE_NAME {ref} {number}\n\n '{pin}':;\n" for ref, number, pin in ends)

    for filename, lines in (("pstchip.dat", primitives), ("pstxprt.dat", placements), ("pstxnet.dat", connections)):
        (base / filename).write_text("".join(lines), encoding="ascii")
    with (base / "assembly_bom.csv").open("w", newline="", encoding="ascii") as stream:
        writer = csv.writer(stream)
        writer.writerow(["Part Number", "Description", "Spec", "Qty", "Reference"])
        for ref, (symbol, value, _, _) in parts.items():
            description = "MLCC " + value if ref.startswith("C") else value
            writer.writerow([symbol, description, value, 1, ref])
    make_fake_schematic(
        base / "board_sch.pdf", page_titles, page_parts,
        page_order=[1, 2] if revision == "A" else [2, 1],
        nets=["P12V", "P3V3", "I2C_QA_SDA", "I2C_QA_SCL", "CARD_RST", "CARD_RST_N", "AUX_EN"],
    )
    (base / "synthetic-power.dsn").write_bytes(Path(__file__).with_name("control-page.dsn").read_bytes())
    (base / "i2c_map_declared_01.csv").write_text(
        "kind,label,refdes,mpn,addr7,net\ndevice,QA_SENSOR,U5,ZZ9000GF,0x4A,I2C_QA_SDA\n",
        encoding="ascii",
    )


if __name__ == "__main__":
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "public/comparison/engine"))
    if sys.argv[1] == "--long-gpio":
        import json
        from autocheck.ui_ctrl_pull import gpio_table
        state = {"list_tokens": ["GPIO"], "list_rows": [
            {"key_net": f"GPIO{i}", "nets": "x" * (size - 1) + "界"}
            for i, size in enumerate((25000, 1000001), 1)
        ]}
        print(json.dumps(gpio_table(state)))
    else:
        for side in "AB":
            write_board(Path(sys.argv[1]) / side, side)
