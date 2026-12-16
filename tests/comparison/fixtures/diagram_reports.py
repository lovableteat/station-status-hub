"""Tiny invented power tree and the repository's paper I²C board. Print engine HTML for UI tests."""
import json
import sys
import base64
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory

FIXTURES = Path(__file__).resolve().parent
ENGINE = FIXTURES.parents[2] / "public/comparison/engine"


def paper_trees():
    def rail(name, v, src, candidates, **extra):
        return dict(v=v, vsrc=src, vcands=candidates, members=[name], loads=[], conns=[], **extra)

    def edge(ref, output, kind="buck"):
        return dict(rail_in="PAPER_IN", rail_out=output, conv=ref, built=True, mpn="PAPER-PART",
                    kind=kind, page=2, en=[], pg=[], via=[])

    def candidate(v, detail):
        return {"src": "腳名", "v": v, "detail": detail}

    root = rail("PAPER_IN", 12.345, "名稱", [{"src": "名稱", "v": 12.345, "detail": "net 名稱"}])
    load = rail("LOAD", 1.8, "腳名", [candidate(1.8, "U2.A"), candidate(1.8, "U3.B"),
                candidate(1.8004, "U4.C"), candidate(1.6, "U5.D")], vconflict="電壓來源不一致: 紙板上的兩組腳名")
    diode = rail("DIODE_OUT", 12.345, "≈diode", [{"src": "diode", "v": 12.345,
                 "detail": "D1 從 PAPER_IN 12.345 V，未扣 Vf"}], vapprox=True)
    nets = ["BIAS1", "BIAS2", "SENSE"]
    rails = {"PAPER_IN": root, "LOAD": load, "DIODE_OUT": diode}
    rails.update({net: rail(net, None, "", []) for net in nets})
    tree = dict(rows=[dict(level=0, tree="PAPER_IN", kind="input")], rails=rails,
                edges=[edge("U1", "LOAD"), edge("D1", "DIODE_OUT", "diode")],
                orphans=[dict(rail=net, internal=True, parent_ic="D1" if net == "SENSE" else "U1",
                              voltage=None, source="bias") for net in nets])
    old = dict(tree, edges=[*tree["edges"], edge("U8", "PREVIOUS")],
               rails={**rails, "PREVIOUS": rail("PREVIOUS", 2.505, "FB", [{"src": "FB", "v": 2.505, "detail": "U8.FB"}])})
    return tree, old


def reports():
    sys.path.insert(0, str(ENGINE))
    from autocheck.cli import write_diagrams
    from autocheck.loader import classify, files_in
    from autocheck.pipeline import run_single

    board = run_single(classify(files_in(FIXTURES / "B")), "Paper")
    assert board.i2c_map["buses"]
    tree, _ = paper_trees()
    out = {}
    with TemporaryDirectory() as temp:
        for name, label in [("compare", "紙板甲"), ("single", "")]:
            folder = Path(temp) / name
            folder.mkdir()
            power = tree if label else dict(tree, orphans=[])
            mapped = dict(board.i2c_map, declared_file="paper-declared.csv" if label else "",
                          declared=[{"verdict": v} for v in ["不符", "相符", "不符"]] if label else [])
            warnings = []
            paths = write_diagrams(power, None, mapped, label, "紙板乙", "test", {}, warnings, folder, name,
                                   page_url=lambda page: f"TEST_schematic_B1.pdf#page={page}", publish=False)
            assert not warnings, warnings
            out[name] = {key: paths[key].read_text(encoding="utf-8")
                         for key in ["ptree_html", "i2c_html", "i2c_block_html", "ptree_drawio", "i2c_block_drawio"]}
    return out


def revision_reports(pdf_sides):
    """Build real chart and PDF artifacts for a synthetic I²C converter on both revisions."""
    sys.path.insert(0, str(ENGINE))
    from autocheck.fakeschem import make_fake_schematic
    from pypdf import PdfReader
    for adapter in ("browser_compat.py", "power_tree_compat.py"):
        runpy.run_path(str(ENGINE.parent / adapter))
    bridge = runpy.run_path(str(ENGINE.parent / "browser_bridge.py"))
    with TemporaryDirectory() as temp:
        work = Path(temp)
        payload = {"aLabel": "A1", "bLabel": "B1", "options": {}}
        for side in ("a", "b"):
            folder = work / side
            folder.mkdir()
            for source in (FIXTURES / side.upper()).iterdir():
                if source.suffix not in (".csv", ".dat"):
                    continue
                text = source.read_text(encoding="utf-8").replace("TMP451", "PAPER_PMIC")
                if source.name == "pstchip.dat":
                    text = text.replace("  'SCL':", "  'VIN':\n    PIN_NUMBER='(5)';\n  'VOUT':\n    PIN_NUMBER='(6)';\n  'SCL':")
                if source.name == "pstxnet.dat":
                    text += "\nNET_NAME\n'P5V'\nNODE_NAME U1 5\n\n 'VIN':;\nNET_NAME\n'P1V8'\nNODE_NAME U1 6\n\n 'VOUT':;\n"
                (folder / source.name).write_text(text, encoding="utf-8")
            (folder / "test.dsn").write_bytes((FIXTURES / "control-page.dsn").read_bytes())
            if side in pdf_sides:
                order = [2, 1] if side == "a" else [1, 2]
                make_fake_schematic(folder / "schematic.pdf", {1: "POWER", 2: "COVER"},
                                    {1: [("U1", f"PAPER_PMIC_{side.upper()}"), ("C1", "1uF")]}, page_order=order)
            payload[side] = [str(path) for path in folder.iterdir()]
        result = bridge["_run"](payload, work, lambda _: None)
        artifacts = []
        pages = {}
        clean_pages = {}
        for item in result["artifacts"]:
            key = item["key"]
            if key.startswith(("ptree_html", "i2c_html", "i2c_block_html", "schematic", "annotations", "power_drawio", "i2c_drawio")):
                file = Path(item["path"])
                artifacts.append(dict(key=key, name=item["name"], mime=item["mime"],
                                      base64=base64.b64encode(file.read_bytes()).decode("ascii")))
                if key.startswith("schematic"):
                    side = "a" if key in ("schematic_a", "schematic_clean_a") else "b"
                    page, = [i for i, leaf in enumerate(PdfReader(file).pages, 1)
                             if f"PAPER_PMIC_{side.upper()}" in leaf.extract_text()]
                    if key.startswith("schematic_clean_"):
                        clean_pages[side] = page
                    else:
                        pages[side] = page
        if set(pdf_sides) == {"a", "b"}:
            assert pages["a"] != pages["b"], pages
            viewer = next(item for item in result["artifacts"] if item["key"] == "viewer")
            sides = json.loads(Path(viewer["path"]).read_text(encoding="utf8"))["sides"]
            for side in "ab":
                assert clean_pages[side] + sides[side]["index_pages"] == pages[side]
        return dict(artifacts=artifacts, pages=pages, models={key: bridge["_plain"](result[key]) for key in ("powerTree", "powerTreeA", "i2cMap", "i2cMapA")}, power=bridge["_plain"](result["powerTreeA"]), i2c=bridge["_plain"](result["i2cMapA"]))


if __name__ == "__main__":
    print(json.dumps(revision_reports(sys.argv[1]) if len(sys.argv) > 1 else reports()))
