"""Power estimates use only fitted, unambiguous two-terminal resistors and known DC voltages."""
import runpy
import sys
from pathlib import Path

import pytest

ASSETS = Path(__file__).resolve().parents[2] / 'public/comparison'
sys.path.insert(0, str(ASSETS / 'engine'))
from autocheck.model import BomItem, Design, Part, Primitive

resistor_audit = runpy.run_path(str(ASSETS / 'resistor_audit.py'))['resistor_audit']


def board(value='220ohm', desc='RES FILM 220ohm 1/4W 1206', nets=('P12V_STBY', 'P3V3_SB')):
    d = Design(label='sample')
    d.parts['PR12'] = Part('PR12', 'a', [6])
    d.primitives['a'] = Primitive('a', {'1': ['1'], '2': ['2']}, {'VALUE': value})
    for n, net in enumerate(nets, start=1):
        d.pin_net['PR12', str(n)] = net
        d.nets[net] = [('PR12', str(n))]
    if desc is not None:
        d.bom_items = [BomItem('MAIN', desc, '', 1, ['PR12'], row=18)]
        d.bom = {'PR12': d.bom_items[0]}
    return d


@pytest.mark.parametrize('rating', ['1/4W', '250 mW', '0.25 W', '1 / 4 W', '1/4W0402'])
def test_dissipation_detected_with_different_bom_spellings(rating):
    result = resistor_audit(board(desc=f'RES FILM 220ohm{rating} 1%'), board('430R', 'RES 430 F 1/2W'))
    assert result['checked'] == result['total'] == 1
    risk, = result['risks']
    assert (risk['ref'], risk['page'], risk['source']) == ('PR12', 6, 'BOM 第 18 列')
    assert risk['rating'] == 0.25 and risk['ohms'] == 220 and risk['previousOhms'] == 430
    assert risk['volts'] == [12, 3.3] and risk['watts'] == pytest.approx((12 - 3.3) ** 2 / 220)


def test_verified_change_to_prevents_old_symbol_overriding_fitted_bom():
    old = board('430R6F-GP', 'CHIP RES 220 F 1/4W 1206')
    old.primitives['a'].props['PART_NAME'] = old.value('PR12')
    old.dsn_props['PR12'] = {'change to': 'MAIN', 'Description': 'CHIP RES 430 F 1/2W 1206'}
    risk, = resistor_audit(board(), old)['risks']
    assert risk['previousChangeTo'] and risk['previousSymbolOhms'] == 430
    assert risk['previousOhms'] == risk['previousBomOhms'] == 220
    assert len(resistor_audit(old)['risks']) == 1
    old.dsn_props['PR12']['change to'] = 'UNKNOWN'
    assert not resistor_audit(old)['checked']


def test_map_overrides_name_and_dsn_supplies_explicit_rating_on_single_board(tmp_path):
    d = board(desc=None, nets=('P3V3_SB', 'OUTPUT'))
    d.dsn_props['PR12'] = {'Electric_SPE': '0.1W 1206'}
    assert not resistor_audit(d)['checked']
    rails = tmp_path / 'rails.csv'
    rails.write_text('net,voltage,note\nP3V3_SB,5,\nOUTPUT,-1,\n', encoding='utf-8')
    risk, = resistor_audit(d, rail_map=rails)['risks']
    assert risk['source'] == 'DSN' and risk['volts'] == [5, -1]
    assert risk['watts'] == pytest.approx(36 / 220)
    assert not resistor_audit(d, rail_map={'OUTPUT': (float('nan'), 'invalid')})['checked']


@pytest.mark.parametrize('net', ['P12V_GOOD', 'VR_P12V_FB', 'P3V3_SB_D2901', 'P12V_EN', 'P12V_5V'])
def test_signals_do_not_inherit_a_voltage_from_a_similar_rail(net):
    assert not resistor_audit(board(nets=(net, 'GND')))['checked']


def test_unfitted_zero_unknown_conflicting_values_and_exact_limit():
    dnp = board()
    dnp.ni_applies = True
    dnp.ni = {'PR12'}
    for d in [dnp, board('0R', 'RES 0ohm 1/4W'), board('220R', 'RES 220ohm 0402 1%'),
              board('110R', 'RES 220ohm 1/8W'), board(desc='220ohm 1/4W 1/8W'),
              board(nets=('P12V', 'GND', 'P3V3')), board(desc='RES 220 ohm 1/0W')]:
        result = resistor_audit(d)
        assert not result['checked'] and not result['risks'] and sum(result['skipped'].values()) == result['total'] == 1
    exact = resistor_audit(board('100R', 'RES 100 F 1/4W', ('+5V', 'GND')))
    assert exact['checked'] == 1 and not exact['risks']
