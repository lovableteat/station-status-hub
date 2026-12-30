"""Locate text from the netlist on the original schematics, independently of the drawing overlays.

The netlist establishes connectivity. PDF labels are for visual cross-checks only.
This adapter is executed in the same namespace as the other browser/server adapters.
"""


def _de_empty(status='missing', page=None):
    return dict(status=status, page=page, box=[], matched=[], labelBoxes={})


def _de_box(size, rect):
    """AutoCheck uses bottom-left PDF points. The UI uses top-left fractions of the visible page."""
    width, height = size
    x0, y0, x1, y1 = rect
    return [round(max(0., min(1., v)), 7) for v in (x0 / width, 1 - y1 / height, x1 / width, 1 - y0 / height)]


def _de_hits(words, token):
    """Reject a glued pin number when AutoCheck also extracted the shorter label at the same origin."""
    hits = []
    for rect in words.get(token, ()):
        x0, y0, x1, y1 = rect
        if x1 <= x0 or y1 <= y0:
            continue
        if token[-1].isdigit() and any(abs(x0 - t[0]) < .1 and abs(y0 - t[1]) < 1 and t[2] < x1
                                      for t in words.get(token[:-1], ())):
            continue
        # The engine's two tokenizers occasionally return the same lettering a fraction of a point apart.
        if not any(max(abs(v - w) for v, w in zip(rect, previous)) < 1 for previous in hits):
            hits.append(rect)
    return hits


def _de_fragments(words, targets):
    """PageIndex includes bare tokens, so RESET# also has a RESET entry with the very same rectangle."""
    wanted = [(token, rect) for token in words.keys() & targets for rect in words[token]]
    lengths = {rect: 0 for _, rect in wanted}
    for token, boxes in words.items():
        for rect in boxes:
            if rect in lengths:
                lengths[rect] = max(lengths[rect], len(token.strip('(),;:[]')))
    return {(token, rect) for token, rect in wanted if lengths[rect] > len(token)}


def _de_evidence(index, item, proven, refs, fragments):
    ref = item.get('ref')
    sheet = proven.get(item.get('page'))
    pages = refs.get(ref, ())
    if sheet in pages:
        pg = sheet
    elif len(pages) == 1:
        pg = next(iter(pages))
    elif pages:
        return _de_empty('ambiguous')
    else:
        return _de_empty('page', sheet + 1) if sheet is not None else _de_empty()

    words, size = index.words[pg], index.size[pg]
    hits = pages[pg]
    if len(hits) != 1:
        return _de_empty('ambiguous', pg + 1)
    rect = hits[0]
    x, y = (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2
    # Scale the local window with the lettering size and cap it on drawings with large headings.
    radius = min(37 * (rect[3] - rect[1]), .21 * min(size))
    labels = {}
    for net in dict.fromkeys(item.get('nets') or ()):
        if not net or net == ref or net.isdecimal():
            continue
        nearby = []
        for label in words.get(net, ()):
            if (net, label) in fragments[pg]:
                continue
            dx, dy = (label[0] + label[2]) / 2 - x, (label[1] + label[3]) / 2 - y
            if dx * dx + dy * dy <= radius * radius:
                nearby.append((dx * dx + dy * dy, label))
        if nearby:
            labels[net] = _de_box(size, min(nearby)[1])
    return dict(status='nearby' if labels else 'ref', page=pg + 1, box=_de_box(size, rect),
                matched=list(labels), labelBoxes=labels)


def diagram_evidence(pdf_path, requests, sch_pages=None):
    """Return one entry per request, in input order. Page numbers exclude annotated-PDF index pages."""
    if not pdf_path or not requests:
        return [_de_empty() for _ in requests]
    from autocheck.report import pdf_annotate

    try:
        normalized, _ = pdf_annotate.normalize_pdf(pdf_path)
        index = pdf_annotate.recall_index(normalized.getvalue())
        if index is None:  # e.g. a single board without a control-signal overlay
            index = pdf_annotate.PageIndex(normalized)
    except Exception:
        # An encrypted/damaged original must not suppress netlist analysis or another side's evidence.
        return [_de_empty() for _ in requests]
    evidence = {}
    mapping, _ = pdf_annotate.map_pages(index, sch_pages or {}, evidence=evidence)
    proven = {sheet: pg for sheet, pg in mapping.items() if evidence.get(sheet) in ('title', 'sheet')}
    # Don't index all component names or duplicate a page's complete word dictionary in memory.
    refs = {item['ref']: {} for item in requests if item.get('ref')}
    targets = set(refs) | {net for item in requests for net in item.get('nets') or ()}
    fragments = {}
    for pg, words in enumerate(index.words):
        found = refs.keys() & words.keys()
        if not found:
            continue
        fragments[pg] = _de_fragments(words, targets)
        for ref in found:
            hits = [rect for rect in _de_hits(words, ref) if (ref, rect) not in fragments[pg]]
            if hits:
                refs[ref][pg] = hits
    return [_de_evidence(index, item, proven, refs, fragments) for item in requests]
