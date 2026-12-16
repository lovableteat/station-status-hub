"""Small synthetic Capture streams in a CFB v3 file. No board exports are used."""
import struct


def _string(value):
    data = value.encode('ascii')
    return struct.pack('<H', len(data)) + data + b'\0'


def _compound(library, page, history):
    # Three regular streams of 4096 bytes avoid mini-streams. Directory sectors
    # are 0-1, FAT is sector 2, and the three streams start at sectors 3, 11, 19.
    free, end, fat = 0xffffffff, 0xfffffffe, 0xfffffffd
    header = bytearray(512)
    header[:8] = bytes.fromhex('d0cf11e0a1b11ae1')
    struct.pack_into('<5H', header, 24, 0x3e, 3, 0xfffe, 9, 6)
    struct.pack_into('<9I', header, 40, 0, 1, 0, 0, 4096, end, 0, end, 0)
    struct.pack_into('<109I', header, 76, 2, *([free] * 108))

    def entry(name, kind, *, child=free, left=free, right=free, sector=end, size=0, red=False):
        data = bytearray(128)
        label = (name + '\0').encode('utf-16le')
        data[:len(label)] = label
        struct.pack_into('<HBBIII', data, 64, len(label), kind, int(not red), left, right, child)
        struct.pack_into('<IQ', data, 116, sector, size)
        return data

    directory = b''.join([
        entry('Root Entry', 5, child=2), entry('Library', 2, sector=3, size=4096, red=True),
        entry('Views', 1, right=1, child=3), entry('Design', 1, child=4),
        entry('Pages', 1, child=5), entry('01.Parts', 2, right=6, sector=11, size=4096),
        entry('02.History', 2, sector=19, size=4096, red=True), bytes(128),
    ])
    allocation = [1, end, fat]
    for start in (3, 11, 19):
        allocation.extend([*range(start + 1, start + 8), end])
    allocation.extend([free] * (128 - len(allocation)))
    return header + directory + struct.pack('<128I', *allocation) + library.rjust(4096, b'\xff') + page.ljust(4096, b'\0') + history.ljust(4096, b'\0')


def revision_dsn(new=False, *, parts=True, table=True, extra=()):
    strings = ['']
    def index(value):
        if value not in strings:
            strings.append(value)
        return strings.index(value)

    def obj(kind, ref, props):
        pairs = b''.join(struct.pack('<II', index(k), index(v)) for k, v in props.items())
        body = _string('Shape.Normal') + (b'\x27\xff\xff\xff\xe4\x5c\x39' + bytes(10)) * 8 + _string(ref)
        block = bytes([kind]) + struct.pack('<H', len(props)) + pairs + bytes.fromhex('ffe45c39') + bytes(4) + body
        for _ in range(2):
            block = bytes([kind]) + struct.pack('<II', len(block), 0) + block
        return block

    page = obj(0x41, 'T1', {'Value': 'Frame'})
    if parts:
        page += obj(0x0d, 'R1', {'Part Number': 'Sample-B' if new else 'Sample-A',
                                 'PCB Footprint': 'Shape-B' if new else 'Shape-A'})
        page += obj(0x0d, 'C1', {'Optional': 'NI' if new else '', 'Value': '3u'})
        page += obj(0x0d, 'U1', {'Device': 'Unit', 'Modify_data': 'Later' if new else 'Earlier'})
        page += obj(0x0d, 'TP1' if new else 'R2', {'Component_Name': 'Sample'})
    for ref, props in extra:
        page += obj(0x0d, ref, props)
    library = struct.pack('<I', len(strings)) + b''.join(map(_string, strings)) if table else b''
    return bytes(_compound(library, page, _string('Review component changes')))

