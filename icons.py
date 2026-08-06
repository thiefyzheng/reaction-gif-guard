#!/usr/bin/env python3
"""Generate Reaction GIF Guard icons (pure stdlib, supersampled raster)."""
import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icons')
os.makedirs(OUT, exist_ok=True)

BG = (0.09, 0.09, 0.17, 1.0)      # dark navy
WHITE = (1.0, 1.0, 1.0, 1.0)
RED = (0.91, 0.25, 0.24, 1.0)     # prohibition red

def rounded_rect(x, y, m, r):
    """Inside test for a rounded rectangle in unit coords."""
    if x < m or x > 1 - m or y < m or y > 1 - m:
        return False
    cx = min(max(x, m + r), 1 - m - r)
    cy = min(max(y, m + r), 1 - m - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r

def inside(x, y):
    """Composite shape test; returns RGBA color."""
    if not rounded_rect(x, y, 0.05, 0.16):
        return (0, 0, 0, 0)

    # media circle + play triangle
    cx, cy, cr = 0.5, 0.5, 0.30
    in_media = (x - cx) ** 2 + (y - cy) ** 2 <= cr * cr

    # play triangle
    tx = (x - 0.40) / (0.66 - 0.40)
    if 0 <= tx <= 1:
        y0 = 0.50 - 0.14 * tx   # top edge of triangle
        y1 = 0.50 + 0.14 * tx   # bottom edge
        if y0 <= y <= y1 and in_media:
            return WHITE

    if in_media:
        return WHITE

    # red prohibition slash (band across)
    x1, y1, x2, y2 = 0.20, 0.84, 0.80, 0.16
    dx, dy = x2 - x1, y2 - y1
    t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)
    px, py = x1 + t * dx, y1 + t * dy
    if math.hypot(x - px, y - py) <= 0.075 and 0 <= t <= 1:
        return RED

    return BG

def render(size):
    ss = 4
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r = g = b = a = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    x = (px + (sx + 0.5) / ss) / size
                    y = (py + (sy + 0.5) / ss) / size
                    c = inside(x, y)
                    r += c[0] * c[3]
                    g += c[1] * c[3]
                    b += c[2] * c[3]
                    a += c[3]
            n = ss * ss
            r, g, b, a = r / n, g / n, b / n, a / n
            if a > 0:
                r, g, b = r / a, g / a, b / a
            row += bytes((int(r * 255), int(g * 255), int(b * 255), int(a * 255)))
        rows.append(row)
    return rows

def write_png(path, size, rows):
    raw = b''.join(b'\x00' + row for row in rows)
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)
    print('wrote', path, size, 'x', size)

for size in (16, 32, 48, 96, 128):
    write_png(os.path.join(OUT, 'icon-%d.png' % size), size, render(size))
