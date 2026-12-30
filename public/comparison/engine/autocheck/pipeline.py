"""Orchestration: inputs -> designs -> checks -> grouping -> Result. No rendering here."""
from __future__ import annotations

import datetime as _dt
from dataclasses import dataclass, field
from pathlib import Path

from . import __version__, livestate, stuffing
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
    live_state: dict = field(default_factory=dict)      # v0.5.2 livestate.py: switch -> {"on", "ok", "why"} for the run snapshot
    other: dict = field(default_factory=dict)           # switch -> {"on", "findings" (grouped)} of the second run with that switch the other way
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
    ds_use: str = ""                                    # ds2rule: DsFacts.summary() of B, '' without a library
    volt_rows: list[dict] = field(default_factory=list)  # v0.5.4 voltage source table on B (checks/voltsrc.source_rows)
    rulefile: dict = field(default_factory=dict)        # v0.6.0: rulefile/bridge.run summary; {} = the compare was given no rule file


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


def unregistered_rules(findings: list, known=()) -> str:
    """D08 guard (2026-12-09): every rule ID a check emits must be in rules_zh.RULES, else the Excel rule sheet, the
    Rule pool and the wording layer do not know it (CAP_NO_RATING lived outside the table for two months).
    Returns a run warning, '' when all are registered. tests/test_rule_registry.py is the static half."""
    from .rules_zh import RULES
    miss = sorted({f.rule for f in findings} - set(RULES) - set(known))       # known: the rules of this compare's rule file
    if not miss:
        return ""
    return ("未登記的規則 ID（不在 rules_zh.RULES，規則清單與 Rule pool 看不到）：" + ", ".join(miss)
            + "。結果照常列出；請回報給維護者。")


def _input_dir(files: dict | None) -> str:
    """Folder of a design's netlist (pstxnet, else any input file); same rule as cli.source_folder."""
    files = {k: v for k, v in (files or {}).items() if v}
    p = files.get("pstxnet") or next(iter(files.values()), None)
    return str(Path(p).parent) if p else ""


