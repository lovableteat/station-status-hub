"""Orchestration: inputs -> designs -> checks -> grouping -> Result. No rendering here."""
from __future__ import annotations

import datetime as _dt
from dataclasses import dataclass, field
from pathlib import Path

from . import __version__
from .checks import bom_consistency
from .checks.capv import cap_check
from .checks.diff import diff_designs
from .checks.shortopen import short_open
from .checks.drc import bom_checks, drc, tag_new
from .checks.netrules import (NetGraph, decouple_coverage, domain_rows, fet_coverage, load_rail_domain, netrules,
                              rule_ctrl_pull, rule_open_drain)
from .checks.i2c_map import i2c_map, load_declared, mark_changes
from .checks.power_tree import power_tree
from .config import load_config, load_rail_map
from .findings import Finding, scope_refs, sort_findings
from .grouping import cross_reference, group_findings, page_overview
from .bom_socket import resolve as resolve_bom_tokens
from .loader import build_design
from .model import Design


@dataclass
class Result:
    a: Design
    b: Design
    cfg: dict
    findings: list[Finding]
    cap_rows: list[dict]
    rail_todo: list[dict]
    warnings: list[str]
    input_issues: list[tuple[str, str]] = field(default_factory=list)   # (level, message)
    overview: list[dict] = field(default_factory=list)
    folders: dict = field(default_factory=dict)
    files: dict = field(default_factory=dict)          # {"a": {...}, "b": {...}} input paths by role
    power_tree: dict = field(default_factory=dict)      # B1 on B: {"rows", "orphans", "edges", "rails"}
    power_tree_a: dict = field(default_factory=dict)    # same on A, only for the diagram's change colours
    rail_domain: list[dict] = field(default_factory=list)   # A3 rail table (guesses + user rows) for B
    i2c_map: dict = field(default_factory=dict)         # I2C map on B (+ "declared" comparison rows)
    i2c_map_a: dict = field(default_factory=dict)       # same on A, only for the change column / colours
    coverage: dict = field(default_factory=dict)        # rule coverage on B, e.g. {"DECOUPLE": {...}} (0p11)
    held: list = field(default_factory=list)            # owner 2026-12-10 live filter: findings the profile / power default hid (grouped)
    bom_compare: dict = field(default_factory=dict)     # per-part BOM comparison data (rule fix D04 4.7, 2026-12-09)
    bom_specs: dict = field(default_factory=dict)       # v0.5.0: the passive readings behind it, for the BOM page (lookup.py); not written out
    ctrl_pull: list[dict] = field(default_factory=list)  # 乙 CTRL_PULL table rows on B (netrules.rule_ctrl_pull, 2026-12-02)
    bom_check: dict = field(default_factory=dict)       # G0 per side: {"A": classify(), "B": classify()} (0p18)
    publish_url: str = ""                               # http URL of the annotated PDF (set by write_outputs)
    publish_url_a: str = ""                             # A-side annotated PDF url ("" = none; 2026-10-20 0p9)
    run_tag: str = ""                                   # "<A>_vs_<B>", the name of the compare (set by write_outputs)
    run_id: str = ""                                    # id of this run in the review DB (set by write_outputs)
    manifest: dict = field(default_factory=dict)        # name / size / sha256 of every input file, taken BEFORE anything was read
    rootcause: dict = field(default_factory=dict)       # B-full: {"parents", "children", "annotate": sidecar summary} (write_outputs)
    generated: str = field(default_factory=lambda: _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    tool_version: str = __version__
    # owner 2026-12-11 「儲存並重跑」: what this compare was called with (paths and labels only), stored in the run snapshot
    compare_params: dict = field(default_factory=dict)
    downgrade: dict = field(default_factory=dict)       # TP / Coupon state + row counts (set by write_outputs)


def input_issues(d: Design) -> list[tuple[str, str]]:
    out = []
    if d.bom is None and d.ni:
        out.append(("WARN", f"{d.label}: no BOM found. DNP taken from the DSN only ({len(d.ni)} part(s) marked NI); "
                            "BOM checks skipped. Point the folder at the revision root that contains the BOM."))
    elif d.bom is None:
        out.append(("ERROR", f"{d.label}: no BOM found. DNP rule disabled (every part treated as stuffed), "
                             "BOM checks skipped, capacitor results include DNP parts. Point the folder at the "
                             "revision root that contains the BOM."))
    if not d.pages:
        out.append(("WARN", f"{d.label}: no DSN found. No page titles and no change history in the report."))
    return out


def unregistered_rules(findings: list) -> str:
    """D08 guard (2026-12-09): every rule ID a check emits must be in rules_zh.RULES, else the Excel rule sheet, the
    Rule pool and the wording layer do not know it (CAP_NO_RATING lived outside the table for two months).
    Returns a run warning, '' when all are registered. tests/test_rule_registry.py is the static half."""
    from .rules_zh import RULES
    miss = sorted({f.rule for f in findings} - set(RULES))
    if not miss:
        return ""
    return ("未登記的規則 ID（不在 rules_zh.RULES，規則清單與 Rule pool 看不到）：" + ", ".join(miss)
            + "。結果照常列出；請回報給維護者。")


def drop_power_parts(findings: list, cfg: dict, shipped: dict | None = None) -> tuple[list, str]:
    """Owner 2026-12-07: power-section parts (RefDes P + letters: PC / PR / PL / PU / PQ / PD ...) are left out of the
    compare unless compare.power_parts.include is true. Only the part / BOM rules listed in the config are dropped, and
    only when EVERY RefDes of the finding is a power part: net rules (short / split / capacitor voltage / power tree)
    are untouched, so a real short in the power section still shows. Runs before grouping. Returns (kept, run note)."""
    import re
    pc = ((cfg.get("compare") or {}).get("power_parts") or {})
    if pc.get("include", False) or not pc.get("refdes_regex"):
        return findings, ""
    rx, rules = re.compile(pc["refdes_regex"]), set(pc.get("rules") or [])
    rx_of: dict = {}                               # Rule pool 4.1: a protected rule is only dropped for the SHIPPED pattern
    if shipped is not None:                        # unless rule_pool.protected_power_scope is custom (owner 2026-12-10)
        from . import rulepool as _rp
        rules -= {r for r in rules & _rp.PROTECTED_RULES
                  if r not in (((shipped.get("compare") or {}).get("power_parts") or {}).get("rules") or [])}
        for r in rules & _rp.PROTECTED_RULES:
            pat = _rp.power_regex_for(r, cfg, shipped)
            if pat != pc["refdes_regex"]:
                rx_of[r] = re.compile(pat) if pat else None
    if "PART_SYMBOL_CHANGED" in rules:
        rules.add("SPEC_SOURCE_CONFLICT")          # same family (2026-12-08); kept out of default.yaml: config hash
    kept, parts, n = [], set(), 0
    for f in findings:
        refs = list(f.refdes or [])
        rxf = rx_of.get(f.rule, rx)
        if f.rule in rules and refs and rxf is not None and all(rxf.match(r) for r in refs):
            parts.update(refs)
            n += 1
        else:
            kept.append(f)
    if not n:
        return findings, ""
    return kept, (f"Power 料（RefDes P 開頭，例如 PC / PR / PL / PU / PQ）沒有納入比對：{len(parts)} 顆零件、{n} 筆零件 / BOM 類"
                  f"結果沒有列出；net 短路 / 斷開、電容耐壓、power tree 照常檢查。要納入：主頁勾選「納入 Power 料比對」，"
                  f"或 CLI 加 --include-power（設定 compare.power_parts.include）。")


def drop_power_nets(findings: list, cfg: dict) -> list:
    """Rule pool 「關閉POWER」: net / voltage findings whose EVERY part (scope_refs: the whole net, not the shown first few) is a
    power part leave the compare. The part / BOM rules are drop_power_parts' business; protected rules always stay."""
    import re
    from .rulepool import PROTECTED_RULES
    pc = ((cfg.get("compare") or {}).get("power_parts") or {})
    prx = re.compile(pc.get("refdes_regex") or r"^P[A-Z]{1,3}\d")
    part_rules = set(pc.get("rules") or []) | {"SPEC_SOURCE_CONFLICT"}
    return [f for f in findings if f.rule in PROTECTED_RULES or f.rule in part_rules or not f.refdes
            or not all(prx.match(r) for r in scope_refs(f))]


def _input_dir(files: dict | None) -> str:
    """Folder of a design's netlist (pstxnet, else any input file); same rule as cli.source_folder."""
    files = {k: v for k, v in (files or {}).items() if v}
    p = files.get("pstxnet") or next(iter(files.values()), None)
    return str(Path(p).parent) if p else ""


def run(a_files: dict[str, Path], b_files: dict[str, Path], a_label: str = "A", b_label: str = "B",
        config: str | Path | None = None, rail_map: str | Path | None = None,
        rail_domain: str | Path | None = None, i2c_declared: str | Path | None = None,
        datasheets_dir: str | Path | None = None, include_power: bool | None = None,
        rule_profile: dict | None = None, pair_test_points: bool | None = None) -> Result:
    """rule_profile: a VALIDATED Rule pool profile (rulepool.load / validate); None = nothing hidden (CLI default).
    The caller has already asked for the confirmation of its coverage gaps (rulepool.unconfirmed)."""
    from .rerun import inputs_fp     # Codex 2026-12-11 P2-1: what else this compare reads, taken before it is read (re-run guard)
    extra = {"config": str(config or ""), "rail_map": str(rail_map or ""), "rail_domain": str(rail_domain or ""),
             "i2c_declared": str(i2c_declared or ""), "datasheets_dir": str(datasheets_dir or "")}
    fp0 = inputs_fp(extra)
    cfg = load_config(config)
    if rule_profile is not None:          # owner 2026-12-10: the profile carries the compare switches (Rule pool page)
        from . import rulepool as _rpo
        _o = _rpo.options_of(rule_profile)
        include_power = _o["include_power"] if include_power is None else include_power
        # owner 2026-12-10: Power master switch + two sub switches (part / BOM changes, net / voltage checks)
        _pw_net_drop = not include_power or not _o["power_net_review"]
        include_power = bool(include_power) and _o["power_part_review"]
        pair_test_points = _o["pair_test_points"] if pair_test_points is None else pair_test_points
        cfg["rule_pool"] = dict(cfg.get("rule_pool") or {}, protected_power_scope=_o["protected_power_scope"])
        if not _o["gp_keep_warn"]:     # owner 2026-12-11 design D+: switch OFF = -GP symbol changes graded, most go INFO
            cfg["gp_suffix"] = dict(cfg.get("gp_suffix") or {}, enabled=True)
        if not _o["pc_decouple"]:      # owner 2026-12-15 DC02 (default on, also without a profile)
            cfg["netrules"] = dict(cfg.get("netrules") or {}, decouple_pc=False)
    elif include_power is not None:       # 2026-12-17: the built-in set (no profile). The app passes its Power switch, which is off:
        _pw_net_drop = not include_power  # no row of a Power part is listed, as the switch says. The CLI passes None = as before.
    if include_power is not None:  # UI checkbox / CLI --include-power (overrides config compare.power_parts.include)
        cfg["compare"] = dict(cfg.get("compare") or {})
        cfg["compare"]["power_parts"] = dict(cfg["compare"].get("power_parts") or {}, include=bool(include_power))
    if datasheets_dir:  # UI 區塊 C / CLI --datasheets: where I2C datasheet PDFs live (overrides config i2c.datasheets_dir)
        cfg.setdefault("i2c", {})
        cfg["i2c"] = dict(cfg["i2c"] or {}, datasheets_dir=str(Path(datasheets_dir)))
    if pair_test_points is not None:  # UI checkbox (owner 2026-12-10, default off): overrides cross_design.test_points.pair
        cx0 = dict(cfg.get("cross_design") or {})
        cx0["test_points"] = dict(cx0.get("test_points") or {}, pair=bool(pair_test_points))
        cfg["cross_design"] = cx0
    # owner 2026-12-11, option 1: a developer profile may force config switches ON for this compare only (in-memory copy, never the
    # file). cfg_file keeps the config as the files say it: the Rule pool summary (yaml_off_rules) and the gaps are judged from it.
    cfg_file, force_sha = cfg, ""
    if rule_profile is not None and rule_profile.get("force_on"):
        import copy as _copy
        from . import rulepool as _rpf
        cfg_file = _copy.deepcopy(cfg)
        _rpf.apply_force(cfg, rule_profile)
        force_sha = _rpf.effective_config_sha(cfg)
    rmap = load_rail_map(rail_map)
    # what this compare is fed, before any parser opens a file (2026-12-09): write_outputs takes it again at the end, and a run
    # whose input changed in between takes no replies
    from . import review_store
    try:
        man0 = review_store.manifest(a_files, b_files, _input_dir(a_files), _input_dir(b_files))
    except OSError:
        man0 = {}
    a, wa = build_design(a_label, a_files, cfg)
    b, wb = build_design(b_label, b_files, cfg)
    resolve_bom_tokens(a, cfg)   # BOM "FOR J2" style entries -> netlist RefDes (no-op for plain BOMs)
    resolve_bom_tokens(b, cfg)

    dstats: dict = {}
    findings = diff_designs(a, b, cfg, dstats)
    # single-design checks on B, tagged NEW / EXISTING against the same checks on A
    cap_b, rows, todo = cap_check(b, cfg, rmap)
    cap_a, rows_a, _ = cap_check(a, cfg, rmap)
    bchk_b, bchk_a = bom_checks(b, cfg), bom_checks(a, cfg)
    findings += tag_new(drc(b, cfg) + bchk_b + cap_b, drc(a, cfg) + bchk_a + cap_a)
    try:                                                   # root-cause NET_SHORTED / PIN_ISOLATED (2026-10-22)
        findings += short_open(a, b, cfg, prior=findings)
    except Exception as e:  # noqa: BLE001
        short_err = f"short / open check skipped ({type(e).__name__}: {e})"
    else:
        short_err = ""
    # netlist rules from pin names (A1 / A2 / A3) and the B1 power tree. A failure here must not cost the
    # report of everything else: it becomes a warning.
    extra_warn: list[str] = [short_err] if short_err else []
    cx = dstats.get("cross_design") or {}
    if cx.get("active"):          # owner 2026-12-07: say so, a silently shorter list would look like a clean compare
        extra_warn.append(f"{a.label} / {b.label} 的料號體系不同（{cx.get('why')}）：R / L / C 改用「值 + 封裝尺寸」比對，電容另比耐壓。"
                          f"相同 {cx['same']} 顆不列；不同 {cx['differ']} 顆照報；值或尺寸讀不出來 {cx['unknown']} 顆照舊列出。"
                          f"其他零件的料號改比原廠料號（manufacturer part number）：相同 {cx.get('mpn_same', 0)} 顆不列；"
                          f"不同 {cx.get('mpn_differ', 0)} 顆照報；讀不出原廠料號 {cx.get('mpn_unknown', 0)} 顆照舊用公司料號列出。"
                          f"（設定 cross_design.mode）")
        tp = cx.get("test_points") or {}
        if tp.get("on"):          # owner 2026-12-10: switchable, default off
            extra_warn.append(f"測試點配對（已開啟）：{tp['by_name'] + tp['by_net']} 組改名的測試點視為同一個，不列「移除 / 新增」"
                              f"（符號上印著舊位置號且同一條 net：{tp['by_name']} 組；同一條 net 上兩邊各只有一個測試點："
                              f"{tp['by_net']} 組）。配不上的照舊列出：{a.label} {tp['a_left']} 個、{b.label} {tp['b_left']} 個。"
                              f"（設定 cross_design.test_points.pair）")
        if cx.get("dsn_fallback"):
            extra_warn.append(f"R / L / C 比對：{cx['dsn_fallback']} 顆沒有 BOM 文字可讀（例如不上件、不在 BOM），"
                              f"值或尺寸改讀線路圖 DSN 的零件屬性（Component_Name / Description）後才比得出來。")
        if cx.get("conflict"):
            cf = cx["conflict"]
            op = cx.get("conflict_open") or []
            extra_warn.append(f"R / L / C 比對：{len(cf)} 顆的資料來源（線路圖 VALUE / footprint / BOM / DSN 屬性）寫的值、尺寸或耐壓不一致："
                              f"{', '.join(cf[:20])}{' 等' if len(cf) > 20 else ''}。每顆各列一筆「資料來源不一致」（Power 料除外），"
                              f"其中 {len(op)} 顆因此沒有判定兩版相同。請確認哪一邊才是對的。")
        if cx.get("value_by_mpn"):               # rule fix D1 / D2 (2026-12-14): traceability lines, no finding
            vm = cx["value_by_mpn"]
            extra_warn.append(f"R / L / C 比對：{len(vm)} 顆的值讀不出，但兩版 BOM 各只有一個廠商料號、料號與廠商名完全相同，"
                              f"「值」這一欄視為相同（封裝、耐壓照常比對）：{', '.join(vm[:20])}{' 等' if len(vm) > 20 else ''}。")
        if cx.get("unread_ni_info"):
            un = cx["unread_ni_info"]
            extra_warn.append(f"R / L / C 比對：{len(un)} 顆的值讀不出，兩版線路圖文字料號相同且兩版皆標不上件，降為 INFO 僅供參考："
                              f"{', '.join(un[:20])}{' 等' if len(un) > 20 else ''}。")
        for _lab, _d in (("A", a), ("B", b)):
            ct = (cx.get("change_to") or {}).get(_lab) or []
            if ct:
                extra_warn.append(f"R / L / C 比對（{_d.label}）：{len(ct)} 顆的 change to 與本版 BOM 料號一致，舊符號料號與其描述未納入規格判定："
                                  f"{', '.join(ct[:20])}{' 等' if len(ct) > 20 else ''}。")
    ptree, drows, ptree_a, ga, gb = {}, [], {}, None, None
    coverage: dict = {}
    try:                          # v0.5.1 DC07: taken once, here; stored with the run
        from .checks import input_notes as _in
        coverage["INPUT_NOTES"] = _in.build(a, b, cfg, rows_a, rows)
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"input summary skipped ({type(e).__name__}: {e})")
    ctrl_rows: list[dict] = []
    # G0 BOM / netlist consistency (power tree v4.6 §G0, 2026-10-22): both sides classified (Excel sheet lists both),
    # findings on B tagged NEW / EXISTING against A like every single-design check
    g0: dict = {}
    try:
        g0 = {"A": bom_consistency.classify(a, cfg), "B": bom_consistency.classify(b, cfg)}
        findings += tag_new(bom_consistency.findings(b, cfg, g0["B"], bom_consistency.covered_refdes(bchk_b)),
                            bom_consistency.findings(a, cfg, g0["A"], bom_consistency.covered_refdes(bchk_a)))
        if b.bom is not None or a.bom is not None:
            coverage["BOM"] = {a_label: g0["A"]["stats"], b_label: g0["B"]["stats"]}
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"BOM / netlist consistency (G0) skipped ({type(e).__name__}: {e})")
    try:
        doms = load_rail_domain(rail_domain)
    except Exception as e:  # noqa: BLE001
        doms = {}
        extra_warn.append(f"rail_domain file not read, domains guessed ({type(e).__name__}: {e})")
    try:
        gb = NetGraph(b, cfg, rmap)
        new_rules = netrules(b, cfg, domains=doms, graph=gb)
        try:
            ga = NetGraph(a, cfg, rmap)
            old_rules = netrules(a, cfg, domains=doms, graph=ga)
        except Exception as e:  # noqa: BLE001
            old_rules = []
            extra_warn.append(f"netlist rules on {a.label} failed, every {b.label} rule finding shown as NEW "
                              f"({type(e).__name__}: {e})")
        findings += tag_new(new_rules, old_rules)
        if "CTRL_PULL" in set((cfg.get("netrules", {}) or {}).get("enabled", [])):
            ctrl_rows, coverage["CTRL_PULL"] = ctrl_pull_out(gb, new_rules)
            if getattr(gb, "ctrl_pull_error", ""):
                extra_warn.append(f"control-signal PU / PD (CTRL_PULL) on {b.label} skipped ({gb.ctrl_pull_error})")
            if getattr(ga, "ctrl_pull_error", ""):
                extra_warn.append(f"control-signal PU / PD (CTRL_PULL) on {a.label} failed, every {b.label} "
                                  f"CTRL_PULL_NONE shown as NEW ({ga.ctrl_pull_error})")
        drows = domain_rows(gb, doms)
        if "DECOUPLE" in set((cfg.get("netrules", {}) or {}).get("enabled", [])):
            coverage["DECOUPLE"] = decouple_coverage(gb)
        if "FET_GATE_LEVEL" in set((cfg.get("netrules", {}) or {}).get("enabled", [])):
            coverage["FET"] = fet_coverage(gb)
        ptree = power_tree(b, cfg, gb)
        extra_warn += ptree.get("warnings", [])
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"netlist rules / power tree skipped ({type(e).__name__}: {e})")
    # I2C map (2026-10-12, test state). Own try: a failure costs only the I2C part of the report.
    i2cb, i2ca = {}, {}
    if (cfg.get("i2c", {}) or {}).get("enabled", True):
        try:
            decl_path = i2c_declared or b_files.get("i2c_declared")
            try:
                decl = load_declared(decl_path) if decl_path else []
            except Exception as e:  # noqa: BLE001  (a bad diagram file must not cost the map itself)
                decl = []
                extra_warn.append(f"I2C declared table not read ({type(e).__name__}: {e})")
            if decl_path and not decl:
                extra_warn.append(f"I2C declared table {decl_path} has no rows")
            i2cb, fb = i2c_map(b, cfg, gb or NetGraph(b, cfg, rmap), decl)
            try:
                i2ca, fa = i2c_map(a, cfg, ga or NetGraph(a, cfg, rmap))
            except Exception as e:  # noqa: BLE001
                fa = []
                extra_warn.append(f"I2C map on {a.label} failed, every I2C finding shown as NEW "
                                  f"({type(e).__name__}: {e})")
            findings += tag_new(fb, fa)
            i2cb["_findings"] = fb
            mark_changes(i2cb, i2ca)
            i2cb["declared_file"] = str(decl_path or "")
        except Exception as e:  # noqa: BLE001
            extra_warn.append(f"I2C map skipped ({type(e).__name__}: {e})")
    if ptree and g0.get("B"):
        bom_consistency.tag_power_tree(ptree, g0["B"], b)
    if ptree:                             # A side only for the EVT -> DVT colouring of the power tree diagram
        try:
            ptree_a = power_tree(a, cfg, ga or NetGraph(a, cfg, rmap))
        except Exception as e:  # noqa: BLE001
            extra_warn.append(f"power tree on {a.label} failed, diagram drawn without change colours "
                              f"({type(e).__name__}: {e})")
    # part coverage + UNKNOWN verdict (rule fix D02 / D03 / D04, 2026-12-09): after every check, before the power
    # filter. input_gate.apply_verdict false (default until the screens know the verdict): numbers and warnings only.
    try:
        from .checks import coverage as _cov
        from .checks.capv import resolve_voltages
        cov_a, cov_b = _cov.part_coverage(a, cfg), _cov.part_coverage(b, cfg)
        marks = _cov.verdicts(findings, a, b, cov_a, cov_b, resolve_voltages(b, cfg, rmap, legacy=True)[0],
                              (i2cb or {}).get("devices"))
        gate = _cov.gate_on(cfg)
        coverage["INPUT"] = {"A": cov_a, "B": cov_b, "unknown": _cov.summary(findings, marks), "applied": gate}
        for c in (cov_a, cov_b):
            lvl, txt = _cov.coverage_warning(c)
            if lvl in ("ERROR", "WARN"):
                extra_warn.append(txt)
        unk_ids = {id(findings[i]) for i in marks}
        if marks and gate:
            _cov.mark_unknown(findings, marks)
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"part coverage check skipped ({type(e).__name__}: {e})")
    from . import rulepool as _rp
    shipped = load_config(None) if config else cfg
    extra_warn.extend(_rp.check_power_cfg(cfg, shipped))
    _pre_filter = list(findings)                    # owner 2026-12-10: kept for the review page's live filter
    findings, pw_note = drop_power_parts(findings, cfg, shipped)   # owner 2026-12-07: power parts out of the compare by default
    if pw_note:
        extra_warn.append(pw_note)
    if locals().get("_pw_net_drop"):   # owner 2026-12-10 「關閉POWER 就都關閉」
        _n0 = len(findings)
        findings = drop_power_nets(findings, cfg)
        if _n0 != len(findings):
            extra_warn.append(f"Power 料（P 開頭零件）的接線 / 電壓檢查不列入審查（Rule pool 設定組）：{_n0 - len(findings)} 筆結果沒有列出。")
    # owner 2026-12-11 (Coupon switch design v2): the TP switch no longer hides findings. TP and Coupon OFF = review rows wholly on
    # test points / coupons go down to INFO in cli.write_outputs, after the rows are expanded (autocheck/downgrade.py). Here only
    # the coupon recognition (needs both designs and their BOMs) and its run warnings; the sets go to the run snapshot.
    _ro = _rp.options_of(rule_profile)
    try:
        from . import downgrade as _dg
        _cblock, _cwarn = _dg.coupon_block(a, b, cfg, _ro["tp_review"], _ro["coupon_review"])
        extra_warn.extend(_cwarn)
        coverage["DOWNGRADE"] = {"coupon": _cblock, "tp_review": _ro["tp_review"], "coupon_review": _ro["coupon_review"]}
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"Coupon recognition skipped ({type(e).__name__}: {e}); no row is downgraded for Coupon this time")
        coverage["DOWNGRADE"] = {"coupon": None, "tp_review": _ro["tp_review"], "coupon_review": _ro["coupon_review"]}
    if rule_profile is not None:      # Rule pool: finding-layer filter, after the power filter, before grouping
        n_before = len(findings)
        _by_rule0 = {}
        for f in findings:
            _by_rule0[f.rule] = _by_rule0.get(f.rule, 0) + 1
        findings, rp_hidden = _rp.apply(findings, rule_profile)
        rp_sum = _rp.summary(cfg_file, rule_profile, rp_hidden, bool(cx.get("active")))
        rp_sum["findings_before"], rp_sum["findings_hidden"] = n_before, n_before - len(findings)
        _by_rule1 = {r: n - rp_hidden.get(r, 0) for r, n in _by_rule0.items()}
        _fb = _rp.force_block(cfg_file, rule_profile, _by_rule0, _by_rule1, force_sha) if rule_profile.get("force_on") else None
        if _fb:
            rp_sum["force_on"] = _fb
        coverage["RULE_POOL"] = rp_sum
        extra_warn.extend(_rp.run_lines(rp_sum))
    n_unk = sum(1 for f in findings if id(f) in locals().get("unk_ids", ()))
    if n_unk:                                   # counted after the power filter, before grouping
        extra_warn.append(f"輸入不完整：{n_unk} 筆結果（分組前）" + (
            "已改列「無法判定」，不計入 ERROR / WARN。" if coverage["INPUT"]["applied"] else
            "受影響，依規格應列「無法判定」；目前版本只提示，清單與統計尚未分開。"))
    reg_note = unregistered_rules(findings)
    if reg_note:
        extra_warn.append(reg_note)
    for f in findings:
        if f.category in ("PART", "BOM", "CONN"):
            f.status = "CHANGE"
    overview = page_overview(findings, rows, b)
    _kept_ids = {id(f) for f in findings}
    held = [f for f in _pre_filter if id(f) not in _kept_ids]
    for f in held:
        if f.category in ("PART", "BOM", "CONN"):
            f.status = "CHANGE"
    try:
        held = sort_findings(group_findings(held, a, b)) if held else []
    except Exception as e:  # noqa: BLE001
        held = []
        extra_warn.append(f"live filter data skipped ({type(e).__name__}: {e})")
    if dstats.get("gp_suffix") is not None:     # owner 2026-12-11 design D+: run line + change log (display / record only)
        try:
            from .checks import gp_suffix as _gp
            coverage["GP_SUFFIX"] = _gp.run_record(dstats["gp_suffix"], findings, cfg, group_findings, a, b)
            extra_warn.append(coverage["GP_SUFFIX"]["line"])
        except Exception as e:  # noqa: BLE001
            extra_warn.append(f"-GP summary skipped ({type(e).__name__}: {e})")
    findings = group_findings(findings, a, b)
    cross_reference(findings)
    bomcmp: dict = {}
    bomspecs: dict = {}
    try:        # per-part data for the later BOM comparison page: read-only on the findings, a failure = warning
        from .checks import bom_compare as _bc
        _inp = coverage.get("INPUT") or {}
        bomcmp = _bc.build(a, b, cfg, findings, _inp.get("A"), _inp.get("B"), keep=bomspecs)
        coverage["BOM_COMPARE"] = _bc.summary(bomcmp)
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"BOM comparison data skipped ({type(e).__name__}: {e})")
    folders = {}
    for lab, files in ((a_label, a_files), (b_label, b_files)):
        paths = [Path(p) for p in files.values()]
        if paths:
            import os
            folders[lab] = os.path.commonpath([str(p.parent) for p in paths])
    return Result(a=a, b=b, cfg=cfg, findings=sort_findings(findings), cap_rows=rows, rail_todo=todo,
                  warnings=wa + wb + extra_warn, power_tree=ptree, power_tree_a=ptree_a, rail_domain=drows,
                  i2c_map=i2cb, i2c_map_a=i2ca, coverage=coverage, held=held, bom_compare=bomcmp, bom_specs=bomspecs, bom_check=g0, input_issues=input_issues(a) + input_issues(b), overview=overview,
                  folders=folders, files={"a": dict(a_files), "b": dict(b_files)}, ctrl_pull=ctrl_rows, manifest=man0,
                  compare_params={"a_files": {k: str(v) for k, v in a_files.items()},
                                  "b_files": {k: str(v) for k, v in b_files.items()}, "a_label": a_label, "b_label": b_label,
                                  **extra, "inputs_fp": fp0})


