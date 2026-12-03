"""server/autocheck_api against the repository's synthetic comparison fixture (tests/comparison/fixtures)."""
from __future__ import annotations

import base64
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


def test_health_reports_engine_limits_and_auth(client):
    response = client.get("/api/autocheck/health")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] and body["service"] == "autocheck-api" and body["auth"] == "token"
    assert body["engine"]["revision"] == "2026-12-02" and body["engine"]["files"] == 53
    assert body["limits"] == {"count": 1000, "file": 64 * 1024 * 1024, "total": 128 * 1024 * 1024}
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


def control_kit(label: str):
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
        data = {**{name: text.encode("utf-8") for name, text in texts.items()}, "schematic.pdf": pdf.read_bytes()}
    refs, files = [], []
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


def test_tracker_fills_replies_into_the_workbook(client, run_result):
    template = next(artifact for artifact in run_result["artifacts"] if artifact["key"] == "xlsx")
    key = run_result["rows"][0]["key"]
    response = post(client, "tracker", {"template": {"part": "t"}, "rows": run_result["rows"], "aLabel": "EVT", "bLabel": "DVT",
                                        "replies": {key: {"owner": "王小明", "note": "=1+1", "disp": "已確認"}}},
                    [("t", ("template.xlsx", base64.b64decode(template["bytes"]), "application/octet-stream"))])
    assert response.status_code == 200, response.text
    artifact = response.json()
    assert artifact["key"] == "xlsx" and artifact["name"] == "AutoCheck_tracker_EVT_vs_DVT.xlsx" and "path" not in artifact
    sheet = load_workbook(io.BytesIO(base64.b64decode(artifact["bytes"])))["追蹤表"]
    head = [cell.value for cell in sheet[1]]
    owner, note = head.index("負責人"), head.index("備註")
    rows = list(sheet.iter_rows(min_row=2))
    assert any(row[owner].value == "王小明" for row in rows)
    assert any(row[note].value == "=1+1" and row[note].data_type == "s" for row in rows), "formula-looking replies stay text"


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