def run(a_files: dict[str, Path], b_files: dict[str, Path], a_label: str = "A", b_label: str = "B",
        config: str | Path | None = None, rail_map: str | Path | None = None,
        rail_domain: str | Path | None = None, i2c_declared: str | Path | None = None,
        datasheets_dir: str | Path | None = None, include_power: bool | None = None,
        rule_profile: dict | None = None, pair_test_points: bool | None = None, sku_a: str | None = "auto",
        sku_b: str | None = "auto", sku_how_a: str = "", sku_how_b: str = "", rulefile: str | Path | None = None,
        rulefile_lines: list[str] | None = None, rulefile_skip: bool = False) -> Result:
    """rule_profile: a VALIDATED Rule pool profile (rulepool.load / validate); None = nothing hidden (CLI default).
    The caller has already asked for the confirmation of its coverage gaps (rulepool.unconfirmed).
    sku_a / sku_b: the SKU column of each side: "auto", "" (not specified) or a name; sku_how_*: how an earlier compare came to it.
    rulefile: a v0.6.0 rule file (JSON). None = no rule-file rule runs and nothing of the result differs from a run without the engine.
    rulefile_lines / rulefile_skip (main page only): why it is not the version in use (a fall-back, 這次不帶規則檔), for the first page and
    the stored parameters; nothing is decided by them here."""
    from .rerun import inputs_fp     # Codex 2026-12-11 P2-1: what else this compare reads, taken before it is read (re-run guard)
    from .rulepool import held, held_words, none_if_all_on
    # v0.6.0: what of the rule file nobody has confirmed yet: replacing of built-in rules, words taken out of a built-in list
    rf_hold, rf_words, rule_profile = held(rule_profile), held_words(rule_profile), none_if_all_on(rule_profile)
    extra = {"config": str(config or ""), "rail_map": str(rail_map or ""), "rail_domain": str(rail_domain or ""),
             "i2c_declared": str(i2c_declared or ""), "datasheets_dir": str(datasheets_dir or "")}
    if rulefile:                   # only then: a compare without a rule file keeps the parameters and the fingerprint it always had
        extra["rulefile"] = str(rulefile)
    extra.update(**({"rulefile_lines": list(rulefile_lines)} if rulefile_lines else {}), **({"rulefile_skip": True} if rulefile_skip else {}))
    fp0 = inputs_fp(extra)
    cfg = load_config(config)
    if rule_profile is not None:          # owner 2026-12-10: the profile carries the compare switches (Rule pool page)
        from . import rulepool as _rpo
        _o = _rpo.options_of(rule_profile)
        include_power = _o["include_power"] if include_power is None else include_power
        pair_test_points = _o["pair_test_points"] if pair_test_points is None else pair_test_points
        cfg["rule_pool"] = dict(cfg.get("rule_pool") or {}, protected_power_scope=_o["protected_power_scope"])
        if not _o["gp_keep_warn"]:     # owner 2026-12-11 design D+: switch OFF = -GP symbol changes graded, most go INFO
            cfg["gp_suffix"] = dict(cfg.get("gp_suffix") or {}, enabled=True)
        if not _o["pc_decouple"]:      # owner 2026-12-15 DC02 (default on, also without a profile)
            cfg["netrules"] = dict(cfg.get("netrules") or {}, decouple_pc=False)
        if _o["i2c_speed_khz"] != _rpo.OPTIONS_DEFAULT["i2c_speed_khz"]:      # the profile's bus speed for the rise-time budget
            _i2c = dict(cfg.get("i2c") or {})
            cfg["i2c"] = dict(_i2c, rise=dict(_i2c.get("rise") or {}, speed_khz=_o["i2c_speed_khz"]))
        cfg = stuffing.with_list(cfg, _o["not_populated"])     # owner 2026-12-15: the profile may bring its own "not installed" list
    stuffing.spec(cfg)             # refused with the reason before anything is read
    if include_power is not None:  # UI checkbox / CLI --include-power (overrides config compare.power_parts.include)
        cfg["compare"] = dict(cfg.get("compare") or {})
        cfg["compare"]["power_parts"] = dict(cfg["compare"].get("power_parts") or {}, include=bool(include_power))
    include_power = bool(((cfg.get("compare") or {}).get("power_parts") or {}).get("include", False))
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
    # v0.6.0 stage C: the rule file is read here, once, so that its tune entries change the lists the built-in rules read below.
    # Only a compare that was given a rule file comes here; a file that is not loaded leaves cfg as it is.
    rf_open, rf_early = None, ""
    if rulefile:
        try:
            from .rulefile import bridge as _rfb0
            rf_open = _rfb0.prepare(rulefile, cfg, load_config(None), rf_words)
            cfg = rf_open.cfg
        except Exception as e:  # noqa: BLE001
            rf_early = f"{type(e).__name__}: {e}"
    a, wa = build_design(a_label, a_files, cfg, sku_a, sku_how_a)
    b, wb = build_design(b_label, b_files, cfg, sku_b, sku_how_b)
    resolve_bom_tokens(a, cfg)   # BOM "FOR J2" style entries -> netlist RefDes (no-op for plain BOMs)
    resolve_bom_tokens(b, cfg)

    dstats: dict = {}
    # v0.5.2: parts whose install marks contradict each other are looked at both ways, every rule keeps its worst case
    # (stuffing.worst; on a board without such a part each call is the plain check)
    worst = stuffing.worst
    findings = worst((a, b), diff_designs(a, b, cfg, dstats, rmap), lambda: diff_designs(a, b, cfg, {}, rmap))
    # v0.5.2: the -GP and PC capacitor switches act at once on the review page, so both states are worked out here (livestate.py)
    live_state = {sw: {"on": on, "ok": False, "why": ""} for sw, on in livestate.states(cfg).items()}
    other: dict[str, list] = {}

    def _other(sw: str, base: list, again) -> None:
        """again(config with the switch the other way) = the same checks a second time. Any failure: that switch is not live for this run."""
        try:
            other[sw] = livestate.pick(sw, base, again(livestate.other_cfg(cfg, sw)))
            live_state[sw]["ok"] = True
        except Exception as e:  # noqa: BLE001
            live_state[sw]["why"] = str(e) if isinstance(e, livestate.Strayed) else f"{type(e).__name__}: {e}"
            other_warn.append(f"{livestate.NAME[sw]} 的另一種設定沒有算出來（{live_state[sw]['why']}）：審查頁切這個開關要重新比對才會生效，其他結果不受影響。")
    other_warn: list[str] = []
    _other("gp", findings, lambda c: worst((a, b), diff_designs(a, b, c, {}, rmap), lambda: diff_designs(a, b, c, {}, rmap)))
    # single-design checks on B, tagged NEW / EXISTING against the same checks on A
    cap_b, rows, todo = _caps(b, cfg, rmap)
    try:                                                   # v0.5.4: the voltage source table (no finding comes from it)
        from .checks.voltsrc import source_rows
        vrows = source_rows(b, cfg, rmap)
    except Exception as e:  # noqa: BLE001
        vrows = [{"net": "", "unknown_reason": f"voltage source table skipped ({type(e).__name__}: {e})"}]
    cap_a, rows_a, _ = _caps(a, cfg, rmap)
    every = stuffing.tried_all((a, b))
    bchk_b = bom_checks(b, cfg) + stuffing.conflict_findings(b, cfg, every)
    bchk_a = bom_checks(a, cfg) + stuffing.conflict_findings(a, cfg, every)
    drc_b, drc_a = worst((b,), drc(b, cfg), lambda: drc(b, cfg)), worst((a,), drc(a, cfg), lambda: drc(a, cfg))
    findings += tag_new(drc_b + bchk_b + cap_b, drc_a + bchk_a + cap_a)
    try:                                                   # root-cause NET_SHORTED / PIN_ISOLATED (2026-10-22)
        _before = list(findings)
        findings += worst((a, b), short_open(a, b, cfg, prior=findings, rail_map=rmap),
                          lambda: short_open(a, b, cfg, prior=list(_before), rail_map=rmap))
    except Exception as e:  # noqa: BLE001
        short_err = f"short / open check skipped ({type(e).__name__}: {e})"
    else:
        short_err = ""
    # netlist rules from pin names (A1 / A2 / A3) and the B1 power tree. A failure here must not cost the
    # report of everything else: it becomes a warning.
    extra_warn: list[str] = [short_err] if short_err else []
    ds_use = ""
    extra_warn += other_warn
    extra_warn += list(cfg.get("_config_notes") or [])        # v0.5.4: a custom file the new defaults read differently
    other_warn = extra_warn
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
                              f"{', '.join(cf[:20])}{' 等' if len(cf) > 20 else ''}。每顆各列一筆「資料來源不一致」（電源件列 INFO），"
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
        new_rules = worst((b,), netrules(b, cfg, domains=doms, graph=gb),
                          lambda: netrules(b, cfg, domains=doms, graph=NetGraph(b, cfg, rmap)))
        try:
            ga = NetGraph(a, cfg, rmap)
            old_rules = worst((a,), netrules(a, cfg, domains=doms, graph=ga),
                              lambda: netrules(a, cfg, domains=doms, graph=NetGraph(a, cfg, rmap)))
        except Exception as e:  # noqa: BLE001
            old_rules = []
            extra_warn.append(f"netlist rules on {a.label} failed, every {b.label} rule finding shown as NEW "
                              f"({type(e).__name__}: {e})")
        findings += tag_new(new_rules, old_rules)

        def _rules2(c: dict) -> list:
            one = lambda d: worst((d,), netrules(d, c, domains=doms, graph=NetGraph(d, c, rmap)),  # noqa: E731
                                  lambda: netrules(d, c, domains=doms, graph=NetGraph(d, c, rmap)))
            return tag_new(one(b), one(a) if ga else [])
        _other("pc", new_rules, _rules2)
        from .checks.capv import sku_rails
        findings += tag_new(sku_rails(b, cfg, rmap, gb), sku_rails(a, cfg, rmap, ga) if ga else [])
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
        extra_warn += gb.ds.warnings()                         # ds2rule: library matches that were refused, and why
        ds_use = gb.ds.summary() if gb.ds.parts else ""
        ptree = power_tree(b, cfg, gb)
        extra_warn += ptree.get("warnings", [])
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"netlist rules / power tree skipped ({type(e).__name__}: {e})")
    # v0.6.0 rule file (second batch, stage A): only when the compare was given one. After the built-in net rules, before the part
    # coverage verdicts, the power / TP / Coupon switches and the Rule pool, so its findings take the same way as every other.
    rf_sum: dict = {}
    extra_warn += list(rulefile_lines or [])
    if rulefile:
        try:
            from .rulefile import bridge as _rfb
            if rf_early:
                raise RuntimeError(rf_early)
            rf_find, rf_sum, rf_lines = _rfb.run(rulefile, a, b, cfg, rmap, rf_open)
            findings += rf_find
            extra_warn += rf_lines
        except Exception as e:  # noqa: BLE001
            rf_sum = {"file": {"path": str(rulefile), "loaded": False, "error": {"code": "", "where": "", "reason": f"{type(e).__name__}: {e}"}}}
            did = rf_open.tune if rf_open is not None else []           # applied before the built-in rules ran, so it stands: say it
            if did:
                rf_sum["builtin"] = {"tune": did, "exceptions": [], "replaces": []}
            extra_warn.append(f"規則檔沒有執行（{type(e).__name__}: {e}）：這次比對沒有規則檔的結果，內建規則"
                              + ("照常執行，只有它的微調在這之前已經生效。" if did else "不受影響。"))
            extra_warn += _rfb.host.tune_lines(did)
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
            fb = worst((b,), fb, lambda: i2c_map(b, cfg, NetGraph(b, cfg, rmap), decl)[1])
            try:
                i2ca, fa = i2c_map(a, cfg, ga or NetGraph(a, cfg, rmap))
                fa = worst((a,), fa, lambda: i2c_map(a, cfg, NetGraph(a, cfg, rmap))[1])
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
        if gate:
            for fs in other.values():
                _cov.mark_unknown(fs, _cov.verdicts(fs, a, b, cov_a, cov_b, resolve_voltages(b, cfg, rmap, legacy=True)[0],
                                                    (i2cb or {}).get("devices")))
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"part coverage check skipped ({type(e).__name__}: {e})")
    from . import rulepool as _rp
    shipped = load_config(None) if config else cfg
    extra_warn.extend(_rp.check_power_cfg(cfg, shipped))
    # owner 2026-12-11 (Coupon switch design v2): the TP switch hides no findings here. TP and Coupon OFF = review rows wholly on
    # test points / coupons are taken out in cli.write_outputs, after the rows are expanded (autocheck/downgrade.py). Here only
    # the coupon recognition (needs both designs and their BOMs) and its run warnings; the sets go to the run snapshot.
    # Power (owner 2026-12-16): the same way since v0.5.2; until then its findings were left out here. The block is this run's power-part
    # test: groups and root causes below never mix power rows with others, whatever the switch says.
    from . import downgrade as _dg
    _ro = _rp.options_of(rule_profile)
    _pblock = _dg.power_block(cfg, shipped, include_power, _ro["power_part_review"], _ro["power_net_review"])
    _pw = _dg.Power(_pblock, _rp.PROTECTED_RULES)
    _is_power = lambda f: _pw.only(f.rule, scope_refs(f)) and not _dg.kept(f)  # noqa: E731
    _to_info = lambda f: _pw(f.rule, scope_refs(f)) and not _dg.kept(f)  # noqa: E731
    try:
        _cblock, _cwarn = _dg.coupon_block(a, b, cfg, _ro["tp_review"], _ro["coupon_review"])
        extra_warn.extend(_cwarn)
        coverage["DOWNGRADE"] = {"coupon": _cblock, "tp_review": _ro["tp_review"], "coupon_review": _ro["coupon_review"]}
    except Exception as e:  # noqa: BLE001
        extra_warn.append(f"Coupon recognition skipped ({type(e).__name__}: {e}); no row is downgraded for Coupon this time")
        coverage["DOWNGRADE"] = {"coupon": None, "tp_review": _ro["tp_review"], "coupon_review": _ro["coupon_review"]}
    coverage["DOWNGRADE"]["power"] = _pblock
    if rf_open is not None:           # v0.6.0 stage C: exceptions and replaces of the rule file, on the finished list
        try:
            from .rulefile import bridge as _rfb1
            # a rule of the file the profile turns off supersedes nothing (QA 2026-12-23 P1-2: old and new were both gone)
            _rf_off = {r for r in (rule_profile or {}).get("disabled_rule_ids") or [] if _rp.is_usr(r)}
            findings, _rf_more = _rfb1.settle(rf_open, findings, b, _rf_off, hold=rf_hold)
            extra_warn.extend(_rf_more)
            for _sw in list(other):       # the other position of a live switch: the same exceptions and replaces, said once
                other[_sw] = _rfb1.settle(rf_open, other[_sw], b, _rf_off, quiet=True, hold=rf_hold)[0]
        except Exception as e:  # noqa: BLE001
            extra_warn.append(f"規則檔的例外與取代沒有套用（{type(e).__name__}: {e}）：內建規則的結果全部照原樣列出。")
    # owner 2026-12-10: kept for the review page's live filter. Taken AFTER the rule file settled (QA 2026-12-23 P1-3): a finding a
    # rule of the file supersedes is in neither list, so the review page and the Excel show the same rows.
    # The superseded ones ride along marked (host.set_aside): held, so in no output file; the page hides them while the new rule is
    # listed and brings them back when the new rule is turned off there (re-check 2026-12-23 N-1).
    _pre_filter = list(findings) + (list(rf_open.aside) if rf_open is not None else [])
    if rule_profile is not None:      # Rule pool: finding-layer filter, before grouping
        n_before = len(findings)
        _by_rule0 = {}
        for f in findings:
            _by_rule0[f.rule] = _by_rule0.get(f.rule, 0) + 1
        findings, rp_hidden = _rp.apply(findings, rule_profile)
        rp_sum = _rp.summary(cfg_file, rule_profile, rp_hidden, bool(cx.get("active")), rf_sum.get("catalog"))
        rp_sum["findings_before"], rp_sum["findings_hidden"] = n_before, n_before - len(findings)
        _by_rule1 = {r: n - rp_hidden.get(r, 0) for r, n in _by_rule0.items()}
        _fb = _rp.force_block(cfg_file, rule_profile, _by_rule0, _by_rule1, force_sha) if rule_profile.get("force_on") else None
        if _fb:
            rp_sum["force_on"] = _fb
        coverage["RULE_POOL"] = rp_sum
        extra_warn.extend(_rp.run_lines(rp_sum, rulefile=((rf_sum.get("file") or {}).get("loaded") or None) if rulefile else False,
                                        ran={r["id"] for r in rf_sum.get("rules") or []}))
    reviewed = [f for f in findings if not _to_info(f)]      # what the counts below speak about: power parts ask for no reply
    n_unk = sum(1 for f in reviewed if id(f) in locals().get("unk_ids", ()))
    if n_unk:                                   # counted before grouping
        extra_warn.append(f"輸入不完整：{n_unk} 筆結果（分組前）" + (
            "已改列「無法判定」，不計入 ERROR / WARN。" if coverage["INPUT"]["applied"] else
            "受影響，依規格應列「無法判定」；目前版本只提示，清單與統計尚未分開。"))
    reg_note = unregistered_rules(findings, [r["id"] for r in rf_sum.get("rules") or []])
    if reg_note:
        extra_warn.append(reg_note)
    for f in findings:
        if f.category in ("PART", "BOM", "CONN"):
            f.status = "CHANGE"
    overview = page_overview(reviewed, rows, b)
    if coverage.get("INPUT_NOTES"):
        from .checks import input_notes as _in
        _in.add_option(coverage["INPUT_NOTES"], reviewed)
    _kept_ids = {id(f) for f in findings}
    held = [f for f in _pre_filter if id(f) not in _kept_ids]
    for f in held:
        if f.category in ("PART", "BOM", "CONN"):
            f.status = "CHANGE"
    try:
        held = sort_findings(group_findings(held, a, b, _is_power)) if held else []
    except Exception as e:  # noqa: BLE001
        held = []
        extra_warn.append(f"live filter data skipped ({type(e).__name__}: {e})")
    for sw in list(other):                      # grouped like the rows above: a rule is listed or held as a whole, so its groups are the same
        try:
            for f in other[sw]:
                if f.category in ("PART", "BOM", "CONN"):
                    f.status = "CHANGE"
            other[sw] = {"on": not live_state[sw]["on"], "findings": sort_findings(group_findings(other[sw], a, b, _is_power))}
        except Exception as e:  # noqa: BLE001
            del other[sw]
            live_state[sw].update(ok=False, why=f"{type(e).__name__}: {e}")
            extra_warn.append(f"{livestate.NAME[sw]} 的另一種設定沒有存下來（{type(e).__name__}: {e}）：審查頁切這個開關要重新比對才會生效。")
    if dstats.get("gp_suffix") is not None:     # owner 2026-12-11 design D+: run line + change log (display / record only)
        try:
            from .checks import gp_suffix as _gp
            coverage["GP_SUFFIX"] = _gp.run_record(dstats["gp_suffix"], findings, lambda fs, x, y: group_findings(fs, x, y, _is_power), a, b)
            extra_warn.append(coverage["GP_SUFFIX"]["line"])
        except Exception as e:  # noqa: BLE001
            extra_warn.append(f"-GP summary skipped ({type(e).__name__}: {e})")
    findings = group_findings(findings, a, b, _is_power)
    cross_reference([f for f in findings if not _is_power(f)])
    cross_reference([f for f in findings if _is_power(f)])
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
    return Result(a=a, b=b, cfg=cfg, findings=sort_findings(findings), cap_rows=rows, rail_todo=todo, ds_use=ds_use,
                  warnings=wa + wb + extra_warn, power_tree=ptree, power_tree_a=ptree_a, rail_domain=drows,
                  i2c_map=i2cb, i2c_map_a=i2ca, coverage=coverage, held=held, live_state=live_state, other=other, bom_compare=bomcmp, bom_specs=bomspecs, bom_check=g0, input_issues=input_issues(a) + input_issues(b), overview=overview,
                  folders=folders, files={"a": dict(a_files), "b": dict(b_files)}, ctrl_pull=ctrl_rows, manifest=man0,
                  volt_rows=vrows, rulefile=rf_sum,
                  compare_params={"a_files": {k: str(v) for k, v in a_files.items()},
                                  "b_files": {k: str(v) for k, v in b_files.items()}, "a_label": a_label, "b_label": b_label,
                                  "sku_a": a.sku, "sku_b": b.sku, "sku_how_a": a.sku_how, "sku_how_b": b.sku_how,
                                  **extra, "inputs_fp": fp0})


