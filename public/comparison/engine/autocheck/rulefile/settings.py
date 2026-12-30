"""The settings hash of the engine (spec 5.5a): H({"kind":"engine_settings","list":1,"cfg":{...},"rail_map":{...}}).

Only settings that can change a measure or the installed / not installed class of a part go in. The key table of the spec is
NOT final (spec 5.5a, 2026-12-23): it was read off a commit older than v0.5.4 and must be re-read on the final v0.5.5 program
(step 0 of the first batch, done in another thread). Until then the provisional rule of point 6 holds, "more rather than
fewer": the sections net_voltage and bomchk go in whole, and (coordinator, 2026-12-23 15:13, after the key survey
PREP_step0_keys: more keys change the installed class than the spec lists) dnp, parts and ground as well. The two vectors of
the spec were computed before that and no longer apply to a cfg that has other keys in those three sections. When the final table differs from this, LIST_VERSION goes up.

cfg is the effective settings: default file merged with the user's file, and with the profile's own "not installed" list
already merged in (stuffing.with_list), i.e. exactly what the installed-state functions are given."""
from __future__ import annotations

from .jcs import H

LIST_VERSION = 1
WHOLE = ("pin_roles", "net_voltage", "bomchk", "dnp", "parts", "ground")     # all but pin_roles: provisional (5.5a point 6)
KEYS = {
    "pcb_conductor": ("footprint_regex",),
    "netrules": ("series_max_ohm", "resistor_prefixes", "ic_prefixes", "offboard_prefixes", "offboard_refdes_regex"),
    # intentional_nc_net_regex, nc_pin_name_regex, prefix_aliases: not in the spec's table; the voltage resolution reads them
    # (found by the interception test and by the key survey PREP_step0_keys of 2026-12-23)
    "drc": ("dummy_nets", "intentional_nc_net_regex", "nc_pin_name_regex"),
    "power_tree": ("strip_duplicate_pin_suffix", "prefix_aliases"),
}
NESTED = {("bom", "socket"): ("socket_ref_patterns", "match_ratio", "min_pin_ratio", "min_pins", "ignore_net_regex")}


def picked(cfg: dict) -> dict:
    """The part of the effective settings that goes into the hash, at its original nesting. A key that is not in the
    effective settings is not put in (no built-in default is filled in); a section with none of its keys is left out;
    a section taken whole is put in as it is, an empty object too."""
    out: dict = {}
    for s in WHOLE:
        if s in cfg:
            out[s] = cfg[s]
    for s, keys in KEYS.items():
        sec = cfg.get(s)
        sub = {k: sec[k] for k in keys if isinstance(sec, dict) and k in sec}
        if sub:
            out[s] = sub
    for (s, t), keys in NESTED.items():
        sec = cfg.get(s)
        inner = sec.get(t) if isinstance(sec, dict) else None
        sub = {k: inner[k] for k in keys if isinstance(inner, dict) and k in inner}
        if sub:
            out.setdefault(s, {})[t] = sub
    return out


def listed(section: str, key: str | None = None, sub: str | None = None) -> bool:
    """Is this setting on the list? listed("ground", "regex"), listed("bom", "socket", "min_pins"), listed("pin_roles")."""
    if section in WHOLE:
        return True
    if (section, key) in NESTED:
        return sub is None or sub in NESTED[(section, key)]
    return key in KEYS.get(section, ())


def settings_hash(cfg: dict, rail_map: dict) -> str:
    """rail_map: {net name as in the board file: volts}; the note column is not taken; no table = {}."""
    return H({"kind": "engine_settings", "list": LIST_VERSION, "cfg": picked(cfg), "rail_map": rail_map})
