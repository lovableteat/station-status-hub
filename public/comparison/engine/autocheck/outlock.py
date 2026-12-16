"""One writer per output folder, also between two AutoCheck programs on the same PC (v0.5.0 progress bar, design P1b).    2026-12

rerun.COMPARE_LOCK only knows this process. Two AutoChecks really do run side by side (the development launcher takes the next free
port, the command line never looks at a port), and both may be told to write to the same folder. So a compare holds ONE byte of a
hidden file <folder>/.autocheck_lock, locked by the operating system, from "put the last cut-off swap back" until "swap finished and
staging removed". A killed program loses the lock at once: no dead lock can stay behind, a left-over file means nothing.

Not free = FolderBusy at once: no queue, no retry, not one file of the folder touched. Order is fixed by the caller: the output folder
first, then static/<tag>/ (two programs taking them in different orders could otherwise block each other)."""
from __future__ import annotations

import os
from pathlib import Path

LOCK_FILE = ".autocheck_lock"
BUSY_LINE = "另一個 AutoCheck 正在使用此資料夾"


class FolderBusy(Exception):
    """Another program (or another compare of this one) holds that folder."""

    def __init__(self, folder: Path):
        super().__init__(f"{BUSY_LINE}：{folder}")
        self.folder = Path(folder)


def _lock(fd: int) -> None:
    if os.name == "nt":
        import msvcrt
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)          # one try, OSError when somebody holds it
    else:                                               # tests on other systems; AutoCheck itself is used on Windows
        import fcntl
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)


class FolderLock:
    """with FolderLock(out, sdir): ...   Takes the folders in the order given, all or none. add() takes one more while held."""

    def __init__(self, *folders):
        self._want = [Path(f) for f in folders]
        self._held: list[tuple[Path, int, list[Path]]] = []

    def acquire(self) -> "FolderLock":
        try:
            for f in self._want:
                self.add(f)
        except BaseException:
            self.release()
            raise
        return self

    def add(self, folder: Path) -> None:
        folder = Path(folder)
        if any(_same(folder, f) for f, _, _ in self._held):
            return
        made, p = [], folder                            # folders this lock creates go again on release when nothing was put into them
        while not p.exists() and p != p.parent:
            made.append(p)
            p = p.parent
        folder.mkdir(parents=True, exist_ok=True)
        fd = os.open(folder / LOCK_FILE, os.O_RDWR | os.O_CREAT | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOINHERIT", 0))
        try:
            _lock(fd)
        except OSError as e:
            os.close(fd)
            raise FolderBusy(folder) from e
        _hide(folder / LOCK_FILE)
        self._held.append((folder, fd, made))

    def release(self) -> None:
        for folder, fd, made in reversed(self._held):
            try:
                os.close(fd)                            # closing gives the lock back
            except OSError:
                pass
            try:                                        # Windows refuses while another program has it open, so this never takes a
                os.remove(folder / LOCK_FILE)           # lock file away from under somebody who just got it
            except OSError:
                pass
            for p in made:
                try:
                    p.rmdir()                           # only when empty
                except OSError:
                    break
        self._held.clear()

    @property
    def held(self) -> bool:
        return bool(self._held)

    def __enter__(self) -> "FolderLock":
        return self.acquire()

    def __exit__(self, *exc) -> None:
        self.release()


DRIVE_REMOTE = 4                                        # GetDriveTypeW


def network_place(folder) -> str:
    """'' when the folder is on this PC, else what it is ('網路路徑 \\\\server\\share', '網路磁碟 Z:'). The swap of the outputs is one rename
    per file on the local file system; on a network share (SMB) that is not guaranteed to be all-or-nothing (QA 2026-12-15),
    so the main page warns. Never raises: unknown = ''."""
    p = os.path.abspath(str(folder))
    if p.startswith(("\\\\", "//")):
        return "網路路徑 " + "\\".join(p.replace("/", "\\").split("\\")[:4])
    drive = os.path.splitdrive(p)[0]
    if os.name != "nt" or len(drive) != 2:
        return ""
    try:
        import ctypes
        kind = ctypes.windll.kernel32.GetDriveTypeW(drive + "\\")
    except Exception:  # noqa: BLE001
        return ""
    return f"網路磁碟 {drive.upper()}" if kind == DRIVE_REMOTE else ""


def network_lines(out, home) -> list[str]:
    """Main page warnings: the output folder, and static/ under the AutoCheck folder (the drawings are swapped there too)."""
    lines = []
    for what, f in (("輸出資料夾", out), ("AutoCheck 資料夾", home)):
        where = network_place(f)
        if where and not any(where in x for x in lines):
            lines.append(f"{what}在{where}上：換新輸出檔的步驟在網路磁碟上不保證一次完成，比對中途斷線或被關掉，"
                         "可能留下新舊混雜的檔案。請改用這台電腦上的資料夾。")
    return lines


def _same(a: Path, b: Path) -> bool:
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))


def _hide(f: Path) -> None:
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetFileAttributesW(str(f), 0x2)