def _caps(d: Design, cfg: dict, rmap: dict) -> tuple[list, list, list]:
    """cap_check(); a capacitor whose install marks contradict each other is the part being checked: its table row counts it as installed."""
    found, rows, todo = cap_check(d, cfg, rmap)
    if d.ni_applies and d.mark_conflict:
        found = stuffing.worst((d,), found, lambda: cap_check(d, cfg, rmap)[0])
        with stuffing.all_on(d):
            _f, rows, todo = cap_check(d, cfg, rmap)
    return found, rows, todo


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
               datasheets_dir: str | Path | None = None, sku: str | None = "auto") -> SingleResult:
    """Power tree + I2C map of ONE design: same build_design / NetGraph / power_tree / i2c_map calls as run(), none of
    the checks, so a board without a partner (CRB, a third board) can be drawn. No rail_domain (A3 only). The I2C
    declared csv defaults to the one found in this board's folder (run() only looks in B's)."""
    cfg = load_config(config)
    if datasheets_dir:
        cfg.setdefault("i2c", {})
        cfg["i2c"] = dict(cfg["i2c"] or {}, datasheets_dir=str(Path(datasheets_dir)))
    rmap = load_rail_map(rail_map)
    d, warn = build_design(label, files, cfg, sku)
    resolve_bom_tokens(d, cfg)
    res = SingleResult(design=d, cfg=cfg, warnings=list(warn), input_issues=input_issues(d), files=dict(files))
    if d.ni_applies and stuffing.in_use(d.sku_cols):       # the drawings show what is built: say which SKU they show
        res.warnings.append(f"{label}：上件組合 {d.sku}（{stuffing.HOW[d.sku_how]}）。" if d.sku else
                            f"{label}：有 {'、'.join(stuffing.in_use(d.sku_cols))} 標了不上件的零件，但沒有指定 SKU，圖上的零件全部當成上件。"
                            "要看某一個 SKU，請用指令列 autocheck diagram --sku。")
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
            g = g or NetGraph(d, cfg, rmap)
            res.warnings += g.ds.warnings()
            m, fb = i2c_map(d, cfg, g, decl)
            m["_findings"] = fb
            m["declared_file"] = str(decl_path or "")
            res.i2c_map = m
        except Exception as e:  # noqa: BLE001
            res.warnings.append(f"I2C map skipped ({type(e).__name__}: {e})")
    return res
