"""Independent DC screen. Never use a logic pin's pull-up or a voltage upper bound as its actual voltage."""
import math as _ra_math
import re as _ra_re

from autocheck.checks.passive_cmp import no_witness as _ra_no_witness
from autocheck.config import load_rail_map as _ra_load_map
from autocheck.values import parse_res_loose as _ra_parse_res


# Full names only: labels such as P12V_EN, VR_P12V_FB and P3V3_SB_D2901
# describe signals or intermediate nodes. A rail_map entry always takes precedence.
_ra_rail = _ra_re.compile(
    r"(?:(?:MCU\d+|VCC|VDD|AVDD|DVDD|VDDIO)_)?([+-]?)P?"
    r"(\d{1,3})(?:V(\d{0,4})|[D.](\d{1,4})V)"
    r"(?:_?(?:SB|STBY|STANDBY|AUX|ALW|MAIN|AON|SYS|S[035]|VCC|VDD|VDDIO|AVDD|DVDD))?"
)
_ra_watts = _ra_re.compile(
    r"(?<![\w.+-])(?<!\d/)(\d{1,6}(?:\.\d{1,9})?|\.\d{1,9})\s*(?:/\s*(\d{1,6})\s*)?"
    r"(m?)(?i:W(?:atts?)?)(?=$|[^\w]|(?:01005|0201|0402|0603|0805|1206|1210|2010|2512)\b)"
)
_ra_value = _ra_re.compile(
    r"(?<![\w.+-])(?:\d+(?:\.\d+)?|\.\d+)\s*[mMkKgG]?\s*(?i:ohms?|Ω|R)(?!\w)"
)
_ra_desc = _ra_re.compile(r"\bRES(?:ISTOR)?\.?\s+(\d+(?:\.\d+)?)\s*([RrKkM]?)(?![\w./])", _ra_re.I)


def _ra_voltage(net, rails):
    if net in rails:
        raw = rails[net]
        try:
            v = float(raw[0] if isinstance(raw, (tuple, list)) else raw)
        except (ValueError, TypeError, OverflowError, IndexError):
            return None
        return (v, '電壓表') if _ra_math.isfinite(v) else None
    name = net.upper()
    if name in ('GND', 'PGND', 'AGND', 'DGND', 'VSS'):
        return 0., '接地'
    m = _ra_rail.fullmatch(name)
    if m:
        sign, whole, frac, decimal = m.groups()
        return float(f"{sign}{whole}.{frac or decimal or '0'}"), '電源名稱估算'
    return None


def _ra_normalize(text):
    # OrCAD exports compact strings such as "2.21Kohm1/16W0402".
    return _ra_re.sub(r'(?i)(ohms?|Ω)(?=\d)', r'\1 ', text or '')


def _ra_resistances(text):
    """Explicit units or standard resistor descriptions only. Ignore package sizes and maker codes."""
    values = set()
    for match in _ra_value.finditer(text):
        literal = match[0].rstrip('sS')
        if not _ra_re.fullmatch(r'0\d{3,4}\s*(?:ohm|Ω)', literal, _ra_re.I):
            values.add(_ra_parse_res(literal))
    if not values:
        # CHIP RES 220 F 1/4W, i.e. 220 ohms, not the 1206 footprint.
        for number, unit in _ra_desc.findall(text):
            if number not in ('01005', '0201', '0402', '0603', '0805', '1206', '1210', '2010', '2512'):
                values.add(_ra_parse_res(number + (unit or 'R')))
    if not values and _ra_re.fullmatch(r'\d+(?:\.\d+)?(?:[kKMGmRr]\d*)?(?:\s+\d+(?:\.\d+)?%)?', text.strip()):
        values.add(_ra_parse_res(text))
    return {x for x in values if x is not None and _ra_math.isfinite(x)}


def _ra_single(values):
    return next(iter(values)) if len(values) == 1 else None


