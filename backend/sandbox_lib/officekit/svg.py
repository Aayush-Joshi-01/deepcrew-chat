"""Small SVG diagram builders, and SVG -> PNG rendering."""
import math
import re
import textwrap
from xml.sax.saxutils import escape

from .themes import theme as _theme


def _text(x, y, s, size, color, width=18, weight="400"):
    lines = textwrap.wrap(str(s), width)[:4] or [""]
    top = y - (len(lines) - 1) * size * 0.6
    spans = "".join(f'<tspan x="{x}" y="{top + i * size * 1.2:.0f}">{escape(line)}</tspan>' for i, line in enumerate(lines))
    return (
        f'<text font-family="Segoe UI, Arial" font-size="{size}" font-weight="{weight}" fill="#{color}" '
        f'text-anchor="middle" dominant-baseline="middle">{spans}</text>'
    )


def _wrap(w, h, body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>'


def flow(steps, style="slate"):
    """Left-to-right process: flow(["Plan", "Build", "Ship"])."""
    t, n = _theme(style), max(1, len(steps))
    bw, gap = 220, 56
    body = f'<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#{t.accent}"/></marker></defs>'
    for i, s in enumerate(steps):
        x = 10 + i * (bw + gap)
        body += f'<rect x="{x}" y="40" width="{bw}" height="130" rx="16" fill="#{t.surface}" stroke="#{t.accent}" stroke-width="2"/>'
        body += f'<circle cx="{x + bw // 2}" cy="40" r="24" fill="#{t.primary}"/>' + _text(x + bw // 2, 41, i + 1, 22, t.on_primary, weight="700")
        body += _text(x + bw // 2, 112, s, 21, t.ink, 18, "600")
        if i < n - 1:
            body += f'<line x1="{x + bw + 8}" y1="105" x2="{x + bw + gap - 8}" y2="105" stroke="#{t.accent}" stroke-width="4" marker-end="url(#a)"/>'
    return _wrap(20 + n * bw + (n - 1) * gap, 200, body)


def timeline(events, style="slate"):
    """events = [("Q1", "Research"), ("Q2", "Beta"), ...]"""
    t, n = _theme(style), max(1, len(events))
    w = 240 * n
    body = f'<line x1="40" y1="120" x2="{w - 40}" y2="120" stroke="#{t.accent}" stroke-width="5" stroke-linecap="round"/>'
    for i, (when, what) in enumerate(events):
        x = 120 + i * 240
        body += f'<circle cx="{x}" cy="120" r="16" fill="#{t.primary}" stroke="#{t.surface}" stroke-width="6"/>'
        body += _text(x, 64, when, 26, t.primary, 14, "700") + _text(x, 188, what, 19, t.ink, 22)
    return _wrap(w, 250, body)


def cycle(steps, style="slate"):
    """A loop of 3-6 stages."""
    t, n = _theme(style), max(3, len(steps))
    c, r = 320, 220
    body = f'<circle cx="{c}" cy="{c}" r="{r}" fill="none" stroke="#{t.accent}" stroke-width="6" stroke-dasharray="4 14" stroke-linecap="round"/>'
    for i, s in enumerate(steps):
        a = -math.pi / 2 + i * 2 * math.pi / n
        x, y = round(c + r * math.cos(a)), round(c + r * math.sin(a))
        body += f'<circle cx="{x}" cy="{y}" r="80" fill="#{t.surface}" stroke="#{t.primary}" stroke-width="3"/>' + _text(x, y, s, 20, t.ink, 13, "600")
    return _wrap(640, 640, body)


def stats(items, style="slate"):
    """Big-number tiles: stats([("42%", "faster builds"), ("3x", "more leads")])."""
    t, n = _theme(style), max(1, len(items))
    body = ""
    for i, (value, label) in enumerate(items):
        x = 10 + i * 280
        body += f'<rect x="{x}" y="10" width="260" height="200" rx="18" fill="#{t.surface}"/><rect x="{x}" y="10" width="260" height="10" rx="5" fill="#{t.accent}"/>'
        body += _text(x + 130, 95, value, 62, t.primary, 8, "700") + _text(x + 130, 165, label, 20, t.muted, 24)
    return _wrap(280 * n, 220, body)


def size_of(svg_text):
    m = re.search(r'viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)', svg_text)
    if m:
        return float(m.group(1)), float(m.group(2))
    w, h = re.search(r'<svg[^>]*?\swidth="([\d.]+)', svg_text), re.search(r'<svg[^>]*?\sheight="([\d.]+)', svg_text)
    return (float(w.group(1)), float(h.group(1))) if w and h else (1600.0, 900.0)


def to_png(svg_text, width=2000):
    """PNG bytes of an SVG. The SVG must be self-contained (no links to files or web addresses)."""
    import resvg_py

    if re.search(r'(href|src)\s*=\s*["\'](?!#|data:)', svg_text, re.I):
        raise ValueError("SVG must be self-contained: no links to files or web addresses")
    return bytes(resvg_py.svg_to_bytes(svg_string=svg_text, width=width))