def ctrl_pull_out(g, findings: list[Finding], status: str = "") -> tuple[list[dict], dict]:
    """乙 table rows + counts of one graph after netrules(): each row gets the status of its CTRL_PULL_NONE finding
    (NEW / EXISTING after tag_new; `status` for every finding row in single-board mode)."""
    st = {f.key: (status or f.status) for f in findings if f.rule == "CTRL_PULL_NONE"}
    rows = [dict(r, status=st.get(r.get("finding", ""), "")) for r in (getattr(g, "ctrl_pull_rows", None) or [])]
    return rows, dict(getattr(g, "ctrl_pull_stats", None) or {})


@dataclass
class SingleResult:
    """One design, diagrams only (power tree + I2C map), no findings. 2026-10-19 owner request: draw A or B alone
    from pages/2 and pages/3 without a full compare."""
    design: Design
    cfg: dict
    warnings: list[str]
    power_tree: dict = field(default_factory=dict)
    i2c_map: dict = field(default_factory=dict)
    bom_check: dict = field(default_factory=dict)       # G0 classify() of this design (0p18)
    input_issues: list[tuple[str, str]] = field(default_factory=list)
    coverage: dict = field(default_factory=dict)        # {"CTRL_PULL": counts} (乙 2026-12-02)
    ctrl_pull: list[dict] = field(default_factory=list)  # 乙 table rows; finding rows carry status 單板
    ctrl_list: list[dict] = field(default_factory=list)  # GPIO-named nodes outside the table (list only, same columns)
    files: dict = field(default_factory=dict)           # input paths by role (schematic PDF = key "pdf")
    findings: list = field(default_factory=list)        # CTRL_PULL_NONE of this board, status 單板 (N1 -> annotated PDF)
    annotate: dict = field(default_factory=dict)        # cli.write_single: annotate_pdf summary of the N1 schematic
    generated: str = field(default_factory=lambda: _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    tool_version: str = __version__

    @property
    def label(self) -> str:
        return self.design.label


def run_single(files: dict[str, Path], label: str = "A", config: str | Path | None = None,
               rail_map: str | Path | None = None, i2c_declared: str | Path | None = None,
               datasheets_dir: str | Path | None = None) -> SingleResult:
    """Power tree + I2C map of ONE design: same build_design / NetGraph / power_tree / i2c_map calls as run(), none of
    the checks, so a board without a partner (CRB, a third board) can be drawn. No rail_domain (A3 only). The I2C
    declared csv defaults to the one found in this board's folder (run() only looks in B's)."""
    cfg = load_config(config)
    if datasheets_dir:
        cfg.setdefault("i2c", {})
        cfg["i2c"] = dict(cfg["i2c"] or {}, datasheets_dir=str(Path(datasheets_dir)))
    rmap = load_rail_map(rail_map)
    d, warn = build_design(label, files, cfg)
    resolve_bom_tokens(d, cfg)
    res = SingleResult(design=d, cfg=cfg, warnings=list(warn), input_issues=input_issues(d), files=dict(files))
    g = None
    try:
        g = NetGraph(d, cfg, rmap)
        res.power_tree = power_tree(d, cfg, g)
        res.warnings += res.power_tree.get("warnings", [])
    except Exception as e:  # noqa: BLE001
        res.warnings.append(f"power tree skipped ({type(e).__name__}: {e})")
    try:
        res.bom_check = bom_consistency.classify(d, cfg)
        if res.power_tree:
            bom_consistency.tag_power_tree(res.power_tree, res.bom_check, d)
    except Exception as e:  # noqa: BLE001
        res.warnings.append(f"BOM / netlist consistency (G0) skipped ({type(e).__name__}: {e})")
    en = set((cfg.get("netrules", {}) or {}).get("enabled", []) or [])
    if "CTRL_PULL" in en:
        # 乙 (2026-12-02, spec v2 §6.2 option A): the table and CTRL_PULL_NONE of this board. The open-drain rule runs
        # only so a node it already covers stays in the table only, as in a compare run; no other finding is output
        try:
            g = g or NetGraph(d, cfg, rmap)
            fs = rule_ctrl_pull(g, rule_open_drain(g) if "OPEN_DRAIN" in en else [])
            res.ctrl_pull, res.coverage["CTRL_PULL"] = ctrl_pull_out(g, fs, status="單板")
            res.ctrl_list = list(getattr(g, "ctrl_pull_list_rows", None) or [])
            res.findings = [f for f in fs if f.rule == "CTRL_PULL_NONE"]
            for f in res.findings:
                f.status = "單板"
            if g.ctrl_pull_error:
                res.warnings.append(f"control-signal PU / PD (CTRL_PULL) skipped ({g.ctrl_pull_error})")
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"control-signal PU / PD (CTRL_PULL) skipped ({type(e).__name__}: {e})")
    if (cfg.get("i2c", {}) or {}).get("enabled", True):
        try:
            decl_path = i2c_declared or files.get("i2c_declared")
            try:
                decl = load_declared(decl_path) if decl_path else []
            except Exception as e:  # noqa: BLE001
                decl = []
                res.warnings.append(f"I2C declared table not read ({type(e).__name__}: {e})")
            if decl_path and not decl:
                res.warnings.append(f"I2C declared table {decl_path} has no rows")
            m, fb = i2c_map(d, cfg, g or NetGraph(d, cfg, rmap), decl)
            m["_findings"] = fb
            m["declared_file"] = str(decl_path or "")
            res.i2c_map = m
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"I2C map skipped ({type(e).__name__}: {e})")
    return res