def _ra_specs(design, ref):
    """Resolve actual fitted values without borrowing ratings from another SKU or a replaced part."""
    item = (design.bom or {}).get(ref)
    props = {k.strip().lower(): str(v or '') for k, v in design.dsn_props.get(ref, {}).items()}
    changed, excluded = _ra_no_witness(design, ref, 'res')
    bom = _ra_resistances(_ra_normalize(item.desc)) if item else set()
    old = _ra_resistances(_ra_normalize(props.get('description'))) if changed else set()
    sources = []
    if item:
        label = f'BOM 第 {item.row} 列' if item.row else 'BOM'
        sources.append((label, item.desc or ''))
        # Manufacturer codes and remarks are not rating data.
        if item.spec and item.spec != item.remark and (_ra_watts.fullmatch(item.spec.strip()) or _ra_value.search(item.spec)):
            sources.append((label, item.spec))
    if 'netlist' not in excluded:
        sources.append(('網表', design.parts[ref].props.get('VALUE') or design.value(ref) or ''))
    if not changed:
        for field in ('component_name', 'description', 'electric_spe', 'power', 'power rating', 'power_rating',
                      'rated power', 'rated_power', 'value'):
            if props.get(field):
                sources.append(('DSN', props[field]))
    ohms = set()
    ratings = {}
    for label, text in sources:
        text = _ra_normalize(text)
        ohms.update(_ra_resistances(text))
        for number, denominator, milli in _ra_watts.findall(text):
            divisor = int(denominator or '1')
            if divisor and float(number) > 0:
                watts = float(number) / (divisor * (1000 if milli else 1))
                ratings.setdefault(watts, label)
    # If "change to" cannot be tied to a BOM row, an old part's rating does not describe its replacement.
    unverified = not changed and props.get('change to', '').strip().upper() not in ('', 'N/A', 'NA', '-')
    rating = _ra_single(ratings)
    return dict(ohms=_ra_single(ohms) if not unverified else None, rating=rating, source=ratings.get(rating, ''),
                conflict=len(ohms) > 1, ratingConflict=len(ratings) > 1,
                bomOhms=_ra_single(bom), symbolOhms=_ra_single(old), changeTo=changed, unverified=unverified)


def resistor_audit(design, previous=None, rail_map=None):
    """Compute nominal (V1-V2)^2/R on the current design; skipped parts are never counted as safe."""
    rails = rail_map if isinstance(rail_map, dict) else _ra_load_map(rail_map)
    audit = dict(total=0, checked=0, skipped={}, risks=[])
    unresolved = set()
    if design.ni_applies:
        unresolved.update(design.mark_conflict)
        unresolved.update(row['refdes'] for row in design.sku_open)

    def skip(reason):
        audit['skipped'][reason] = audit['skipped'].get(reason, 0) + 1

    for ref in design.parts:
        if not _ra_re.match(r'^P?RS?\d', ref, _ra_re.I):
            continue
        audit['total'] += 1
        if ref in unresolved:
            skip('上件狀態不明')
            continue
        item = (design.bom or {}).get(ref)
        if (not design.stuffed(ref) or (item and item.qty is not None and item.qty <= 0)
                or _ra_re.match(r'^(?:NI|NC|DNP|DNI)[_\s/:-]', design.value(ref) or '', _ra_re.I)):
            skip('未上件')
            continue
        pins = design.pins_of(ref)
        prim = design.prim(ref)
        if len(pins) != 2 or (prim and len(prim.all_pin_numbers()) > 2):
            skip('非雙腳或接線不完整')
            continue
        nets = [design.pin_net[p] for p in pins]
        spec = _ra_specs(design, ref)
        ohms, rating = spec['ohms'], spec['rating']
        if spec['unverified']:
            skip('無法確認更料後的規格')
            continue
        if spec['conflict'] or spec['ratingConflict']:
            skip('阻值或額定功率資料互相矛盾')
            continue
        if not ohms:
            skip('零歐姆' if ohms == 0 else '缺少明確阻值')
            continue
        if not rating:
            skip('缺少額定功率')
            continue
        ends = [_ra_voltage(n, rails) for n in nets]
        if None in ends:
            skip('兩端電壓未能確認')
            continue
        volts = [v for v, _ in ends]
        drop = volts[0] - volts[1]
        watts = drop * drop / ohms
        if not _ra_math.isfinite(watts):
            skip('電壓或阻值超出範圍')
            continue
        audit['checked'] += 1
        if watts <= rating or _ra_math.isclose(watts, rating, rel_tol=1e-12):
            continue
        old = _ra_specs(previous, ref) if previous and ref in previous.parts and previous.stuffed(ref) else {}
        audit['risks'].append(dict(
            ref=ref, page=design.page_of(ref) or None, nets=nets, volts=volts, ohms=ohms, rating=rating,
            watts=watts, source=spec['source'], voltageSource=[label for _, label in ends],
            previousOhms=old.get('ohms'), previousBomOhms=old.get('bomOhms'), previousConflict=bool(old.get('conflict')),
            previousChangeTo=bool(old.get('changeTo')), previousSymbolOhms=old.get('symbolOhms'),
        ))
    audit['risks'].sort(key=lambda x: (-x['watts'] / x['rating'], x['ref']))
    return audit
