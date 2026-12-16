"""Version line of the running AutoCheck (owner 2026-12-11).    2026-12

The version comes from autocheck.__version__ only. The build time comes from VERSION.txt next to app.py, which
tools/build_portable.py writes into every portable bundle (line 1 "AutoCheck v<ver> portable", line 3 "build <date time>").
The dev tree has no VERSION.txt: the line then says 開發版."""
from __future__ import annotations

import re
from pathlib import Path

from . import __version__

ROOT = Path(__file__).resolve().parent.parent
_VER = re.compile(r"^AutoCheck v(\d+\.\d+\.\d+)\b")
_BUILD = re.compile(r"^build (\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$")


def read_version_txt(root: Path | str = ROOT) -> tuple[str | None, str | None]:
    """(version, build 'YYYY-MM-DD HH:MM') from <root>/VERSION.txt; (None, None) when there is no readable file."""
    try:
        lines = (Path(root) / "VERSION.txt").read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeDecodeError):
        return None, None
    ver = build = None
    for ln in lines[:6]:
        if ver is None and (m := _VER.match(ln.strip())):
            ver = m.group(1)
        if build is None and (m := _BUILD.match(ln.strip())):
            build = m.group(1)
    return ver, build


def build_label(root: Path | str = ROOT) -> str:
    """'AutoCheck vX.Y.Z（build 2026-12-11 10:20）', 'AutoCheck vX.Y.Z（開發版）' without VERSION.txt."""
    ver, build = read_version_txt(root)
    if ver is None and build is None:
        return f"AutoCheck v{__version__}（開發版）"
    if ver != __version__:        # half-applied update: never print a build time that belongs to another version
        return f"AutoCheck v{__version__}（VERSION.txt 寫的是 v{ver or '?'}，版本檔與程式不一致）"
    return f"AutoCheck v{__version__}（build {build or '時間不明'}）"
