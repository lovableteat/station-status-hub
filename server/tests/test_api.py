"""server/autocheck_api against the repository's synthetic comparison fixture (tests/comparison/fixtures)."""
from __future__ import annotations

import base64
import datetime
import io
import json
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from autocheck_api.app import create_app
from autocheck_api.engine import RequestError, materialize

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "comparison" / "fixtures"
TOKEN = "test-token"


@pytest.fixture(scope="module")
def client():
    app = create_app(engine_dir=ROOT / "public" / "comparison", token=TOKEN, origins="http://localhost:8080")
    with TestClient(app) as client:
        yield client


def auth() -> dict:
    return {"Authorization": f"Bearer {TOKEN}"}


def revision(label: str, folder: str):
    """File references plus multipart parts for one fixture revision, laid out like the page sends them."""
    refs, files = [], []
    for path in sorted((FIXTURES / folder).iterdir()):
        part = f"{label}-{len(files)}"
        refs.append({"path": f"{label}/{path.name}", "part": part})
        files.append((part, (f"{label}/{path.name}", path.read_bytes(), "application/octet-stream")))
    return refs, files


def post(client, kind, request, files=(), headers=None):
    return client.post(f"/api/autocheck/{kind}", data={"request": json.dumps(request)}, files=list(files),
                       headers=auth() if headers is None else headers)


def temp_dirs() -> int:
    return sum(1 for path in Path(tempfile.gettempdir()).iterdir() if path.name.startswith("autocheck-"))


@pytest.fixture(scope="module")
def run_result(client):
    a, a_files = revision("EVT", "A")
    b, b_files = revision("DVT", "B")
    before = temp_dirs()
    response = post(client, "run", {"a": a, "b": b, "aLabel": "EVT", "bLabel": "DVT", "options": {"library": "devices: []\n"}}, a_files + b_files)
    assert response.status_code == 200, response.text
    assert temp_dirs() == before, "the request's temporary folder is removed"
    return response.json()


def test_classify_uses_placement_pages_for_competing_pdfs_and_returns_relative_ties(client):
    from reportlab.pdfgen.canvas import Canvas

    pages = ["R1 R2 R3 R4", "C1 C2 C3 C4"]
    placed = "".join(f"PART_NAME\n{ref} 'QA':;\nP_PATH=':page{i}_TEST';\n"
                     for i, page in enumerate(pages, 1) for ref in page.split()).encode("ascii")

    def drawing(lines):
        stream = io.BytesIO()
        canvas = Canvas(stream)
        for text in lines:
            canvas.drawString(72, 72, text)
            canvas.showPage()
        canvas.save()
        return stream.getvalue()

    def classify(first):
        files = {"pstxprt.dat": placed, "pstxnet.dat": b"", "pstchip.dat": b"",
                 "a.pdf": drawing(first), "b.pdf": drawing(pages)}
        refs = [{"path": f"Board/{name}", "part": f"p{i}"} for i, name in enumerate(files)]
        uploads = [(ref["part"], (ref["path"], blob, "application/octet-stream")) for ref, blob in zip(refs, files.values())]
        response = post(client, "classify", {"files": refs}, uploads)
        assert response.status_code == 200, response.text
        return response.json()

    picked = classify(["R1 C1 R2 C2", "R3 C3 R4 C4"])
    assert picked["selected"]["pdf"] == "Board/b.pdf"
    assert "看內容選的" in picked["reasons"]["pdf"] and "pdf_ask" not in picked["reasons"]
    tied = classify(pages)
    assert tied["selected"]["pdf"] == "Board/a.pdf"
    assert tied["reasons"]["pdf_ask"].splitlines() == ["Board/a.pdf", "Board/b.pdf"]


