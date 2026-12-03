"""Generate the three invented datasheets and exercise the local adapter for browser tests."""
import base64
import io
import json
import sys
from pathlib import Path

from reportlab.pdfgen import canvas


def datasheet_pdf(kind):
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, invariant=True)
    hits = [3, 7, 12, 15, 20] if kind == "conflict" else [1]
    for page in range(1, hits[-1] + 1):
        pdf.drawString(50, 780, f"Invented specification - page {page}")
        if page in hits:
            pdf.drawString(50, 750, "I2C slave address")
            lines = {
                "conflict": ["A0 Address", "GND 0x48", "VDD 0x49"] + (["GND 0x4A"] if page == 7 else []),
                "eight": ["GND 0x90", "VDD 0x92"],
                "empty": ["See illustration."],
            }[kind]
            for n, line in enumerate(lines):
                pdf.drawString(50, 720 - n * 20, line)
        pdf.showPage()
    pdf.save()
    return buffer.getvalue()


if __name__ == "__main__":
    request = json.load(sys.stdin)
    if request == "fixtures":
        print(json.dumps({name: base64.b64encode(datasheet_pdf(kind)).decode("ascii") for name, kind in
                          [("ZZ9000GF.pdf", "conflict"), ("tmp9999.PDF", "eight"), ("ZZ9100.pdf", "empty")]}))
    else:
        root = Path(__file__).resolve().parents[3]
        sys.path.insert(0, str(root / "server"))
        from autocheck_api.engine import Engine
        result = Engine(root / "public/comparison").run(request["type"], request["payload"],
                                                        {key: base64.b64decode(value) for key, value in request["parts"].items()})
        print(json.dumps(result))
