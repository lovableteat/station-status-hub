"""Which package an orderable part number names (QA 2026-12-22, P1-1). No extra column: the package code letters are
already in PACKAGE (package_id, 原廠封裝代碼) and in the PART's 完整MPN.

SN74LVC1G07DBVR = base SN74LVC1G07 + package DBV + reel R. The library knows how a part writes its package code when one
of its signed package codes stands in its own 完整MPN; only then is a BOM text read this way:
  the code of one signed package       -> that package, nothing else
  another suffix (DCKR, N, -XHM-T)     -> not signed, the part is not used
  the base alone (74LVC1G07)           -> not told; pin numbers and names decide, as the owner chose (12-22, question 2)
What may follow the code: reel R / T / X / TR / 2 / 3, lead finish G4 / E4 / M3, Q1 / EP, onsemi R2G / T1G / G, or anything
after a mark (.A  -T  ,125  /NOPB  +T), as on https://www.ti.com/lit/ds/symlink/sn74lvc1g07.pdf (package option addendum)
and in the LM358 ordering table of onsemi (LM358DR2G SOIC-8, LM358NG PDIP-8, LM358DMR2G Micro8)."""
from __future__ import annotations

import re

_CODE = re.compile(r"^[A-Z][A-Z0-9]*$")
_AFTER = re.compile(r"^(?:(?:R2|RK|T\d)?G|R2|(?:TR|RL|[RTX23])?(?:[EGHM]\d)?(?:Q1|EP)?)(?:[^A-Z0-9].*)?$")
_SHIP = re.compile(r"(?:[^A-Z0-9]+(?:TR|RL|T|R|NOPB|PBF|\d))*[^A-Z0-9]*$")     # reel / finish marks behind the grade letters
_BODY = re.compile(r"/(?:[A-Z]{0,3}SOP|[A-Z]?SOIC|SOT|SC|[A-Z]{0,3}[QD]FN|[A-Z]{0,3}QFP|[A-Z]{0,3}BGA|P?DIP)-?\d*(?:-\d+)?$")
_TOKEN = re.compile(r"[A-Z0-9][A-Z0-9+./-]*")


def package_codes(package_id: str, vendor_code: str) -> list[str]:
    """Letters that can stand in a part number: 'DBV' + 'SOT-23-5 / DBV' -> [DBV]. Drawing names with a dash (SOT96-1)
    are no such letters; a code that differs from package_id is typed into 原廠封裝代碼 (SOIC8: 'SN / SSHM')."""
    out = []
    for t in [package_id, *re.split(r"[\s/,;、，；]+", vendor_code or "")]:
        t = (t or "").strip().upper()
        if _CODE.match(t) and t not in out:
            out.append(t)
    return out


def _split(token: str) -> str:
    """Suffix behind the last number of two or more digits: LVC1G07|DBVR, AT24C16|D-SSHM-T. A shipping number is not that
    number: what follows a comma (LM75BDP,118) and digits alone between marks (B340A-13-F)."""
    token = token.split(",")[0]
    runs = list(re.finditer(r"\d{2,}", token))
    own = [m for m in runs if not re.match(r"[^A-Z0-9]\d+(?![A-Z0-9])", token[max(m.start() - 1, 0):])] or runs
    return token[own[-1].end():] if own else ""


def _lead(prefix: str) -> str:
    """Grade letters before the package code: the letters right before it, or right before the mark that stands in front
    of it (TMP75|AI|DGK, 24LC256-|I|/SN: Microchip writes PART-X/XX, X = temperature range, DS20001203W product
    identification system). None when a digit stands there (-3.3|YM5)."""
    return re.search(r"([A-Z]*)[^A-Z0-9]*$", prefix)[1]


def _codes_in(suffix: str, packages: dict, base: str | None = None) -> tuple[set[str], int]:
    """(packages whose code the suffix carries, where the code starts). The longest code wins: PWP is never PW. `base` =
    the grade letters of the part's own full MPN: other letters right before the code belong to another package code
    (LM75B|GD is not LM75B|D, RPW is not PW); left out grade letters and the automotive Q...Q1 are fine."""
    best: tuple[int, int, set[str]] = (0, 0, set())
    for pkg, pk in packages.items():
        for c in pk.get("codes") or []:
            for m in re.finditer(re.escape(c), suffix):
                if not _AFTER.match(suffix[m.end():]):
                    continue
                if base is not None:
                    # the grade letters as signed, or none at all; a part of them (A of AI) is another grade (12-23)
                    # QA 12-23 A-P1-1: the same for a grade behind a mark (signed 24LC256-I/SN, BOM 24LC256-E/SN)
                    lead, own = _lead(suffix[:m.start()]), _lead(base)
                    if lead not in ("", own) and not (lead == "Q" + own and "Q1" in suffix[m.end():]):
                        continue
                if len(c) > best[0]:
                    best = (len(c), m.start(), {pkg})
                elif len(c) == best[0]:
                    best[2].add(pkg)
    return best[2], best[1]