def test_classify_matches_desktop_and_run_uses_the_selected_sources(client, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck.loader import classify_report, files_in
    from hashlib import sha256

    refs, kit = control_kit("Paper")
    originals = {Path(name).name: data for _, (name, data, _) in kit}
    candidates = {}
    for name in ("pstxnet.dat", "pstxprt.dat", "pstchip.dat"):
        candidates[f"Kit/Main/{name}"] = originals[name]
        candidates[f"Kit/Spare/{name}"] = originals[name]
        candidates[f"Kit/Loose/{name[:-4]}/{name}"] = originals[name]
    candidates["Kit/Spare/pstxprt.dat"] = b"PART_NAME\nX91 'PAPER':;\n"
    candidates.update({"Kit/notes.csv": b"letter,weight\nx,2", "Kit/parts.csv": originals["bom.csv"],
                       "Kit/other.pdf": originals["schematic.pdf"], "Kit/Main/sch_paper.pdf": originals["schematic.pdf"],
                       "Kit/far.dsn": b"", "Kit/Main/paper.dsn": b"",
                       "Kit/i2c_map_declared_z.csv": b"kind,refdes,net,label\ndevice,X9,PAPER_Z,PaperZ",
                       "Kit/i2c_map_declared_a.csv": b"kind,refdes,net,label\ndevice,X9,PAPER_A,PaperA"})

    def packet(items, classify=False):
        refs, uploads = [], []
        for i, (path, data) in enumerate(items):
            part = f"p{i}"
            refs.append({"path": path, "part": part, "size": len(data)})
            content = b"" if classify and (path.endswith((".dsn", "pstxnet.dat", "pstchip.dat")) or "i2c_map_declared" in path) else data
            uploads.append((part, (path, content, "application/octet-stream")))
        return refs, uploads

    for path, data in candidates.items():
        target = tmp_path / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(data)
    found, why = classify_report(files_in(tmp_path))
    relative = {role: path.relative_to(tmp_path).as_posix() for role, path in found.items()}
    inputs, uploads = packet(reversed(candidates.items()), classify=True)
    response = post(client, "classify", {"files": inputs}, uploads)
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["selected"] == relative and report["reasons"] == why
    assert set(relative) == {"pstxnet", "pstxprt", "pstchip", "bom", "pdf", "dsn", "i2c_declared"}
    assert "請確認" in why["pstxnet"] and relative["pstxprt"] == "Kit/Main/pstxprt.dat"
    assert relative["i2c_declared"] == "Kit/i2c_map_declared_a.csv"
    assert report["bomParents"] == ["Kit"]
    assert not post(client, "classify", {"files": []}, headers={}).is_success
    # Override just the parts netlist on B. The hashes are those recorded by the engine parser.
    a_refs, a_uploads = control_kit("Paper")
    for picked in (relative["pstxprt"], "Kit/Spare/pstxprt.dat"):
        choices = {**relative, "pstxprt": picked}
        b_refs, b_uploads = packet((p, candidates[p]) for k, p in choices.items() if k in ("pstxnet", "pstxprt", "pstchip", "bom", "i2c_declared"))
        options = {}
        declared_name = "i2c_map_declared_a.csv"
        if picked != relative["pstxprt"]:
            declared_name = "manual.csv"
            options["i2cDeclared"] = {"path": declared_name, "part": "explicit"}
            b_uploads.append(("explicit", (declared_name, candidates["Kit/i2c_map_declared_z.csv"], "text/csv")))
        run = post(client, "run", {"a": a_refs, "b": b_refs, "options": options}, a_uploads + b_uploads)
        assert run.status_code == 200, run.text
        result = run.json()
        assert Path(result["i2cMap"]["declared_file"]).name == declared_name
        sources = {s["role"]: s for s in result["meta"]["b"]["sources"]}
        assert sources["pstxprt"]["sha256"] == sha256(candidates[picked]).hexdigest()
        assert sources["bom"]["sha256"] == sha256(candidates[relative["bom"]]).hexdigest()


@pytest.mark.parametrize(("a_pdf", "b_pdf", "dsn"), [
    (False, False, False), (False, True, False), (True, False, False),
    (False, False, True), (True, True, False),
])
def test_compare_optional_input_matrix(client, a_pdf, b_pdf, dsn):
    def side(label, pdf):
        refs, uploads = control_kit(label, with_diagrams=dsn)
        suffixes = (".dat",) + ((".pdf",) if pdf else ()) + ((".dsn",) if dsn else ())
        return [r for r in refs if r["path"].endswith(suffixes)], [f for f in uploads if f[1][0].endswith(suffixes)]
    result = checked_job(client, "run", side("Paper", a_pdf), side("Cloth", b_pdf), ("", " "))
    assert [result["meta"][key]["label"] for key in ("a", "b")] == ["A", "B"]
    assert artifact_bytes(result, "pdf").startswith(b"%PDF")
    assert "追蹤表" in load_workbook(io.BytesIO(artifact_bytes(result, "xlsx"))).sheetnames
    keys = {a["key"] for a in result["artifacts"]}
    assert {"json", "caps", "circuit_a", "circuit_b", "ptree_html"} <= keys
    assert result["hasSchematicPdfB"] is b_pdf
    assert ("schematic" in keys) is b_pdf and ("annotations" in keys) is b_pdf
    assert ("schematic_a" in keys) is a_pdf
    assert not any("報表輸出未完整完成" in warning for warning in result["warnings"])


def test_classification_preflight_checks_original_sizes_and_paths(tmp_path):
    # These candidates need only names; their original sizes must not use the transfer budget.
    refs = [{"path": f"{n}.pdf", "size": 5 * 1024 ** 3, "part": "empty"} for n in range(4)]
    materialize("classify", {"files": refs}, {"empty": io.BytesIO(b"")}, tmp_path)
    for paths, sizes, message in [
        (["../bad.pdf"], [1], "路徑"), (["a.dsn", "A.dsn"], [1, 1], "重複"),
        (["big.pdf"], [5 * 1024 ** 3 + 1], "限制"),
        (["small.pdf"], [-1], "大小"),
        ([f"{i}.pdf" for i in range(1001)], [0] * 1001, "限制"),
    ]:
        refs = [{"path": p, "size": size, "part": "empty"} for p, size in zip(paths, sizes)]
        with pytest.raises(RequestError, match=message):
            materialize("classify", {"files": refs}, {"empty": b""}, tmp_path)


def test_health_reports_engine_limits_and_auth(client):
    response = client.get("/api/autocheck/health")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] and body["service"] == "autocheck-api" and body["auth"] == "token"
    assert body["engine"]["revision"] == "2026-12-29" and body["engine"]["files"] == 110
    assert body["limits"] == {"count": 1000, "file": 5 * 1024 ** 3, "total": 16 * 1024 ** 3}
    assert client.get("/api/autocheck/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.get("/api/autocheck/health", headers=auth()).status_code == 200


def test_cors_allows_only_the_configured_site(client):
    allowed = client.options("/api/autocheck/run", headers={"Origin": "http://localhost:8080", "Access-Control-Request-Method": "POST",
                                                           "Access-Control-Request-Headers": "authorization"})
    assert allowed.status_code == 200 and allowed.headers["access-control-allow-origin"] == "http://localhost:8080"
    denied = client.options("/api/autocheck/run", headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"})
    assert denied.status_code == 400


def test_jobs_need_the_token(client):
    assert post(client, "library", {"yaml": "devices: []\n"}, headers={}).status_code == 401
    assert post(client, "library", {"yaml": "devices: []\n"}, headers={"Authorization": "Bearer nope"}).status_code == 401
    assert post(client, "library", {"yaml": "devices: []\n"}).status_code == 200


def test_bad_requests_are_rejected_before_the_engine_runs(client):
    assert post(client, "nope", {}).status_code == 404
    assert post(client, "run", None).json() == {"error": "工作內容格式無效"}
    assert client.post("/api/autocheck/run", files=[("f0", ("x", b"x"))], headers=auth()).json() == {"error": "缺少 request 欄位"}
    assert "JSON" in client.post("/api/autocheck/run", data={"request": "{"}, headers=auth()).json()["error"]
    traversal = post(client, "run", {"a": [{"path": "../../etc/passwd", "part": "f0"}], "b": []}, [("f0", ("x", b"x"))])
    assert traversal.status_code == 400 and "上層目錄" in traversal.json()["error"]
    missing = post(client, "run", {"a": [{"path": "EVT/pstxnet.dat", "part": "nope"}], "b": []})
    assert missing.status_code == 400 and "缺少檔案內容" in missing.json()["error"]
    incomplete = post(client, "run", {"a": [{"path": "EVT/pstxnet.dat", "part": "f0"}], "b": [], "aLabel": "EVT", "bLabel": "DVT"},
                      [("f0", ("EVT/pstxnet.dat", b"NET_NAME"))])
    assert incomplete.status_code == 400 and "缺少必要 netlist" in incomplete.json()["error"]


def test_sku_peek_over_http_and_unknown_kinds_still_refused(client, monkeypatch):
    """The 上件組合（SKU） picker asks the server about one side's DSN as multipart, like the browser worker; nothing else changes."""
    monkeypatch.syspath_prepend(str(FIXTURES))
    from dsn_revisions import revision_dsn
    before = temp_dirs()
    # Without a part list the parts are those that carry a PCB Footprint, as the engine reads a DSN alone.
    marked = revision_dsn(True, extra=[("R5", {"PCB Footprint": "Shape-R", "SKU_A": "NI", "SKU_B": ""}),
                                       ("C1_A", {"PCB Footprint": "Shape-C", "SKU_A": "", "SKU_B": ""})])
    request = {"dsn": {"path": "design/drawing.dsn", "part": "f0"}, "choice": "SKU_A", "options": {"config": "{}\n"}}
    response = post(client, "sku", request, [("f0", ("drawing.dsn", marked, "application/octet-stream"))])
    assert response.status_code == 200, response.text
    answer = response.json()
    assert answer["available"] is True and answer["sku"] == "SKU_A" and answer["how"] == "manual"
    assert [c["name"] for c in answer["columns"]] == ["SKU_A", "SKU_B"] and answer["columns"][0]["ni"] == 1
    assert answer["bomDecides"] is False and temp_dirs() == before
    # Without a choice the one column that carries a mark is picked by itself.
    del request["choice"]
    auto = post(client, "sku", request, [("f0", ("drawing.dsn", marked, "application/octet-stream"))]).json()
    assert (auto["sku"], auto["how"]) == ("SKU_A", "auto")
    plain = post(client, "sku", request, [("f0", ("drawing.dsn", revision_dsn(False), "application/octet-stream"))])
    assert plain.json() == {"available": False}
    assert post(client, "sku", {"options": {}}).json() == {"error": "檔案路徑無效"}
    assert post(client, "sku", dict(request, options={"config": 5}), [("f0", ("drawing.dsn", marked))]).json() == {"error": "config 格式或大小無效"}
    assert post(client, "nope", {}).status_code == 404
    assert post(client, "skus", {}).status_code == 404


def test_custom_dnp_growth_with_and_without_sku(client, monkeypatch):
    monkeypatch.syspath_prepend(str(FIXTURES))
    from dsn_revisions import revision_dsn
    assert post(client, "rulepool", {"action": "evaluate"}).json()["customDnp"] is False
    from autocheck import rulepool
    profile = rulepool.new_profile("自訂", options={"not_populated": ["NI", "OMIT"]})
    assert post(client, "rulepool", {"action": "evaluate", "profile": profile}).json()["customDnp"] is True

    def growth(items, *, choice=None, bom=False, parts=False, options=None):
        board = revision_dsn(parts=False, extra=items)
        files = [("f0", ("board.dsn", board))]
        request = {"dsn": {"path": "board.dsn", "part": "f0"}, "choice": choice,
                   "options": options if options is not None else {"ruleProfile": profile}}
        if bom:
            files.append(("f1", ("bom.csv", b"Part Number,Description,Spec,Qty,Reference\nR,abc,cde,1,R9\n")))
            request["bom"] = {"path": "bom.csv", "part": "f1"}
        if parts:
            prt = "".join(f"PART_NAME\n{ref} 'QA':;\nP_PATH=':page1_QA';\n" for ref, _ in items)
            files.append(("f2", ("pstxprt.dat", prt.encode())))
            request["pstxprt"] = {"path": "pstxprt.dat", "part": "f2"}
        response = post(client, "dnp", request, files)
        assert response.status_code == 200, response.text
        return response.json()["growth"]

    general = [("R9", {"Optional": "OMIT"})]
    assert growth(general) == {"default": 0, "now": 1, "added": ["OMIT"], "sku": "", "more": ["R9"]}
    assert growth(general, options={}) is None
    assert growth(general, bom=True) is None
    sku = [("U5", {"SKU_A": "OMIT", "SKU_B": ""})]
    assert growth(sku, choice="SKU_B") is None
    assert growth(sku, choice="") is None
    assert growth(sku, choice="SKU_A", parts=True) == growth(sku) == {
        "default": 0, "now": 1, "added": ["OMIT"], "sku": "SKU_A", "more": ["U5"]}
    base = [(f"C{i}", {"Optional": "NI"}) for i in range(1, 11)]
    assert growth(base + general, parts=True) is None  # exactly 10%
    assert growth(base[:-1] + general, parts=True)["now"] == 10
    assert growth(base + general, options={"config": "dnp: {growth_confirm_pct: 9}", "ruleProfile": profile})["now"] == 11


def test_materialize_applies_the_worker_limits(tmp_path):
    parts = {f"f{i}": b"x" for i in range(1001)}
    refs = [{"path": f"{i}.dat", "part": f"f{i}"} for i in range(1001)]
    with pytest.raises(RequestError, match="輸入超過限制"):
        materialize("run", {"a": refs, "b": []}, parts, tmp_path)
    with pytest.raises(RequestError, match="重複檔案路徑"):
        materialize("run", {"a": [{"path": "x.dat", "part": "f0"}, {"path": "X.DAT", "part": "f1"}], "b": []}, parts, tmp_path)
    with pytest.raises(RequestError, match="railMap 格式"):
        materialize("run", {"a": [], "b": [], "options": {"railMap": "text"}}, parts, tmp_path)
    prepared = materialize("run", {"a": [{"path": "EVT/pstxnet.dat", "part": "f0"}], "b": [], "options": {"library": "devices: []\n"}}, parts, tmp_path)
    assert Path(prepared["a"][0]).read_bytes() == b"x" and prepared["root"] == str(tmp_path)
    assert prepared["options"]["library"] == "devices: []\n" and prepared["options"]["datasheets"] == []


def test_run_returns_the_browser_contract(run_result):
    assert run_result["meta"]["a"]["label"] == "EVT" and run_result["meta"]["b"]["label"] == "DVT"
    assert any(finding["rule"] == "MLCC_DERATING" and finding["status"] == "NEW" for finding in run_result["findings"])
    assert any(finding["status"] == "CHANGE" for finding in run_result["findings"])
    rows = run_result["rows"]
    assert rows and len({row["key"] for row in rows}) == len(rows)
    assert all(isinstance(row.get("parent"), str) and isinstance(row.get("children"), list) for row in rows)
    assert isinstance(run_result["rootcause"], dict)
    keys = [artifact["key"] for artifact in run_result["artifacts"]]
    assert len(keys) == len(set(keys))
    for key in ("pdf", "xlsx", "json", "schematic", "annotations"):
        assert key in keys, keys
    assert all("path" not in artifact for artifact in run_result["artifacts"]), "temporary paths never leave the server"
    artifacts = {artifact["key"]: artifact for artifact in run_result["artifacts"]}
    assert base64.b64decode(artifacts["schematic"]["bytes"]).startswith(b"%PDF")
    workbook = load_workbook(io.BytesIO(base64.b64decode(artifacts["xlsx"]["bytes"])))
    sheet = workbook["追蹤表"]
    head = [cell.value for cell in sheet[1]]
    assert "父項" in head and "PDF" in head
    pdf_column = head.index("PDF")
    assert all(row[pdf_column].data_type == "f" for row in sheet.iter_rows(min_row=2)), "PDF link formulas survive the safety pass"
    # 2026-12-02 engine: Chinese rule names for the rows, and side B's control-signal review beside the comparison.
    assert all(isinstance(run_result["ruleNames"].get(row["rule"]), str) for row in rows)
    assert run_result["ctrlPull"]["single"] is False and run_result["ctrlPull"]["label"] == "DVT"
    assert "控制訊號 PU_PD (DVT)" in workbook.sheetnames


def control_kit(label: str, *, cover=False, with_diagrams=False):
    """An invented board: SLOT_PRSNT_N leaves through J1 with only a drawn, not fitted pull-up (R4 is not in the BOM),
    CARD_RST_N stays on the board, FAN_EN has a built pull-up, BMC_GPIO5 is GPIO-named."""
    parts = {
        "C1": ("C_TX_C0402", "1uF 6.3V", [("1", "P3V3"), ("2", "GND")]),
        "U1": ("MCU8", "MCU8", [("VDD", "P3V3"), ("GND", "GND"), ("PRSNT", "SLOT_PRSNT_N"), ("EN", "FAN_EN"),
                                ("IO5", "BMC_GPIO5"), ("RST", "CARD_RST_N")]),
        "U2": ("FANDRV", "FANDRV", [("VDD", "P3V3"), ("GND", "GND"), ("EN", "FAN_EN"), ("RST", "CARD_RST_N")]),
        "J1": ("CONN4", "CONN4", [("1", "SLOT_PRSNT_N"), ("2", "GND"), ("3", "BMC_GPIO5"), ("4", "P3V3")]),
        "R3": ("RES3", "10Kohm", [("1", "FAN_EN"), ("2", "P3V3")]),
        "R4": ("RES4", "10Kohm", [("1", "SLOT_PRSNT_N"), ("2", "P3V3")]),
    }
    if with_diagrams:
        parts["U1"][2].extend([("SDA", "TEST_SDA"), ("SCL", "TEST_SCL")])
        parts["U3"] = ("TEST_REG", "TEST_REG", [("VIN", "P12V"), ("VOUT", "P3V3"), ("GND", "GND")])
    nets, chips, prts = {}, [], []
    for ref, (primitive, value, pins) in parts.items():
        pin_text = "\n".join(f"  '{name}':\n    PIN_NUMBER='({n + 1})';" for n, (name, _) in enumerate(pins))
        chips.append(f"primitive '{primitive}';\npin\n{pin_text}\nend_pin;\nbody\nVALUE='{value}';\nend_body;\nend_primitive;")
        prts.append(f"PART_NAME\n{ref} '{primitive}':;\nP_PATH=':page1_POWER';")
        for n, (name, net) in enumerate(pins):
            nets.setdefault(net, []).append(f"NODE_NAME {ref} {n + 1}\n\n '{name}':;")
    bom = "Part Number,Description,Spec,Qty,Reference\n" + "\n".join(
        f"PN_{ref},{'MLCC ' if ref == 'C1' else ''}{value},{value},1,{ref}" for ref, (_, value, _) in parts.items() if ref != "R4")
    texts = {"pstchip.dat": "\n".join(chips), "pstxprt.dat": "\n".join(prts), "bom.csv": bom,
             "pstxnet.dat": "\n".join(f"NET_NAME\n'{net}'\n" + "\n".join(nodes) for net, nodes in nets.items())}
    import sys
    sys.path.insert(0, str(ROOT / "public" / "comparison" / "engine"))
    from autocheck.fakeschem import make_fake_schematic
    with tempfile.TemporaryDirectory() as folder:
        pdf = Path(folder) / "schematic.pdf"
        make_fake_schematic(pdf, {1: "POWER"}, {1: [(ref, value) for ref, (_, value, _) in parts.items()]},
                            nets=["SLOT_PRSNT_N", "FAN_EN", "BMC_GPIO5", "CARD_RST_N", "P3V3", "GND"])
        if cover:
            from pypdf import PdfReader, PdfWriter
            writer = PdfWriter()
            writer.add_blank_page(width=600, height=800)
            writer.append(PdfReader(io.BytesIO(pdf.read_bytes())))
            writer.write(str(pdf))
        data = {**{name: text.encode("utf-8") for name, text in texts.items()}, "schematic.pdf": pdf.read_bytes()}
    refs, files = [], []
    if with_diagrams:
        data["test.dsn"] = (FIXTURES / "control-page.dsn").read_bytes()
    for name, content in data.items():
        part = f"{label}-{len(files)}"
        refs.append({"path": f"{label}/{name}", "part": part})
        files.append((part, (f"{label}/{name}", content, "application/octet-stream")))
    return refs, files


def test_single_board_returns_the_control_signal_review(client):
    refs, files = control_kit("MB")
    response = post(client, "single", {"a": [], "b": refs, "bLabel": "MB", "options": {}}, files)
    assert response.status_code == 200, response.text
    result = response.json()
    control = result["ctrlPull"]
    assert control["label"] == "MB" and control["single"] is True and control["coverage"]["hit_nodes"] == 3
    waiting, = control["tables"]["warn"]
    assert waiting["Net"] == "SLOT_PRSNT_N" and waiting["_key"] == "CTRL_PULL_NONE|SLOT_PRSNT_N" and waiting["_status"] == "單板"
    assert waiting["本板上下拉"].startswith("有畫未上件：R4 ") and waiting["出板位置"].startswith("J1.1") and waiting["#"] == "#1"
    assert "請確認對接端或 IC / 模組內部是否提供上下拉" in waiting["請確認"]
    assert sorted((row["Net"], row["狀態"], row["分級"]) for row in control["tables"]["all"]) == [
        ("CARD_RST_N", "NONE", "N2"), ("FAN_EN", "PU", ""), ("SLOT_PRSNT_N", "NONE", "N1")]
    assert [row["Net"] for row in control["tables"]["gpio"]] == ["BMC_GPIO5"] and control["tables"]["unknown"] == []
    assert control["annotated"] == {"rows": 1, "located": 1, "boxed": 1} and control["limits"] and control["intro"]
    artifacts = {artifact["key"]: artifact for artifact in result["artifacts"]}
    assert len(artifacts) == len(result["artifacts"]), "artifact keys are unique"
    assert artifacts["schematic"]["name"] == "ctrl_pull_MB_schematic.pdf"
    assert base64.b64decode(artifacts["schematic"]["bytes"]).startswith(b"%PDF")
    sidecar = json.loads(base64.b64decode(artifacts["annotations"]["bytes"]))
    assert sidecar["rows"]["CTRL_PULL_NONE|SLOT_PRSNT_N"]["pdf_page"] == waiting["頁"]
    workbook = load_workbook(io.BytesIO(base64.b64decode(artifacts["ctrl_pull"]["bytes"])))
    assert workbook.sheetnames == ["控制訊號 PU_PD (MB)", "WARN 清單 (MB)"]
    assert all(cell.data_type != "f" and cell.hyperlink is None for sheet in workbook for row in sheet for cell in row)


def test_1203_single_without_i2c_keeps_its_own_source_and_explanation(client):
    refs, uploads = control_kit("Paper/Check")
    result = checked_job(client, "single", b=(refs, uploads))
    keys = {artifact["key"] for artifact in result["artifacts"]}
    assert {"source", "i2c_html"} <= keys
    assert not {"i2c_csv", "i2c_block_html", "i2c_drawio_b"} & keys
    assert json.loads(artifact_bytes(result, "source")) == {
        "a": "", "b": "Paper/Check", "generated": result["meta"]["generated"],
    }
    assert result["source"] == json.loads(artifact_bytes(result, "source"))
    no_map = artifact_bytes(result, "i2c_html").decode("utf-8")
    assert "autocheck-no-i2c" in no_map and "沒有 I2C map 可以畫" in no_map


def test_single_board_uses_original_pipeline_without_bom_or_comparison_reports(client):
    refs, files = revision("SOLO", "A")
    refs = [item for item in refs if item["path"].endswith(".dat")]
    files = [item for item in files if item[1][0].endswith(".dat")]
    before = temp_dirs()
    response = post(client, "single", {"a": [], "b": refs, "bLabel": "SOLO", "options": {}}, files)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["mode"] == "single" and result["meta"]["b"]["label"] == "SOLO"
    assert result["rows"] == [] and result["findings"] == []
    assert any(level == "ERROR" for level, _ in result["inputIssues"])
    keys = {artifact["key"] for artifact in result["artifacts"]}
    assert "ptree_html" in keys and "circuit_b" in keys and "xlsx" not in keys and "pdf" not in keys
    # 2026-12-02 engine: the only workbook of a single board is its control-signal table; no PDF without a schematic.
    assert [artifact["name"] for artifact in result["artifacts"] if artifact["name"].endswith((".pdf", ".xlsx"))] == ["ctrl_pull_SOLO.xlsx"]
    assert result["ctrlPull"]["single"] is True and result["ctrlPull"]["tables"]["warn"] == []
    assert temp_dirs() == before
    assert post(client, "single", {"b": [{"path": "../bad.dat", "part": "bad"}]}, [("bad", ("bad", b"x"))]).status_code == 400
    assert post(client, "single", {}, headers={}).status_code == 401


def test_tracker_fills_replies_into_the_workbook(client, run_result, monkeypatch):
    template = next(artifact for artifact in run_result["artifacts"] if artifact["key"] == "xlsx")
    original = base64.b64decode(template["bytes"])
    assert template["name"] == "AutoCheck_tracker_EVT_vs_DVT.xlsx"
    key = run_result["rows"][0]["key"]

    class TestClock(datetime.datetime):
        @classmethod
        def now(cls, tz=None):
            instant = cls(2026, 11, 30, 16, 5, tzinfo=datetime.timezone.utc)
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    with monkeypatch.context() as clock:
        clock.setattr(datetime, "datetime", TestClock)
        response = post(client, "tracker", {"template": {"part": "t"}, "rows": list(reversed(run_result["rows"])),
                                            "aLabel": "EVT", "bLabel": "DVT",
                                            "replies": {key: {"owner": "測試組", "note": "=1+1", "disp": "已確認"}}},
                        [("t", ("template.xlsx", original, "application/octet-stream"))])
    assert response.status_code == 200, response.text
    artifact = response.json()
    assert artifact["key"] == "xlsx" and artifact["name"] == "AutoCheck_tracker_EVT_vs_DVT_回覆_20261130.xlsx" and "path" not in artifact
    before = load_workbook(io.BytesIO(original))
    after = load_workbook(io.BytesIO(base64.b64decode(artifact["bytes"])))
    head = [cell.value for cell in before["追蹤表"][1]]
    assert [cell.value for cell in after["追蹤表"][1]] == [*head, "回覆來源", "批次編號"]
    for old, new in zip(before["追蹤表"].iter_rows(min_row=2), after["追蹤表"].iter_rows(min_row=2), strict=True):
        assert old[head.index("負責人")].value is None
        if old[head.index("追蹤 Key")].value == key:
            assert new[head.index("負責人")].value == "測試組" and new[head.index("處置")].value == "已確認"
            assert [cell.value for cell in new[-2:]] == ["個別", None]
            note = new[head.index("備註")]
            assert note.value == "=1+1" and note.data_type == "s"
        else:
            assert [cell.value for cell in new] == [cell.value for cell in old] + [None, None]
    def formulas(book):
        return {(sheet.title, cell.coordinate): cell.value for sheet in book for row in sheet for cell in row if cell.data_type == "f"}
    original_formulas = formulas(before)
    assert any("HYPERLINK(" in formula and "#nameddest=" in formula for formula in original_formulas.values())
    assert any(sheet == "統計" for sheet, _ in original_formulas)
    assert formulas(after) == original_formulas
    assert after["版本資訊"]["B5"].value == before["版本資訊"]["B5"].value
    assert template["bytes"] == base64.b64encode(original).decode()


def test_reply_download_uses_the_legacy_tracker_headers_for_keys_and_pdf_formulas(client, run_result):
    from openpyxl import Workbook

    key, other = [row["key"] for row in run_result["rows"][:2]]
    book = Workbook()
    sheet = book.active
    sheet.title = "追蹤表"
    sheet.append(["追蹤 Key", "預計版次", "負責人", "填寫日期", "PDF 目的地", "備註", "規則", "處置", "PDF"])
    target = '=IF(OR(版本資訊!$B$5="",E3=""),"",HYPERLINK(版本資訊!$B$5&"#nameddest="&E3,"PDF"))'
    sheet.append([other, "B2", "測試組"])
    sheet.append([key, None, None, None, "paper_dest", None, "PIN_MOVED", None, target])
    book.create_sheet("版本資訊")["B5"] = "paper.pdf"
    buf = io.BytesIO()
    book.save(buf)
    reply = post(client, "tracker", {"template": {"part": "t"}, "rows": run_result["rows"],
                                     "aLabel": "A", "bLabel": "B", "replies": {key: {"note": "確認接腳"}}},
                 [("t", ("paper.xlsx", buf.getvalue(), "application/octet-stream"))])
    assert reply.status_code == 200, reply.text
    updated = load_workbook(io.BytesIO(base64.b64decode(reply.json()["bytes"])))["追蹤表"]
    assert updated["F3"].value == "確認接腳" and updated["A3"].value == key
    assert updated["B2"].value == "B2" and updated["C2"].value == "測試組"
    assert updated["I3"].data_type == "f" and updated["I3"].value == target


def test_library_and_datasheet_jobs(client):
    library = post(client, "library", {"yaml": "devices: []\n"})
    assert library.status_code == 200, library.text
    body = library.json()
    assert body["errors"] == [] and isinstance(body["entries"], list) and body["entries"], "built-in library entries are returned"
    invalid = post(client, "library", {"yaml": "devices: [{name: 1}]\n"})
    assert invalid.status_code in (200, 400) and (invalid.status_code == 400 or invalid.json()["errors"]), "bad YAML entries are reported"
    from reportlab.pdfgen import canvas
    buffer = io.BytesIO()
    page = canvas.Canvas(buffer)
    page.drawString(72, 720, "TMP9999 temperature sensor")
    page.drawString(72, 700, "I2C slave address: 0x4C (7-bit)")
    page.save()
    response = post(client, "datasheet", {"file": {"path": "TMP9999.pdf", "part": "d"}, "name": "TMP9999", "mpn": "TMP9999"},
                    [("d", ("TMP9999.pdf", buffer.getvalue(), "application/pdf"))])
    assert response.status_code == 200, response.text
    body = response.json()
    # The synthetic page has no address table, so the draft is empty but complete: entry, YAML, notes and page texts.
    assert body["entry"]["mpn"] == "TMP9999" and "entry_yaml" in body
    assert isinstance(body["pageTexts"], list) and isinstance(body["notes"], list) and isinstance(body["errors"], list)

def checked_job(client, kind, a=(), b=(), labels=("A1", "B1"), config=None):
    a_refs, a_files = a or ([], [])
    b_refs, b_files = b or ([], [])
    opts = {} if config is None else {"config": config}
    response = post(client, kind, {"a": a_refs, "b": b_refs, "options": opts,
                                   "aLabel": labels[0], "bLabel": labels[1]}, a_files + b_files)
    assert response.status_code == 200, response.text
    return response.json()


def artifact_bytes(result, key):
    artifact, = [item for item in result["artifacts"] if item["key"] == key]
    return base64.b64decode(artifact["bytes"])


def test_1203_desktop_and_api_agree_on_every_finding_row_sheet_and_diagram(client, tmp_path):
    import subprocess
    import sys
    from lxml import etree, html
    from pypdf import PdfReader

    desktop = ROOT / "tmp/codex-desktop-code-1203"
    if not desktop.is_dir():
        # Comparing against the website's own engine would compare the engine with itself and prove nothing.
        pytest.skip("desktop AutoCheck 2026-12-03 copy (tmp/codex-desktop-code-1203) is not on this machine; "
                    "the desktop/API parity check needs the desktop code as its reference")
    a = control_kit("Paper/Before", with_diagrams=True)
    b = control_kit("Paper/After", with_diagrams=True)
    b = _replace_upload(b, "pstxprt.dat", lambda data: data.replace(
        b"U3 'TEST_REG':;", b"U3 'TEST_REG':;\nNV_PN='PAPER_OTHER_REG';"))
    for name in ("pstchip.dat", "pstxnet.dat"):
        b = _replace_upload(b, name, lambda data: data.replace(b"'VDD'", b"'VPS_AUX'"))
    for _, (name, data, _) in a[1] + b[1]:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    compared = checked_job(client, "run", a, b)
    single = checked_job(client, "single", b=b)
    direct = subprocess.run([sys.executable, "-B", str(FIXTURES / "desktop_1203.py"), str(desktop),
                             compared["meta"]["generated"], single["meta"]["generated"]],
                            cwd=tmp_path, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert direct.returncode == 0, direct.stderr
    output = tmp_path / "direct"
    expected = json.loads((output / "expected.json").read_text(encoding="utf-8"))
    assert expected["supply"] == ["P3V3"]
    assert compared["source"]["a"] == "Paper/Before" and compared["source"]["b"] == "Paper/After"

    counts = {}
    for kind, result, workbook, key in (
        ("compare", compared, "AutoCheck_tracker_A1_vs_B1.xlsx", "xlsx"),
        ("single", single, "ctrl_pull_B1.xlsx", "ctrl_pull"),
    ):
        for field in ("findings", "rows", "findingWording"):
            assert result[field] == expected[kind][field], (kind, field)
            assert all(row.get("rule") != "BOM_NETLIST_MISMATCH" for row in result[field])
        assert result["findings"] and result["rows"]
        assert any(row["wording"]["tag"] and row["title"] != row["wording"]["title"] for row in result["rows"])
        web_book = load_workbook(io.BytesIO(artifact_bytes(result, key)))
        desktop_book = load_workbook(output / kind / workbook)
        assert web_book.sheetnames == desktop_book.sheetnames
        if kind == "compare":
            assert any(cell.value == "說明開頭的標籤" for cell in web_book["版本資訊"]["A"])
            assert any(cell.value == "U3" for cell in web_book["BOM 一致性"]["B"])
            assert any(row[0].value == "B1 BOM vs netlist" and "料號不同 1" in row[1].value
                       for row in web_book["版本資訊"])
            desk_meta, web_meta = desktop_book["版本資訊"], web_book["版本資訊"]
            assert compared["meta"]["config_hash"] in web_meta["B3"].value
            assert web_meta["B5"].value == "AutoCheck_A1_vs_B1_schematic_B1.pdf"
            # The website uses a stable settings fingerprint and a local download link.
            for coordinate in ("B3", "B5"):
                desk_meta[coordinate] = web_meta[coordinate].value
        cells = 0
        for name in web_book.sheetnames:
            actual, wanted = sheet_text(web_book[name]), sheet_text(desktop_book[name])
            assert actual == wanted, (name, {p: (actual.get(p), wanted.get(p))
                                             for p in actual.keys() | wanted.keys() if actual.get(p) != wanted.get(p)})
            cells += len(actual)
        for artifact, filename in (("ptree_html", "power_tree_B1.html"), ("i2c_html", "i2c_map_B1.html"),
                                   ("i2c_block_html", "i2c_block_B1.html")):
            texts = lambda contents: html.fromstring(contents.replace("\r\n", "\n")).xpath(
                "//h1/text()|//p//text()|//svg//text/text()|//svg//title/text()")
            actual = texts(artifact_bytes(result, artifact).decode("utf-8"))
            reference = texts((output / kind / filename).read_text(encoding="utf-8"))
            assert actual and actual == reference, artifact
        for artifact, filename in (("power_drawio_b", "power_tree_B1.drawio"), ("i2c_drawio_b", "i2c_block_B1.drawio")):
            actual = etree.fromstring(artifact_bytes(result, artifact)).xpath("//mxCell/@value|//object/@label")
            reference = etree.fromstring((output / kind / filename).read_bytes()).xpath("//mxCell/@value|//object/@label")
            assert actual and actual == reference, artifact
        assert artifact_bytes(result, "i2c_csv") == (output / kind / "i2c_map_B1.csv").read_bytes()
        assert "⚠" in artifact_bytes(result, "ptree_html").decode("utf-8")
        counts[kind] = (len(result["findings"]), len(result["rows"]), len(web_book.sheetnames), cells)

    for key in ("pdf", "schematic", "schematic_a"):
        reader = PdfReader(io.BytesIO(artifact_bytes(compared, key)))
        page = "\n".join(page.extract_text() for page in reader.pages)
        # TrueType Chinese font when the machine has one, else the bridge's CID fallback: Chinese either way.
        assert compared["pdfWording"] == "zh" and compared["pdfFont"] in ("embedded", "cid")
        assert "請確認" in page and "??" not in page
        if key != "pdf":
            assert "標籤" in page and "嚴重度" in page and "說明" in page
    print("Desktop/API findings, tracking, sheets, populated cells:", counts, "PDF:", compared["pdfFont"])


def _index_header(data):
    from pypdf import PdfReader
    index = PdfReader(io.BytesIO(data)).pages[0].extract_text()
    # 0.5.1 inserts switch state and run identity before the same seven column names; 0.5.4 adds the Power switch to that line.
    assert "【備查】看過就好。" in index and "TP：列入審查；Coupon：列入審查；Power 件：" in index and "；比對識別碼" in index
    return index, index[index.index("\n#\n"):].split()[:7]


def test_1203_font_missing_and_wording_settings_are_explicit(client, monkeypatch):
    from autocheck.report import pdf_report
    from pypdf import PdfReader

    monkeypatch.setattr(pdf_report, "_CJK_CANDIDATES", [])
    monkeypatch.setattr(pdf_report, "_FONT", dict(name="Helvetica", bold="Helvetica-Bold", cjk=False))
    # The annotation module references the same shared font state.
    from autocheck.report import pdf_annotate
    monkeypatch.setattr(pdf_annotate, "_FONT", pdf_report._FONT)
    side = control_kit("Paper")
    # No TrueType Chinese font (the slim Docker image): the CID fallback keeps the desktop's Chinese PDF wording.
    result = checked_job(client, "run", side, side)
    assert result["pdfWording"] == "zh" and result["pdfFont"] == "cid"
    assert pdf_report._FONT == {"name": "MSung-Light", "bold": "MSung-Light", "cjk": True}
    assert any(row["wording"]["tag"] for row in result["rows"])
    for key in ("pdf", "schematic", "schematic_a"):
        data = artifact_bytes(result, key)
        assert b"MSung-Light" in data and b"UniCNS-UCS2-H" in data, key
        text = "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(data)).pages)
        assert "no CJK TrueType font" not in text and "??" not in text, key
        if key == "pdf":
            assert "AutoCheck 改版檢查報告" in text
            continue
        index, header = _index_header(data)
        assert "AutoCheck 檢查結果" in index
        assert header == ["#", "標籤", "嚴重度", "狀態", "頁", "RefDes", "說明"], index
        assert "?" not in index, index
    # Neither font: the engine's own English fallback, and the page says Chinese shows as "?".
    monkeypatch.setattr(pdf_report, "_FONT", dict(name="Helvetica", bold="Helvetica-Bold", cjk=False))
    monkeypatch.setattr(pdf_annotate, "_FONT", pdf_report._FONT)

    def unavailable(_name):
        raise OSError("no CID data")
    monkeypatch.setitem(client.app.state.engine._dispatch.__globals__, "UnicodeCIDFont", unavailable)
    bare = checked_job(client, "run", side, side)
    assert bare["pdfWording"] == "no-cjk" and bare["pdfFont"] == "none"
    for key in ("pdf", "schematic", "schematic_a"):
        text = "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(artifact_bytes(bare, key))).pages)
        assert ("no CJK TrueType font" if key == "pdf" else "Key") in text
    monkeypatch.undo()
    monkeypatch.setattr(pdf_report, "_CJK_CANDIDATES", [])
    monkeypatch.setattr(pdf_report, "_FONT", dict(name="Helvetica", bold="Helvetica-Bold", cjk=False))
    monkeypatch.setattr(pdf_annotate, "_FONT", pdf_report._FONT)
    untagged = checked_job(client, "run", side, side, config="wording: {tag: false}\n")
    assert all(not row["tag"] for row in untagged["findingWording"])
    assert all(not row["wording"]["tag"] for row in untagged["rows"])
    raw = checked_job(client, "run", side, side, config="wording: {mode: raw}\n")
    assert raw["pdfWording"] == raw["wordingMode"] == "raw"
    assert all(row["wording"] == {"tag": "", "title": row["title"], "detail": row["detail"]} for row in raw["rows"])
    assert result["findings"] == raw["findings"] == untagged["findings"]
    assert [row["key"] for row in result["rows"]] == [row["key"] for row in raw["rows"]]


def test_1203_desktop_replaces_stale_outputs_but_keeps_other_labels(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck import cli
    from autocheck.config import load_config

    monkeypatch.setattr(cli, "ROOT", tmp_path)
    out = tmp_path / "out"
    published = tmp_path / "static" / "單板_Paper"
    for directory in (out, published):
        directory.mkdir(parents=True)
        for name in ("power_tree_Paper.html", "power_tree_Paper.drawio", "i2c_map_Paper.csv",
                     "i2c_block_Paper.html", "i2c_block_Paper.drawio", "i2c_map_Paper_012345.csv",
                     "i2c_map_Paper_104530.csv", "circuit_Paper_104530.txt"):
            (directory / name).write_bytes(b"synthetic prior output")
    warnings = []
    cli.note_source(published, {"a": "", "b": "First"}, "before", warnings)
    paths = cli.write_diagrams({}, None, {"buses": []}, "", "Paper", "after", load_config(), warnings,
                               out, published.name, source={"a": "", "b": "Second"})
    assert list(paths) == ["i2c_html"]
    for directory in (out, published):
        assert {path.name for path in directory.iterdir()} - {cli.SOURCE_FILE} == {
            "i2c_map_Paper.html", "i2c_map_Paper_104530.csv", "circuit_Paper_104530.txt",
        }
        text = (directory / "i2c_map_Paper.html").read_text(encoding="utf-8")
        assert cli.NO_I2C_MARK in text and "這塊板的 netlist 裡沒有找到 I2C bus" in text
    assert json.loads((published / cli.SOURCE_FILE).read_text(encoding="utf-8")) == {
        "a": "", "b": "Second", "generated": "after",
    }
    assert len(warnings) == 1 and "上次用的是另一個資料夾 (First)，這次是 Second" in warnings[0]


def desktop_power_diagram(monkeypatch):
    """Load the repository's unmodified renderer in a separate module, even after the API installed its adapter."""
    import importlib.util
    import sys
    path = ROOT / "public/comparison/engine"
    monkeypatch.syspath_prepend(str(path))
    spec = importlib.util.spec_from_file_location("autocheck.report.desktop_diagram", path / "autocheck/report/power_tree_diagram.py")
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    return module


def box_text(html):
    from lxml import html as parser
    # HTML input preprocessing normalizes CRLF in files written on Windows.
    groups = parser.fromstring(html.replace("\r\n", "\n")).xpath('//g[@class="box"]')
    assert groups
    return [(g.get("data-key"), g.xpath(".//text/text()"), g.xpath(".//title/text()")) for g in groups]


def sheet_text(ws):
    return {cell.coordinate: (cell.value, cell.comment.text if cell.comment else None) for row in ws for cell in row
            if cell.value is not None or cell.comment}


def test_power_tree_api_html_boxes_and_tracker_sheet_equal_direct_engine_render(client, monkeypatch):
    from openpyxl import Workbook
    direct = desktop_power_diagram(monkeypatch)
    a, af = control_kit("A1", with_diagrams=True)
    b, bf = control_kit("B1", with_diagrams=True)
    # No schematic in this case, so every RefDes has the same plain cell value on both sides.
    a, b = ([f for f in side if not f["path"].endswith(".pdf")] for side in [a, b])
    parts = [p for p in af + bf if not p[1][0].endswith(".pdf")]
    parts.append(("volt", ("paper-volt.csv", b"net,voltage\nP12V,12.345\n", "text/csv")))
    response = post(client, "run", {"a": a, "b": b, "aLabel": "A1", "bLabel": "B1",
                    "options": {"railMap": {"part": "volt", "path": "paper-volt.csv"}}}, parts)
    assert response.status_code == 200, response.text
    result = response.json()
    tree, old = result["powerTree"], result["powerTreeA"]
    boxes = direct.layout(tree, old, "A1", "B1", show_internal=False)
    all_boxes = direct.layout(tree, old, "A1", "B1", show_internal=True)
    assert any("12.35 V" in box.lines[1] for box in boxes)
    reference = direct.render_html(boxes, "紙板", a_label="A1", b_label="B1", boxes_all=all_boxes)
    assert box_text(artifact_bytes(result, "ptree_html").decode()) == box_text(reference)
    actual = load_workbook(io.BytesIO(artifact_bytes(result, "xlsx")))["Power tree 圖 (B1)"]
    desktop = Workbook().active
    direct.render_xlsx(desktop, boxes, "Power tree 方框圖 (B1)，顏色 = A1 -> B1 變更", a_label="A1", b_label="B1",
                       banner=(tree.get("bom_check") or {}).get("banner", ""))
    assert sheet_text(actual) == sheet_text(desktop)
    html_a = artifact_bytes(result, "i2c_html_a").decode()
    assert "這張 A 版圖只顯示 netlist 推導的結果。這次沒有使用 I²C 宣告對照檔。" in html_a


def test_i2c_a_points_to_b_when_a_declaration_was_used(client):
    a, af = control_kit("A1", with_diagrams=True)
    b, bf = control_kit("B1", with_diagrams=True)
    name = "i2c_map_declared_paper.csv"
    declaration = b"kind,refdes,net,label\ndevice,X9,PAPER_SDA,Paper\n"
    response = post(client, "run", {"a": a, "b": b, "aLabel": "A1", "bLabel": "B1",
                    "options": {"i2cDeclared": {"part": "paper", "path": name}}},
                    af + bf + [("paper", (name, declaration, "text/csv"))])
    assert response.status_code == 200, response.text
    result = response.json()
    assert Path(result["i2cMap"]["declared_file"]).name == name
    assert "這張 A 版圖只顯示 netlist 推導的結果。宣告檔的逐列對照請看 B 版。" in artifact_bytes(result, "i2c_html_a").decode()
    count = sum(row["verdict"] == "不符" for row in result["i2cMap"]["declared"])
    assert f"{name}，{count} 列不符" in artifact_bytes(result, "i2c_html").decode()


def test_power_tree_keeps_only_removed_and_incomplete_rail_evidence(monkeypatch):
    import runpy
    from openpyxl import Workbook
    direct = desktop_power_diagram(monkeypatch)
    from autocheck.report import power_tree_diagram as web
    runpy.run_path(str(ROOT / "public/comparison/power_tree_compat.py"))
    tree, old = runpy.run_path(str(FIXTURES / "diagram_reports.py"))["paper_trees"]()
    tree["rails"]["DIODE_OUT"].pop("vapprox")
    tree["rails"]["DIODE_OUT"].pop("vcands")
    before = direct.layout(tree, old, "紙甲", "紙乙")
    after = web.layout(tree, old, "紙甲", "紙乙")
    # Enumerate the complete, deliberate differences, then compare every HTML box, hover and Excel cell/comment.
    by_rail = {box.rail: box for box in before}
    removed = by_rail["PREVIOUS"]
    assert removed.kind == "removed"
    removed.hover += ["紙甲 電壓: 2.505 V (FB)", "電壓來源: FB 2.505 V (U8.FB)"]
    diode = by_rail["DIODE_OUT"]
    assert diode.lines[1] == "12.35 V (diode)"
    diode.lines[1] = "≈12.35 V (diode，未扣 Vf)"
    diode.hover += ["電壓來源: diode", "diode 電壓為估算值，未扣 Vf"]
    assert box_text(web.render_html(after, "紙板")) == box_text(direct.render_html(before, "紙板"))
    actual, expected = Workbook().active, Workbook().active
    web.render_xlsx(actual, after, "紙板")
    direct.render_xlsx(expected, before, "紙板")
    assert sheet_text(actual) == sheet_text(expected)
    assert by_rail["LOAD"].lines[1] == "⚠ 1.8 V (IC 腳名)"
    assert "電壓來源: IC 腳名 1.8 V ×2 (U2.A …)" in by_rail["LOAD"].hover
    assert "電壓來源: IC 腳名 1.8004 V (U4.C)" in by_rail["LOAD"].hover


@pytest.mark.parametrize("labels", [("A1", "B1"), ("A_schematic_1", "B_schematic_1")])
def test_control_numbers_sidecar_and_workbook_all_point_to_b(client, labels):
    a, b = (control_kit(labels[0], cover=True), control_kit(labels[1]))
    result = checked_job(client, "run", a, b, labels)
    a_name, b_name = labels
    pdf = f"AutoCheck_{a_name}_vs_{b_name}_schematic_{b_name}.pdf"
    assert next(item["name"] for item in result["artifacts"] if item["key"] == "schematic") == pdf
    waiting, = result["ctrlPull"]["tables"]["warn"]
    key = "CTRL_PULL_NONE|SLOT_PRSNT_N"
    a_loc = json.loads(artifact_bytes(result, "annotations_a"))["rows"][key]
    b_loc = json.loads(artifact_bytes(result, "annotations"))["rows"][key]
    assert a_loc["pdf_page"] == b_loc["pdf_page"] + 1
    assert waiting["_key"] == key and waiting["頁"] == b_loc["pdf_page"]
    assert waiting["#"] == f"#{b_loc['n']}"
    assert load_workbook(io.BytesIO(artifact_bytes(result, "xlsx")))["版本資訊"]["B5"].value == pdf
    assert result["ctrlPull"]["hasPdf"] is True


@pytest.mark.parametrize("labels", [("EVT&1", "DVT&1"), ("A%20", "B#2")])
def test_special_characters_in_all_five_linked_diagrams(client, labels):
    from html.parser import HTMLParser
    from urllib.parse import unquote, urlsplit
    from xml.etree import ElementTree

    class Links(HTMLParser):
        def __init__(self):
            super().__init__()
            self.hrefs = []

        def handle_starttag(self, tag, attrs):
            if tag == "a" and "href" in dict(attrs):
                self.hrefs.append(dict(attrs)["href"])

    result = checked_job(client, "run", control_kit("A", with_diagrams=True),
                         control_kit("B", with_diagrams=True), labels)
    expected = f"AutoCheck_{labels[0]}_vs_{labels[1]}_schematic_{labels[1]}.pdf"
    for key in ("ptree_html", "i2c_html", "i2c_block_html", "power_drawio_b", "i2c_drawio_b"):
        source = artifact_bytes(result, key).decode("utf-8")
        assert "__autocheck_local__" not in source, key
        if key.endswith("html"):
            parser = Links()
            parser.feed(source)
            urls = parser.hrefs
        else:
            urls = [node.attrib["link"] for node in ElementTree.fromstring(source).iter() if "link" in node.attrib]
        assert urls, key
        for url in urls:
            link = urlsplit(url)
            assert not link.scheme and not link.netloc and unquote(link.path) == expected, (key, url)
            assert link.fragment.startswith("page=") and link.fragment[5:].isdigit(), (key, url)


@pytest.mark.parametrize("kind", ["single", "run"])
def test_disabled_failed_and_empty_calculations_are_distinct(client, kind):
    b = control_kit("B")
    a = control_kit("A") if kind == "run" else ()
    disabled = checked_job(client, kind, a, b, config="netrules: {enabled: []}\ni2c: {enabled: false}")
    assert "ctrlPull" not in disabled
    assert disabled["engineNotes"] == {"ctrlPull": {"status": "disabled"}, "i2c": {"status": "disabled"}}
    for check, config, reason in [("ctrlPull", "netrules: {ctrl_pull: {output_roles: 1}}", "iterable"),
                                  ("i2c", "i2c: {sda_pin: '['}", "unterminated character set")]:
        failed = checked_job(client, kind, a, b, config=config)
        note = failed["engineNotes"][check]
        assert note["status"] == "failed" and reason in note["reason"]
        assert any(note["reason"] in warning for warning in failed["warnings"])
        if check == "ctrlPull":
            assert "ctrlPull" not in failed and failed["engineNotes"]["i2c"]["status"] == "ran"
    ran = checked_job(client, kind, a, b, config="netrules: {ctrl_pull: {list_tokens: []}}")
    assert ran["engineNotes"] == {"ctrlPull": {"status": "ran"}, "i2c": {"status": "ran"}}
    assert ran["ctrlPull"]["listTokensEmpty"] is True and ran["ctrlPull"]["gpioComplete"] is True
    assert ran["ctrlPull"]["tables"]["gpio"] == []
    assert ran["i2cMap"]["buses"] == [] and ran["i2cMissing"] == []


def test_address_projection_preserves_table_rows_and_shared_devices(monkeypatch):
    from types import SimpleNamespace
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison"))
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from browser_bridge import _check_details
    from autocheck.checks.i2c_map import Bus, Device, table_rows

    devices = {key: Device(key, "TEST_IO", f"TEST_{key}", True, pin_states=["A0=0"], addr_note=note)
               for key, note in [("U2", "料號不在 I2C 庫"), ("U10", "庫裡還沒有位址表"), ("U1", "位址腳浮接")]}
    buses = [Bus("Bus 1", [], [], [], ["U1", "U10"], [], []), Bus("Bus 2", [], [], [], ["U2", "U10"], [], [])]
    m = {"devices": devices, "buses": buses}
    result = SimpleNamespace(cfg={}, coverage={}, warnings=[], i2c_map=m)
    rows = _check_details(result, "B1", False)["i2cMissing"]
    fields = ["bus", "refdes", "symbol", "bom", "states", "note"]
    assert rows == [{key: row[key] for key in fields} for row in table_rows(m)
                    if row["note"] in ("庫裡還沒有位址表", "料號不在 I2C 庫")]
    assert [(row["bus"], row["refdes"]) for row in rows] == [("Bus 1", "U10"), ("Bus 2", "U2"), ("Bus 2", "U10")]

    # A bus referring to a missing device makes the desktop table builder fail.
    # Preserve other checks and the reason rather than reporting a successful empty list.
    del devices["U10"]
    partial = _check_details(result, "B1", False)
    assert partial["engineNotes"] == {"ctrlPull": {"status": "disabled"}, "i2c": {"status": "failed", "reason": "KeyError: 'U10'"}}
    assert partial["i2cMissing"] == []


def test_partial_outputs_recover_only_the_exact_b_pdf(client, monkeypatch):
    # Simulate an error after the engine has written both PDFs and the workbook.
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck.report import xlsx_tracker
    original = xlsx_tracker.write_tracker

    def finish_then_fail(*args, **kwargs):
        original(*args, **kwargs)
        raise OSError("合成輸出中斷")

    monkeypatch.setattr(xlsx_tracker, "write_tracker", finish_then_fail)
    a, b = control_kit("A", cover=True), control_kit("B")
    for b_pdf in (True, False):
        b_inputs = b if b_pdf else ([f for f in b[0] if not f["path"].endswith(".pdf")],
                                    [f for f in b[1] if not f[1][0].endswith(".pdf")])
        result = checked_job(client, "run", a, b_inputs, ("A_schematic_1", "B1"))
        assert any("合成輸出中斷" in warning for warning in result["warnings"])
        assert result["ctrlPull"]["hasPdf"] is b_pdf
        assert any(item["key"] == "schematic" for item in result["artifacts"]) is b_pdf
        cell = load_workbook(io.BytesIO(artifact_bytes(result, "xlsx")))["版本資訊"]["B5"]
        if b_pdf:
            assert cell.value == "AutoCheck_A_schematic_1_vs_B1_schematic_B1.pdf"
            waiting, = result["ctrlPull"]["tables"]["warn"]
            entry = json.loads(artifact_bytes(result, "annotations"))["rows"][waiting["_key"]]
            assert waiting["頁"] == entry["pdf_page"] and waiting["#"] == f"#{entry['n']}"
        else:
            assert not cell.value
            assert not result["ctrlPull"]["tables"]["warn"][0]["#"]
            assert all(item["key"] != "annotations" for item in result["artifacts"])


def test_output_path_chosen_by_writer_and_failed_b_with_a_still_available(client, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck import cli
    original = cli._writable
    expected = "AutoCheck_A1_vs_B1_schematic_B1.pdf"
    chosen = "retained_B1_schematic.pdf"
    monkeypatch.setattr(cli, "_writable", lambda p: p.with_name(chosen) if p.name == expected else original(p))
    a, b = control_kit("A", cover=True), control_kit("B")
    run = checked_job(client, "run", a, b)
    assert next(item["name"] for item in run["artifacts"] if item["key"] == "schematic") == chosen
    assert load_workbook(io.BytesIO(artifact_bytes(run, "xlsx")))["版本資訊"]["B5"].value == chosen
    waiting, = run["ctrlPull"]["tables"]["warn"]
    assert json.loads(artifact_bytes(run, "annotations"))["rows"][waiting["_key"]]["pdf_page"] == waiting["頁"]

    monkeypatch.setattr(cli, "_writable", original)
    invalid = [(part, (name, scaled_schematic(data, 1e308) if name.endswith(".pdf") else data, mime))
               for part, (name, data, mime) in b[1]]
    run = checked_job(client, "run", a, (b[0], invalid))
    keys = {item["key"] for item in run["artifacts"]}
    assert "schematic_a" in keys and "annotations_a" in keys
    assert "schematic" not in keys and "annotations" not in keys
    assert run["ctrlPull"]["hasPdf"] is True and run["ctrlPull"]["tables"]["warn"][0]["#"] == ""
    assert not load_workbook(io.BytesIO(artifact_bytes(run, "xlsx")))["版本資訊"]["B5"].value


@pytest.mark.parametrize(("kind", "notes", "pages"), [
    ("conflict", ["同一組狀態讀到不同位址"], [3, 7, 12, 15, 20]),
    ("eight", ["可能是 8-bit", "抓不到位址腳名"], [1]),
    ("empty", ["沒找到「狀態 + 位址」成對的列"], []),
])
def test_datasheet_matches_desktop_draft(client, tmp_path, monkeypatch, kind, notes, pages):
    import re
    monkeypatch.syspath_prepend(str(FIXTURES))
    from library_datasheets import datasheet_pdf

    path = tmp_path / "ZZ9000GF.pdf"
    path.write_bytes(datasheet_pdf(kind))
    upload = [("pdf", (path.name, path.read_bytes(), "application/pdf"))]
    payload = {"file": {"path": "sheets/" + path.name, "part": "pdf"}, "name": path.stem, "mpn": ""}
    response = post(client, "datasheet", payload, upload)
    assert response.status_code == 200, response.text
    draft = response.json()
    from autocheck.i2c_lib import draft_from_pdf, page_text
    desktop = draft_from_pdf(path, name=path.stem, mpn="")
    assert draft["entry"] == dict(desktop["entry"], src="sheets/" + desktop["entry"]["src"])
    assert draft["notes"] == desktop["notes"]
    assert len(draft["notes"]) == len(notes) and all(any(part in note for note in draft["notes"]) for part in notes)
    assert draft["pages"] == pages and draft["pageTexts"] == [{"page": p, "text": page_text(path, p)} for p in pages[:4]]
    assert re.search(draft["entry"]["mpn"], "ZZ9000GQV")
    assert not re.search(draft["entry"]["mpn"], "AZZ9000GF") and not re.search(draft["entry"]["mpn"], "ZZ90001")
    if kind == "eight":
        assert draft["entry"]["table"] == {"0": "0x48", "1": "0x49"}
        assert post(client, "datasheet", dict(payload, mpn="ZZ9000GF$"), upload).json()["entry"]["mpn"] == "ZZ9000GF$"


def test_library_preview_never_writes_and_signature_has_receipt(client, tmp_path, monkeypatch):
    import yaml
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison"))
    from browser_bridge import _library
    rule = {"name": "ZZ9000", "mpn": "ZZ9000", "src": "ZZ9000.pdf", "fixed": "0x4C"}
    source = yaml.safe_dump({"devices": [dict(rule, fixed="0x4A")]})
    path = tmp_path / "i2c_devices_user.yaml"
    path.write_text(source, encoding="utf-8")
    payload = {"yaml": source, "signedBy": "研發組", "validateOnly": True}
    for candidate, expected in [("name: [", "YAML 格式錯誤"), ("name: ZZ9000", "缺 mpn"), (yaml.safe_dump(rule), "")]:
        request = dict(payload, entryYaml=candidate)
        preview = post(client, "library", request).json()
        assert _library(request, tmp_path) == preview
        assert set(preview) == {"errors", "warnings"}
        if expected:
            assert any(expected in issue for issue in preview["errors"])
        else:
            assert preview["errors"] == []
            assert any("同名 'ZZ9000'" in issue for issue in preview["warnings"])
        assert path.read_text(encoding="utf-8") == source
    invalid_library = yaml.safe_dump({"devices": [rule, {"name": "ZZ9999"}]})
    rejected = _library({"yaml": invalid_library}, tmp_path)
    assert rejected["errors"] and rejected["yaml"] == invalid_library
    assert path.read_text(encoding="utf-8") == source
    request = {"yaml": source, "entryYaml": yaml.safe_dump(rule)}
    assert post(client, "library", dict(request, signedBy=" ")).json()["errors"]
    signed = post(client, "library", dict(request, signedBy=" 研發組 ")).json()
    saved, = yaml.safe_load(signed["yaml"])["devices"]
    receipt = signed["signed"]
    assert signed["errors"] == [] and saved["fixed"] == "0x4C"
    assert receipt == {key: saved[key] for key in ("name", "signed_by", "signed_date")}
    assert receipt["name"] == "ZZ9000" and receipt["signed_by"] == "研發組"
    assert datetime.date.fromisoformat(receipt["signed_date"])


def test_library_signatures_keep_other_records_and_identify_same_named_pdf_sources(client, monkeypatch):
    import yaml
    monkeypatch.syspath_prepend(str(FIXTURES))
    from library_datasheets import datasheet_pdf
    base = {"name": "SYN1000", "mpn": "SYN1000", "fixed": "0x4C", "src": "SYN1000.pdf p.1"}
    saved_yaml = yaml.safe_dump({"devices": [base]})
    signatures = {}
    sources = {}
    sheets = [("group-a/SYN1001.pdf", "SYN1001-A"), ("group-b/SYN1001.pdf", "SYN1001-B")]
    for path, name in sheets:
        payload = {"file": {"path": path, "part": "d"}, "name": name, "mpn": "SYN1001"}
        draft = post(client, "datasheet", payload, [("d", ("SYN1001.pdf", datasheet_pdf("eight"), "application/pdf"))]).json()
        reviewed = yaml.safe_load(draft["entry_yaml"])
        assert reviewed["addr_pins"] == ["PIN0"]
        reviewed["addr_pins"] = ["A0"]
        result = post(client, "library", {"yaml": saved_yaml, "entryYaml": yaml.safe_dump(reviewed), "signedBy": "test-review"}).json()
        assert result["errors"] == []
        signatures[name] = result.get("replacedRuleVersion")
        sources[name] = path + " p.1"
        saved_yaml = result["yaml"]
    entries = yaml.safe_load(saved_yaml)["devices"]
    assert entries[0] == base
    assert {item["name"]: item["src"] for item in entries[1:]} == sources
    replacement = dict(entries[-1], mpn="^SYN1001-B$")
    signed = post(client, "library", {"yaml": saved_yaml, "entryYaml": yaml.safe_dump(replacement), "signedBy": "test-review"}).json()
    assert signed["errors"] == []
    assert signed["replacedRuleVersion"] != signatures[replacement["name"]]
    reopened = post(client, "library", {"yaml": signed["yaml"]}).json()
    a, b, third = yaml.safe_load(reopened["yaml"])["devices"]
    assert (a, b) == tuple(entries[:2])
    assert third["mpn"] == replacement["mpn"] and third["src"] == sources[replacement["name"]]
    assert [row["name"] for row in reopened["entries"] if row["name"] == replacement["name"]] == [replacement["name"]]


def test_library_five_address_formats_and_lookup_priority(client, monkeypatch, tmp_path):
    import yaml
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck.checks import i2c_map
    def rule(name, **fields):
        return dict(name=name, mpn=name, src=name + ".pdf", **fields)
    builtin = tmp_path / "catalog.yaml"
    builtin.write_text(yaml.safe_dump({"devices": [rule("ZZ9002", base=72, addr_pins=[["A2", "ALIAS"], "A1", "A0"]),
                                                  rule("ZZ9003", table={"0": "0x0A"}, addr_pins=["A0"]),
                                                  rule("ZZ9004", kind="buffer"), rule("ZZ9005")]}), encoding="utf-8")
    paths = i2c_map.lib_paths
    monkeypatch.setattr(i2c_map, "lib_paths", lambda cfg: (builtin, paths(cfg)[1]))
    source = [rule("ZZ9006", fixed=10), rule("ZZ9001", fixed=76, signed_by="研發組", signed_date="2026-01-01")]
    result = post(client, "library", {"yaml": yaml.safe_dump({"devices": source})}).json()
    assert result["errors"] == []
    assert [(e["name"], e["addressText"]) for e in result["entries"]] == [
        ("ZZ9001", "固定 0x4C"), ("ZZ9002", "0x48 + A2A1A0"), ("ZZ9003", "對照表 1 列"),
        ("ZZ9004", "無位址 (repeater)"), ("ZZ9005", "缺位址表"), ("ZZ9006", "固定 0x0A")]
    assert [e["verified"] for e in result["entries"]] == [True, True, True, True, True, False]


@pytest.mark.parametrize("kind", ["run", "single"])
def test_library_skips_only_bad_rows_during_analysis(client, kind):
    import yaml
    def kit(label):
        refs, uploads = control_kit(label, with_diagrams=True)
        files = [(part, (name, data.replace(b"MCU8", b"ZZ9000"), mime)) for part, (name, data, mime) in uploads
                 if name.endswith((".dat", ".csv"))]
        return [r for r in refs if r["path"].endswith((".dat", ".csv"))], files
    a, a_files = kit("PaperA")
    b, b_files = kit("PaperB")
    good = dict(name="ZZ9000", mpn="ZZ9000", src="ZZ9000.pdf", fixed="0x4C", signed_by="研發組", signed_date="2026-01-01")
    bad = [dict(good, name="ZZ9999", fixed="0xFF"), dict(good, name="ZZ9998", fmax_khz="bad"),
           dict(good, name="ZZ9997", note=float("nan"))]
    source = yaml.safe_dump({"devices": [good, *bad]})
    strict = post(client, "library", {"yaml": source}).json()
    assert len(strict["errors"]) == len(bad) and strict["yaml"] == source
    def run_library(text):
        return post(client, kind, {"a": a if kind == "run" else [], "b": b, "options": {"library": text}},
                    (a_files if kind == "run" else []) + b_files)
    response = run_library(source)
    assert response.status_code == 200, response.text
    result = response.json()
    device = result["i2cMap"]["devices"]["U1"]
    assert device["lib"] == "ZZ9000" and device["addr"] == 0x4C and device["verified"]
    assert any(row["origin"] == "內建" for row in result["library"])
    for index, rule in enumerate(bad, 2):
        assert not any(row["name"] == rule["name"] for row in result["library"])
        assert any(f"第 {index} 筆（{rule['name']}）已略過" in warning for warning in result["warnings"])
    for invalid, reason in [("devices: [", "YAML 格式"), ("devices: " + "[" * 66 + "]" * 66, "過深"),
                            ("devices: &loop [*loop]", "循環"), ("devices: !!python/name:example ''", "YAML 格式"),
                            ("devices: plain", "devices 清單"), ("x" * (2 * 1024**2 + 1), "2 MiB")]:
        strict = post(client, "library", {"yaml": invalid})
        if len(invalid.encode()) > 2 * 1024**2:
            assert strict.status_code == 400
        else:
            assert strict.status_code == 200 and strict.json()["errors"] and strict.json()["yaml"] == invalid
        response = run_library(invalid)
        assert response.status_code == 200
        result = response.json()
        assert result["library"] and all(row["origin"] == "內建" for row in result["library"])
        assert result["i2cMap"]["buses"] and result["ctrlPull"]["coverage"]["hit_nodes"] > 0
        assert artifact_bytes(result, "xlsx" if kind == "run" else "ctrl_pull").startswith(b"PK")
        assert any("略過" in warning and "內建" in warning and reason in warning for warning in result["warnings"])


def _replace_upload(side, name, replace):
    refs, files = side
    return refs, [(part, (path, replace(data) if Path(path).name == name else data, mime))
                  for part, (path, data, mime) in files]


@pytest.mark.parametrize("name", ["pstxnet.dat", "pstxprt.dat", "pstchip.dat"])
@pytest.mark.parametrize("content", [b"", b"file header without any records\n"])
def test_required_netlists_reject_an_empty_file_or_an_empty_parse_on_either_side(client, name, content, monkeypatch):
    from unittest.mock import Mock
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck import pipeline
    diff = Mock(wraps=pipeline.diff_designs)
    resolve = Mock(wraps=pipeline.resolve_bom_tokens)
    monkeypatch.setattr(pipeline, "diff_designs", diff)
    monkeypatch.setattr(pipeline, "resolve_bom_tokens", resolve)
    for side in ("A", "B"):
        a, b = revision("Old", "A"), revision("New", "B")
        if side == "A":
            a = _replace_upload(a, name, lambda _: content)
        else:
            b = _replace_upload(b, name, lambda _: content)
        response = post(client, "run", {"a": a[0], "b": b[0], "aLabel": "EVT", "bLabel": "DVT"}, a[1] + b[1])
        assert response.status_code == 400
        message = response.json()["error"]
        assert f"{side} 版" in message and name in message
        assert ("零" in message if content else "空" in message)
        if side == "B":
            response = post(client, "single", {"b": b[0]}, b[1])
            assert response.status_code == 400 and name in response.json()["error"]
    assert (diff.call_count, resolve.call_count) == (0, 0)


@pytest.mark.parametrize(("a_label", "b_label"), [
    ("EVT", "evt"), ("EVT<1", "DVT"), ("EVT", "DVT|2"), ("EVT", 'DVT"2'), ("EVT>1", "DVT"),
    ("EVT ", "DVT"), ("EVT", "DVT."), ("EVT\t", "DVT"),
])
def test_report_labels_validate_before_normalizing(client, a_label, b_label):
    a, b = revision("Old", "A"), revision("New", "B")
    response = post(client, "run", {"a": a[0], "b": b[0], "aLabel": a_label, "bLabel": b_label}, a[1] + b[1])
    assert response.status_code == 400 and "版" in response.json()["error"]


def scaled_schematic(data, unit):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import FloatObject, NameObject

    writer = PdfWriter()
    writer.append(PdfReader(io.BytesIO(data)))
    writer.pages[0][NameObject("/UserUnit")] = FloatObject(unit)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.mark.parametrize("side", ["A", "B", "single"])
def test_fake_pdf_blocks_and_extreme_pdf_returns_other_reports(client, side, monkeypatch):
    from unittest.mock import Mock
    from pypdf import PdfWriter

    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck import pipeline
    diff = Mock(wraps=pipeline.diff_designs)
    resolve = Mock(wraps=pipeline.resolve_bom_tokens)
    monkeypatch.setattr(pipeline, "diff_designs", diff)
    monkeypatch.setattr(pipeline, "resolve_bom_tokens", resolve)

    def send(replace):
        a, b = control_kit("Paper"), control_kit("Cloth")
        if side == "A":
            a = _replace_upload(a, "schematic.pdf", replace)
        else:
            b = _replace_upload(b, "schematic.pdf", replace)
        kind = "single" if side == "single" else "run"
        return post(client, kind, {"a": a[0], "b": b[0], "aLabel": "EVT", "bLabel": "DVT"}, a[1] + b[1])

    named = ("A" if side == "A" else "B") + " 版電路圖 PDF（schematic.pdf）"
    invalid = send(lambda _: b"this file contains ordinary text")
    assert invalid.status_code == 400 and named in invalid.json()["error"] and "重新匯出 PDF" in invalid.json()["error"]
    empty = io.BytesIO()
    PdfWriter().write(empty)
    for invalid_pdf in (lambda _: b"%PDF-1.7\nonly text\n%%EOF", lambda data: data[:128], lambda _: empty.getvalue()):
        rejected = send(invalid_pdf)
        assert rejected.status_code == 400 and named in rejected.json()["error"]
    assert (diff.call_count, resolve.call_count) == (0, 0)
    normal = send(lambda data: scaled_schematic(data, 2))
    assert normal.status_code == 200 and not normal.json().get("partial")
    failed_key = "schematic_a" if side == "A" else "schematic"
    assert artifact_bytes(normal.json(), failed_key).startswith(b"%PDF-")
    extreme = send(lambda data: scaled_schematic(data, 1e308))
    assert extreme.status_code == 200
    result = extreme.json()
    assert result["partial"] is True
    errors = [msg for msg in result["warnings"] if "無法標註" in msg]
    assert len(errors) == 1 and errors[0].startswith(named + "無法標註：")
    assert "UserUnit" in errors[0] and errors[0].endswith("。其他報表照常產生；請重新匯出 PDF 再比對")
    assert "Error" not in errors[0] and "length" not in errors[0]
    keys = {item["key"] for item in result["artifacts"]}
    assert failed_key not in keys and ("annotations_a" if side == "A" else "annotations") not in keys
    assert {"ctrl_pull", "circuit_b"} <= keys if side == "single" else {"xlsx", "pdf", "json", "circuit_a", "circuit_b"} <= keys
    if side != "single":
        assert ("schematic" if side == "A" else "schematic_a") in keys


def test_native_reports_keep_selected_relative_paths_and_a_stable_settings_fingerprint(client, monkeypatch):
    from autocheck_api import engine
    work_roots = []
    materialize = engine.materialize
    def record_root(kind, payload, parts, root):
        work_roots.append(root)
        return materialize(kind, payload, parts, root)
    monkeypatch.setattr(engine, "materialize", record_root)
    a, b = control_kit("KitA/rev", with_diagrams=True), control_kit("KitB/rev", with_diagrams=True)
    declared = {"path": "tables/input/i2c_map_declared.csv", "part": "declaration"}
    files = a[1] + b[1] + [("declaration", ("declaration.csv", b"kind,refdes,net\n", "text/csv"))]
    def execute(**options):
        response = post(client, "run", {"a": a[0], "b": b[0], "options": {"i2cDeclared": declared, **options}}, files)
        assert response.status_code == 200, response.text
        result = response.json()
        book = load_workbook(io.BytesIO(artifact_bytes(result, "xlsx")))
        assert result["meta"]["config_hash"] in book["版本資訊"]["B3"].value
        return result, book

    result, book = execute()
    repeated, next_book = execute()
    assert book["版本資訊"]["B3"].value == next_book["版本資訊"]["B3"].value
    assert result["meta"]["config_hash"] == repeated["meta"]["config_hash"]
    for options in ({"config": "i2c: {enabled: false}"}, {"library": "devices: [{name: TEST123, mpn: TEST123, fixed: 72, src: TEST123.pdf}]"}):
        changed, _ = execute(**options)
        assert changed["meta"]["config_hash"] != result["meta"]["config_hash"]
    for side, refs in (("a", a[0]), ("b", b[0])):
        selected = {entry["path"] for entry in refs}
        assert all(source["path"] in selected for source in result["meta"][side]["sources"])
    assert result["i2cMap"]["declared_file"] == declared["path"]
    assert any(f["rule"] == "I2C_LIB_MISSING" and "datasheet" in f["detail"] for f in result["findings"])
    import re
    assert len(set(work_roots)) >= 4
    paths = [variant for root in work_roots for variant in (str(root), root.as_posix(), str(root).replace("\\", "\\\\"))]
    pattern = re.compile(r"autocheck-[a-z0-9_]+[/\\]|/work/request-\d+[/\\]|(?<![a-zA-Z])[a-zA-Z]:[/\\]|" + "|".join(map(re.escape, paths)))
    assert not pattern.search(json.dumps({k: v for k, v in result.items() if k != "artifacts"}, ensure_ascii=False))
    kinds = set()
    for artifact in result["artifacts"]:
        suffix = Path(artifact["name"]).suffix.lower()
        kinds.add(suffix)
        if suffix == ".xlsx":
            artifact_book = load_workbook(io.BytesIO(base64.b64decode(artifact["bytes"])))
            for sheet in artifact_book:
                assert all(not pattern.search(str(cell.value)) for row in sheet for cell in row), sheet.title
        elif suffix in (".csv", ".json", ".txt", ".html", ".drawio"):
            assert not pattern.search(base64.b64decode(artifact["bytes"]).decode("utf-8-sig")), artifact["name"]
    assert {".csv", ".json", ".txt", ".html", ".drawio", ".xlsx"} <= kinds


def test_original_and_reply_workbooks_retain_every_writer_formula_and_literal_net(client, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck.report import xlsx_tracker
    writer = xlsx_tracker.write_tracker
    expected = {}
    def capture(result, rows, path, **kwargs):
        writer(result, rows, path, **kwargs)
        book = load_workbook(path)
        if not expected:
            expected.update({(sheet.title, cell.coordinate): cell.value for sheet in book for row in sheet for cell in row
                             if cell.data_type == "f"})
    monkeypatch.setattr(xlsx_tracker, "write_tracker", capture)
    a = revision("Old", "A")
    def renamed(net):
        return _replace_upload(revision("New", "B"), "pstxnet.dat", lambda data: data.replace(b"'P12V'", net))
    # Capture writer-authored formulas before a net starting with "=" also appears in findings prose.
    checked_job(client, "run", a, renamed(b"'!1+1'"))
    b = renamed(b"'=1+1'")
    result = checked_job(client, "run", a, b)
    assert all(("統計", "F" + str(row)) in expected for row in range(3, 12))
    original = artifact_bytes(result, "xlsx")
    reply = post(client, "tracker", {"template": {"part": "book"}, "rows": result["rows"],
                                     "replies": {result["rows"][0]["key"]: {"note": "合成回覆"}}},
                 [("book", ("tracker.xlsx", original))])
    assert reply.status_code == 200, reply.text
    for data in (original, base64.b64decode(reply.json()["bytes"])):
        book = load_workbook(io.BytesIO(data))
        actual = {(sheet.title, cell.coordinate): cell.value for sheet in book for row in sheet for cell in row if cell.data_type == "f"}
        assert actual == expected
        literal = [cell for sheet in book for row in sheet for cell in row if str(cell.value).startswith("=1+1")]
        assert any(cell.value == "=1+1" for cell in literal)
        assert literal and all(cell.data_type == "s" for cell in literal)


def test_recheck_boards_history_and_engine_options(client, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(FIXTURES))
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from parity_board import write_board

    boards, uploads = {}, []
    for side in "ab":
        folder = tmp_path / side
        write_board(folder, side.upper())
        boards[side] = []
        for path in sorted(folder.iterdir()):
            part = side + path.name
            boards[side].append({"path": side + "/" + path.name, "part": part})
            uploads.append((part, (path.name, path.read_bytes(), "application/octet-stream")))
    def execute(kind, extra=None, additions=()):
        response = post(client, kind, {**boards, "aLabel": "EVT", "bLabel": "DVT", **(extra or {})}, uploads + list(additions))
        assert response.status_code == 200, response.text[:500]
        return response.json()

    first = execute("run")
    assert (len(first["findings"]), len(first["rows"])) == (124, 124)
    assert sorted(r["key"] for r in first["rows"] if r["rule"] == "I2C_RISE_BUDGET") == [
        "I2C_RISE_BUDGET|I2C_QA_SCL", "I2C_RISE_BUDGET|I2C_QA_SDA"]
    key = first["rows"][0]["key"]
    reply = dict(disp="修改", owner="設計組", target_rev="R3", note="=1+1", filled="2026-11-29")
    rerun = execute("run", {"replies": {key: reply, "missing|entry": {"note": "待核對"}}})
    assert len(rerun["rows"]) == 124
    book = load_workbook(io.BytesIO(artifact_bytes(rerun, "xlsx")))
    rows = list(book["追蹤表"])
    columns = {c.value: i for i, c in enumerate(rows[0])}
    row, = [row for row in rows[1:] if row[columns["追蹤 Key"]].value == key]
    assert [row[columns[name]].value for name in ["處置", "負責人", "預計版次", "備註", "填寫日期"]] == list(reply.values())
    assert row[columns["備註"]].data_type == "s"
    assert all(book["統計"][f"F{n}"].data_type == "f" for n in range(3, 12))
    assert book["沒有對到列的舊回覆"]["A2"].value == "missing|entry"
    single = execute("single")
    assert (len(single["findings"]), len(single["rows"])) == (57, 57)
    assert len({row["key"] for row in single["rows"]}) == 57
    power = b"loads:\n- name: QA GPIO module\n  mpn: QA_GPIO_DRIVER\n  pins: [{pin: VDD, v: 2.7}]\n"
    extra = {"options": {"library": "devices: [{name: ZZ9000GF, mpn: ZZ9000GF, fixed: 72}]",
                         "powerLibrary": {"path": "power.yaml", "part": "power"}}}
    changed = execute("run", extra, [("power", ("power.yaml", power, "text/plain"))])
    rail = changed["powerTree"]["rails"]["P3V3"]
    assert [v["v"] for v in rail["vcands"]] == [3.3, 2.7] and rail["vconflict"]
    device = changed["i2cMap"]["devices"]["U5"]
    assert device["addr"] == 0x48 and "未驗證" in device["addr_note"]


def test_windows_declared_order_in_both_staging_orders(client, tmp_path, monkeypatch):
    from pathlib import PureWindowsPath

    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from autocheck.loader import classify_report, files_in

    paths = ["Z-group/i2c_map_declared_02.csv", "a-group/i2c_map_declared_01.csv"]
    for name in paths:
        source = tmp_path / name
        source.parent.mkdir()
        source.write_text("kind,refdes,net\n", encoding="utf-8")
    desktop_files = files_in(tmp_path)
    # On Windows this is the desktop application's unmodified classify_report(files_in(folder)).
    if not isinstance(tmp_path, PureWindowsPath):
        desktop_files = sorted(desktop_files, key=lambda path: PureWindowsPath(path.relative_to(tmp_path)))
    desktop, _ = classify_report(desktop_files)
    assert desktop["i2c_declared"].relative_to(tmp_path).as_posix() == paths[1]
    for order in (paths, paths[::-1]):
        refs = [{"path": name, "part": str(i)} for i, name in enumerate(order)]
        uploads = [(str(i), (Path(name).name, b"kind,refdes,net\n", "text/csv")) for i, name in enumerate(order)]
        result = post(client, "classify", {"files": refs}, uploads)
        assert result.status_code == 200 and result.json()["selected"]["i2c_declared"] == paths[1]


def test_agile_legacy_answers_verify_subjects_and_surface_unmatched_rows(client, tmp_path, monkeypatch):
    import csv
    from openpyxl import Workbook
    monkeypatch.syspath_prepend(str(FIXTURES))
    monkeypatch.syspath_prepend(str(ROOT / "public/comparison/engine"))
    from parity_board import write_board

    payload = {"aLabel": "A", "bLabel": "B"}
    uploads = []
    for side in "ab":
        board = tmp_path / side
        write_board(board, side.upper())
        book = Workbook()
        sheet = book.active
        sheet.append(["Level", "Find Num", "Main / Sub", "Item Number", "Item Description", "Qty", "Ref Des"])
        with (board / "assembly_bom.csv").open(encoding="ascii") as stream:
            for n, part in enumerate(csv.DictReader(stream), 1):
                sheet.append([1, str(n), "M", part["Part Number"], part["Description"], 1, part["Reference"]])
        if side == "b":
            sheet.append([1, "700", "M", "TEST-NO-SOCKET", "fixture", 1, "FOR J999"])
            sheet.append([1, "999", "S", "TEST-ORPHAN", "fixture", 1, ""])
        book.save(board / "assembly.xlsx")
        payload[side] = []
        for path in [*board.glob("*.dat"), board / "assembly.xlsx"]:
            part = side + path.name
            payload[side].append({"path": side + "/" + path.name, "part": part})
            uploads.append((part, (path.name, path.read_bytes(), "application/octet-stream")))
    def run(extra):
        response = post(client, "run", {**payload, **extra}, uploads)
        assert response.status_code == 200, response.text[:500]
        return response.json()

    first = run({})
    rules = {"BOM_ALT_ORPHAN", "BOM_REF_UNRESOLVED"}
    actual = {row["rule"]: row for row in first["rows"] if row["rule"] in rules}
    assert set(actual) == rules
    subjects, replies = {}, {}
    for rule, row in actual.items():
        finding, = [f for f in first["findings"] if f["id"] == row["gid"] and f["rule"] == rule]
        old = rule + "|"
        replies[old] = {"note": rule + " reviewed"}
        subjects[old] = {"findingKey": finding["key"], "detail": finding["detail"], "refdes": row["refdes"], "pins": row["pins"]}
    resolved = run({"replies": replies, "previousSubjects": subjects})
    assert resolved["replyAliases"] == {rule + "|": row["key"] for rule, row in actual.items()}
    book = load_workbook(io.BytesIO(artifact_bytes(resolved, "xlsx")))
    sheet = book["追蹤表"]
    headers = [c.value for c in sheet[1]]
    notes = {r[headers.index("追蹤 Key")]: r[headers.index("備註")] for r in list(sheet.values)[1:]}
    assert all(notes[row["key"]] == rule + " reviewed" for rule, row in actual.items())
    # Two historical keys claim one target, while the other rule describes a different part.
    duplicate = "BOM_ALT_ORPHAN|#2"
    replies[duplicate] = {"note": "second candidate"}
    subjects[duplicate] = subjects["BOM_ALT_ORPHAN|"]
    subjects["BOM_REF_UNRESOLVED|"]["findingKey"] += "-different"
    uncertain = run({"replies": replies, "previousSubjects": subjects})
    assert uncertain["replyAliases"] == {}
    book = load_workbook(io.BytesIO(artifact_bytes(uncertain, "xlsx")))
    assert {r[0] for r in list(book["沒有對到列的舊回覆"].values)[1:]} == set(replies)
    assert not any(r[headers.index("備註")] for r in list(book["追蹤表"].values)[1:])

def test_dsn_only_api_and_empty_side(client, monkeypatch, run_result):
    monkeypatch.syspath_prepend(str(FIXTURES))
    from dsn_revisions import revision_dsn

    def side(key, new):
        return ([{"path": "design/drawing.dsn", "part": key}],
                [(key, ("drawing.dsn", revision_dsn(new), "application/octet-stream"))])

    result = checked_job(client, "run", side("old", False), side("new", True))
    assert result["scope"]["parts"] == {"a": 4, "b": 4}
    assert result["engineNotes"]["i2c"] == {"status": "skipped", "reason": "沒有 Netlist"}
    assert result["ruleNames"]["DSN_PROP_CHANGED"] == "零件屬性變更（DSN）"
    assert "scope" not in run_result and "DSN_PROP_CHANGED" not in run_result["ruleNames"]
    assert all(check["status"] != "skipped" for check in run_result["engineNotes"].values())
    missing = post(client, "run", {"a": [], "b": []})
    assert missing.status_code == 400
    assert missing.json()["error"] == "A 版缺少必要 netlist：pstxnet, pstxprt, pstchip。沒有 Netlist 時，放這一版的 DSN 設計原檔也可以比零件與屬性。"
