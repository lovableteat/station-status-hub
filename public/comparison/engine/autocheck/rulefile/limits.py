"""One way to set two numbers against each other (contract D14, dictionary G11; coordinator 2026-12-24): the conditions of a rule, the
value range of a count, "all the same" on a node (D11) and the sentences about them all ask here.

A value that is its limit on paper often is not in binary. "10UF" reads as 10 x 1e-6 = 9.999999999999999e-06, below the 1e-05 of the
rule; five parts of 1 uF add up to one bit less than 5 uF; a pull-up without a load comes out of the nodal solution at 3.3000000000000003 V.
So numbers within REL of each other are the same number: well above what reading, adding and solving a node lose, far below the step between
two values anybody buys or writes. It does not hide the 1 mohm the main program gives a 0 ohm part: with less than 1 kohm behind one, the
two sides differ by more than REL.

Around 0 a relative margin is nothing. There volts take the margin the built-in rules have (checks/voltsrc.py, an absolute 1 nV), and no other
unit takes any: 56 pF is 5.6e-11 F and no noise, and the total of no capacitors is exactly 0.

A count is a whole number and never comes here (D14a).

Whether the nets of a node are one point (D11) is another question and has a margin of its own, NODE (coordinator 2026-12-24, QA N-13). 3.3 V
through 470R, 0R and 470R to ground is 1.6500018 V on one side of the 0 ohm part and 1.6499982 V on the other, 2 ppm apart: taken for two
voltages, a node at half of what the rule asks for was an INFO "cannot be told" instead of the ERROR. NODE lets one 0 ohm part through with
10 ohm or more to ground behind it, and not 22 ohm in front of 10 kohm (0.2 %). It says nothing about a limit: every net of such a node is
compared for itself, with REL (pick)."""
from __future__ import annotations

import math

from ..checks.voltsrc import EPS

REL = 1e-6
NODE = 1e-4
FLOOR = {"V": EPS}


def same(x, y, unit: str, rel: float = REL) -> bool:
    return math.isclose(float(x), float(y), rel_tol=rel, abs_tol=FLOOR.get(unit, 0.0))


def holds(op: str, x, limit, unit: str) -> bool:
    """x against what the rule asks for. The limit itself is in, in all three comparisons a quantity has (D14 has no "more than")."""
    if op == "between":
        return holds("ge", x, limit[0], unit) and holds("le", x, limit[1], unit)
    return same(x, limit, unit) or (x > limit if op == "ge" else x < limit)


def pick(op: str, pairs: list, unit: str, every: bool) -> tuple[bool, int]:
    """The nets of a node that count as one point can still lie on the two sides of a limit. pairs = (value, limit) of every net; returned is
    whether the node meets it, and the net that says so. every (what a rule asks for): all of them have to meet it, the worst one decides, so a
    net past the limit is reported whatever the others say. Not every (the precondition of a rule): one is enough, the best one decides, so the
    rule goes on to what it asks for. By the values alone: the names of the nets, and with them their order, play no part."""
    if op == "between":                                  # both ends of the range, each with its own net; the end that is nearer is the one shown
        (low, i), (high, k) = (pick(end, [(x, y[n]) for x, y in pairs], unit, every) for n, end in enumerate(("ge", "le")))
        nearer = holds("le", pairs[i][0] + pairs[k][0], sum(pairs[i][1]), unit)
        return low and high, i if (high if low != high else nearer) else k

    def how(k: int) -> tuple:
        x, y = pairs[k]
        return holds(op, x, y, unit), x - y if op == "ge" else y - x
    k = (min if every else max)(range(len(pairs)), key=how)
    return how(k)[0], k