def grade_left_out(text: str, part: dict) -> str:
    """Grade letters of the signed full MPN that a part number in `text` leaves out before its package code
    (signed TMP102AIDRLR, BOM TMP102DRLR -> 'AI'); '' = nothing left out or no package code said. The part is used all
    the same (owner's rule: ratings that differ by grade are two part_ids), this only lets the reader see it (P1-2)."""
    packages, full = part.get("packages") or {}, (part.get("mpn_full") or "").upper()
    own, start = _codes_in(_split(full), packages)
    grade = _lead(_split(full)[:start]) if own else ""
    if not grade:
        return ""
    rx = [re.compile(re.escape(full.split(",")[0]))] + ([re.compile(part["mpn_regex"], re.IGNORECASE)] if part.get("mpn_regex") else [])
    for tok in _TOKEN.findall((text or "").upper()):
        if not any(x.search(tok) for x in rx):
            continue
        suffix = _split(_BODY.sub("", tok))
        got, at = _codes_in(suffix, packages, _split(full)[:start])
        if got and _lead(suffix[:at]) == "":            # really left out; another grade never gets here (named_package)
            return grade
        said = _SHIP.sub("", suffix, count=1)
        if not got and _split(full)[:start].startswith(said) and _lead(said) != grade:
            return grade                                # QA A-P2-3: base alone or a part of the grade, no package code (TMP102, TMP102A)
    return ""


def automotive_as_plain(text: str, part: dict) -> bool:
    """The part number in `text` is the automotive version (...Q1) of a signed part that is not (QA A-P2-2): used all the
    same, the reader is told."""
    full = (part.get("mpn_full") or "").upper()
    if full.split(",")[0].endswith("Q1"):
        return False
    rx = [re.compile(re.escape(full.split(",")[0]))] + ([re.compile(part["mpn_regex"], re.IGNORECASE)] if part.get("mpn_regex") else [])
    return any(re.search(r"Q1$", tok.split(",")[0].split("/")[0]) and any(x.search(tok) for x in rx)
               for tok in _TOKEN.findall((text or "").upper()))


def reads_package(full: str, packages: dict) -> bool:
    """Does the part's own full MPN carry one of its package codes?"""
    return bool(_codes_in(_split(full.upper()), packages)[0])


def named_package(text: str, part: dict) -> tuple[str, str]:
    """(package named by the part number in `text`, why the part cannot be used). ('', '') = the text does not say."""
    packages, full = part.get("packages") or {}, (part.get("mpn_full") or "").upper()
    own, start = _codes_in(_split(full), packages)
    if not own:
        return "", ""                                   # the table does not show how this part writes its package
    base = _split(full)[:start]                         # grade letters between number and code (TMP75|AI|DGK)
    rx = [re.compile(re.escape(full.split(",")[0]))] + ([re.compile(part["mpn_regex"], re.IGNORECASE)] if part.get("mpn_regex") else [])
    said: set[str] = set()
    for tok in _TOKEN.findall((text or "").upper()):
        if not any(x.search(tok) for x in rx):
            continue
        suffix = _split(_BODY.sub("", tok))              # LM75B/TSSOP-8: a remark, not an orderable part number
        got, _ = _codes_in(suffix, packages, base)
        if len(got) > 1:
            return "", f"料號 {tok} 對到兩個封裝 {', '.join(sorted(got))}"
        if not got:
            if base.startswith(_SHIP.sub("", suffix, count=1)):
                continue                                # base number, grade letters, reel marks: no package said
            other, at = _codes_in(suffix, packages)
            if other and _lead(base):                   # the code is a signed one, the letters before it are not ours
                return "", (f"料號 {tok} 的等級字母是 {_lead(suffix[:at]) or '?'}，已簽的是 {_lead(base)}（{full}）："
                            "不同等級不套用；額定相同的話另簽一個 part_id")
            have = ", ".join(sorted(packages))
            return "", f"料號 {tok} 的封裝碼不在已簽核的封裝（{have}）；表裡其實有的話，把那幾個字母補進原廠封裝代碼"
        said |= got
    if len(said) > 1:
        return "", f"同一列寫了兩種封裝 {', '.join(sorted(said))}"
    return (next(iter(said)), "") if said else ("", "")
