"""Keep voltage evidence that the desktop layout omits from removed or older rails."""
from __future__ import annotations

from functools import wraps


def apply_power_tree_compat() -> None:
    from autocheck.checks.power_tree import V_LABEL
    from autocheck.report import power_tree_diagram as diagram

    if getattr(diagram.layout, "_autocheck_voltage_compat", False):
        return
    original_layout = diagram.layout

    @wraps(original_layout)
    def voltage_layout(pt, pt_a=None, a_label="A", b_label="B", *args, **kwargs):
        boxes = original_layout(pt, pt_a, a_label, b_label, *args, **kwargs)
        for box in boxes:
            removed = box.kind == "removed"
            rail = ((pt_a if removed else pt) or {}).get("rails", {}).get(box.rail)
            if not rail:
                continue
            source = rail.get("vsrc") or ""
            # Older rail data can encode the diode estimate only in its source.
            prefix_only = source == "≈diode" and not rail.get("vapprox")
            if prefix_only:
                rail = {**rail, "vapprox": True}
                if not removed:
                    box.lines[1] = diagram._vline(rail)
            details = []
            if removed:
                if rail.get("v") is not None:
                    details.append(f"{a_label} 電壓: {diagram._vline(rail)}")
                details.extend(diagram._vhover(rail))
            # 0.5.4: a rail in voltage conflict has no source to name; the layout states the conflict itself.
            if source and source != "電壓衝突" and not rail.get("vcands"):
                label = source.lstrip("≈")
                details.append(f"電壓來源: {V_LABEL.get(label, label)}")
                if rail.get("vapprox"):
                    details.append("diode 電壓為估算值，未扣 Vf" if label == "diode" else "電壓為估算值")
            box.hover.extend(line for line in details if line not in box.hover)
        return boxes

    voltage_layout._autocheck_voltage_compat = True
    diagram.layout = voltage_layout


apply_power_tree_compat()
