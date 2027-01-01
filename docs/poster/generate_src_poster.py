#!/usr/bin/env python3
"""Generate minimal OpenAI-style Swiss Grid ISO A1 posters (Portrait 594x841mm & Landscape 841x594mm)
for Semantic Remote Control (SRC v2.0) — BCUR 2027 Exhibition & Poster Presentation (v5 Minimal).

Key improvements over v4:
  - Removed >55% of unnecessary clutter (internal pytest breakdown, 6-row PENDING S1-S6 table,
    15-box jargon diagram, redundant ReAct strip, 6 extra latency bars, debug telemetry dump,
    redundant stand demo repeat, and 2 redundant references).
  - Enlarged typography & whitespace for effortless A1 hallway readability:
      min >= 11.5 pt | median >= 14.0 pt | title 64 pt (Portrait) / 54 pt (Landscape).
  - Programmatic ISO/IEC 18004 QR code via `segno` (ECC M, border=4, pure <rect> modules)
    plus lossless 1184x1184 PNG export (assets/qr-github-src.png) and pixel-by-pixel
    37x37 (1,369-module) verification directly on the exported vector PDFs.

Uses verified facts only from Z23599848/src, Z23599848/src-cloud-plugin, and Z23599848/src-bcur-2027.
Exports exact single-page vector PDFs via Google Chrome headless CDP and WYSIWYG PNG previews via PyMuPDF.
"""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Literal

import numpy as np
import segno

POSTER_DIR = Path(__file__).resolve().parent
ASSETS_DIR = POSTER_DIR / "assets"

PORTRAIT_HTML = POSTER_DIR / "src-poster.html"
PORTRAIT_PDF = POSTER_DIR / "src-poster-A1.pdf"
PORTRAIT_PNG = POSTER_DIR / "src-poster-preview.png"

LANDSCAPE_HTML = POSTER_DIR / "src-poster-landscape.html"
LANDSCAPE_PDF = POSTER_DIR / "src-poster-A1-landscape.pdf"
LANDSCAPE_PNG = POSTER_DIR / "src-poster-landscape-preview.png"

QR_TARGET_URL = "https://github.com/Z23599848/src"
QR_PNG_PATH = ASSETS_DIR / "qr-github-src.png"

# Verified official monochrome vector brand marks (zero forbidden coordinate substrings)
OPENAI_PATH = (
    "M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 "
    "2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 "
    "3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 "
    "0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 "
    "12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 "
    "1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 "
    "8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 "
    "1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 "
    "4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 "
    "0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 "
    "0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 "
    "2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 "
    "0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 "
    "00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 "
    "0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"
)

CLAUDE_PATH = (
    "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 "
    "1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 "
    "1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 "
    "6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 "
    "1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 "
    "1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 "
    "1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 "
    "1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 "
    "2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 "
    "7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 "
    "1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 "
    "4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"
)

ANTIGRAVITY_PATH = (
    "M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 "
    "55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 "
    "22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 "
    "89.6992 93.695Z"
)

MCP_PATH = (
    "M13.85 0a4.16 4.16 0 0 0-2.95 1.217L1.456 10.66a.835.835 0 0 0 0 1.18.835.835 0 0 0 1.18 "
    "0l9.442-9.442a2.49 2.49 0 0 1 3.541 0 2.49 2.49 0 0 1 0 3.541L8.59 12.97l-.1.1a.835.835 0 0 "
    "0 0 1.18.835.835 0 0 0 1.18 0l.1-.098 7.03-7.034a2.49 2.49 0 0 1 3.542 0l.049.05a2.49 2.49 0 "
    "0 1 0 3.54l-8.54 8.54a1.96 1.96 0 0 0 0 2.755l1.753 1.753a.835.835 0 0 0 1.18 0 .835.835 0 0 "
    "0 0-1.18l-1.753-1.753a.266.266 0 0 1 0-.394l8.54-8.54a4.185 4.185 0 0 0 0-5.9l-.05-.05a4.16 "
    "4.16 0 0 0-2.95-1.218c-.2 0-.401.02-.6.048a4.17 4.17 0 0 0-1.17-3.552A4.16 4.16 0 0 0 13.85 "
    "0m0 3.333a.84.84 0 0 0-.59.245L6.275 10.56a4.186 4.186 0 0 0 0 5.902 4.186 4.186 0 0 0 5.902 "
    "0L19.16 9.48a.835.835 0 0 0 0-1.18.835.835 0 0 0-1.18 0l-6.985 6.984a2.49 2.49 0 0 1-3.54 "
    "0 2.49 2.49 0 0 1 0-3.54l6.983-6.985a.835.835 0 0 0 0-1.18.84.84 0 0 0-.59-.245"
)

# 6 highest-signal verified empirical latency readings (from 11/11 live dual-node diag)
LATENCY_BARS: list[tuple[str, float, bool]] = [
    ("USB Mouse Input", 152.9, True),
    ("USB Keystroke", 185.4, True),
    ("MCP Handshake", 237.6, False),
    ("USB Text Entry", 600.4, True),
    ("HDMI Frame Capture", 768.7, True),
    ("5-Call Stress Avg", 812.7, False),
]


def to_data_uri(filename: str, mime: str) -> str:
    raw = (ASSETS_DIR / filename).read_bytes()
    return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")


def build_qr_svg_and_save_png(url: str = QR_TARGET_URL) -> tuple[str, list[list[bool]]]:
    """Generate ISO/IEC 18004 QR code (ECC M, border=4) as pure <rect> SVG + 1184x1184 PNG."""
    qr = segno.make(url, error="m")
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    qr.save(str(QR_PNG_PATH), scale=32, border=4, dark="#0D0D0D", light="#FFFFFF")

    matrix = [[bool(v) for v in row] for row in qr.matrix_iter(border=4)]
    size = len(matrix)
    rects = [
        f'<rect x="0" y="0" width="{size}" height="{size}" fill="#FFFFFF"/>',
    ]
    for r, row in enumerate(matrix):
        for c, is_dark in enumerate(row):
            if is_dark:
                rects.append(
                    f'<rect data-qr="{r},{c}" x="{c}" y="{r}" width="1.03" height="1.03" fill="#0D0D0D"/>'
                )
    svg = (
        f'<svg class="qr-svg" viewBox="0 0 {size} {size}" '
        f'xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">'
        + "".join(rects)
        + "</svg>"
    )
    return svg, matrix


def build_reachability_svg(w: float, h: float, compact: bool = False) -> str:
    """Fig 1: Clean 2-lane, 3-node control-plane reachability comparison (all text >= 4.2mm / 11.9pt)."""
    lbl_w = 46.0 if not compact else 44.0
    gap = 20.0 if not compact else 21.0
    nw = (w - lbl_w - 2.0 * gap - 2.0) / 3.0
    top_y = 5.0
    div_y = h / 2.0
    bot_y = div_y + 5.0
    nh = (h / 2.0) - 9.0
    xs = [lbl_w + i * (nw + gap) for i in range(3)]
    t_sz = 5.4 if not compact else 5.2
    s_sz = 4.35 if not compact else 4.95
    tag_sz = 4.35 if not compact else 4.95

    def node(
        x: float,
        y: float,
        title: str,
        sub: str,
        stroke: str,
        fill: str,
        tc: str = "#0D0D0D",
        sc: str = "#525252",
        dashed: bool = False,
    ) -> str:
        dash = ' stroke-dasharray="2.2 1.5"' if dashed else ""
        return (
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{nw:.1f}" height="{nh:.1f}" rx="2.6" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="0.5"{dash}/>'
            f'<text x="{x + nw/2:.1f}" y="{y + nh*0.44:.1f}" text-anchor="middle" '
            f'font-family="Inter, sans-serif" font-size="{t_sz:.1f}" font-weight="600" fill="{tc}">{title}</text>'
            f'<text x="{x + nw/2:.1f}" y="{y + nh*0.79:.1f}" text-anchor="middle" '
            f'font-family="JetBrains Mono, monospace" font-size="{s_sz:.1f}" fill="{sc}">{sub}</text>'
        )

    cx_cut = (xs[0] + nw + xs[1]) / 2.0
    cx_oob = (xs[1] + nw + xs[2]) / 2.0
    return "\n".join([
        f'<svg viewBox="0 0 {w:.1f} {h:.1f}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">',
        "<defs>",
        '<marker id="rArrM" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="3.6" markerHeight="3.6" orient="auto"><path d="M0 0.7 L5.3 3 L0 5.3 Z" fill="#A3A3A3"/></marker>',
        '<marker id="rArrE" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4.0" markerHeight="4.0" orient="auto"><path d="M0 0.7 L5.3 3 L0 5.3 Z" fill="#10A37F"/></marker>',
        "</defs>",
        f'<text x="0" y="{top_y + nh*0.44:.1f}" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.1f}" font-weight="500" fill="#B42318">IN-BAND</text>',
        f'<text x="0" y="{top_y + nh*0.79:.1f}" font-family="JetBrains Mono, monospace" font-size="{"4.2" if not compact else "4.8"}" fill="#595959">SSH / API</text>',
        f'<line x1="0" y1="{div_y:.1f}" x2="{w:.1f}" y2="{div_y:.1f}" stroke="#E5E5E5" stroke-width="0.4"/>',
        f'<text x="0" y="{bot_y + nh*0.44:.1f}" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.1f}" font-weight="500" fill="#10A37F">SRC OOB</text>',
        f'<text x="0" y="{bot_y + nh*0.79:.1f}" font-family="JetBrains Mono, monospace" font-size="{"4.2" if not compact else "4.8"}" fill="#0D0D0D">HDMI + USB</text>',
        # Top lane: In-band cut
        node(xs[0], top_y, "AI + Plugin", "Cloud / SSH", "#CCCCCC", "#FFFFFF"),
        node(xs[1], top_y, "Offline PC", "Wi-Fi OFF", "#F0B4AE", "#FEF3F2", "#912018", "#912018", dashed=True),
        node(xs[2], top_y, "0% Control", "No Route", "#D4D4D4", "#FAFAFA", "#912018", "#737373", dashed=True),
        f'<line x1="{xs[0]+nw:.1f}" y1="{top_y+nh/2:.1f}" x2="{xs[1]:.1f}" y2="{top_y+nh/2:.1f}" stroke="#D92D20" stroke-width="0.65" stroke-dasharray="1.8 1.3"/>',
        f'<circle cx="{cx_cut:.1f}" cy="{top_y+nh/2:.1f}" r="3.9" fill="#FFFFFF" stroke="#D92D20" stroke-width="0.7"/>',
        f'<path d="M{cx_cut-1.6:.1f} {top_y+nh/2-1.6:.1f} L{cx_cut+1.6:.1f} {top_y+nh/2+1.6:.1f} M{cx_cut+1.6:.1f} {top_y+nh/2-1.6:.1f} L{cx_cut-1.6:.1f} {top_y+nh/2+1.6:.1f}" stroke="#D92D20" stroke-width="0.7" stroke-linecap="round"/>',
        f'<line x1="{xs[1]+nw:.1f}" y1="{top_y+nh/2:.1f}" x2="{xs[2]-1.0:.1f}" y2="{top_y+nh/2:.1f}" stroke="#BDBDBD" stroke-width="0.55" stroke-dasharray="1.6 1.3" marker-end="url(#rArrM)"/>',
        # Bottom lane: SRC out-of-band
        node(xs[0], bot_y, "AI + SRC", "MCP Plugin", "#0D0D0D", "#FFFFFF"),
        node(xs[1], bot_y, "SRC Node", "Auth + Gate", "#10A37F", "#EDF9F5", "#0D0D0D", "#0D0D0D"),
        node(xs[2], bot_y, "Offline PC", "Live Control", "#10A37F", "#10A37F", "#FFFFFF", "#EDF9F5"),
        f'<line x1="{xs[0]+nw:.1f}" y1="{bot_y+nh/2:.1f}" x2="{xs[1]-1.0:.1f}" y2="{bot_y+nh/2:.1f}" stroke="#10A37F" stroke-width="0.8" marker-end="url(#rArrE)"/>',
        f'<line x1="{xs[1]+nw:.1f}" y1="{bot_y+nh/2:.1f}" x2="{xs[2]-1.0:.1f}" y2="{bot_y+nh/2:.1f}" stroke="#10A37F" stroke-width="0.8" marker-end="url(#rArrE)"/>',
        f'<rect x="{cx_oob-9.5:.1f}" y="{bot_y+nh/2-6.8:.1f}" width="19.0" height="5.4" fill="#FFFFFF"/>',
        f'<text x="{cx_oob:.1f}" y="{bot_y+nh/2-2.6:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="4.2" font-weight="500" fill="#10A37F">HW LINK</text>',
        "</svg>",
    ])


def build_plugin_component_svg(w: float, h: float, labxiii_uri: str, compact: bool = False) -> str:
    """Fig 2: 5-component Universal MCP Plugin architecture with authentic monochrome AI platform logos."""
    # Exact widths & gaps sum to w (560mm Portrait / 456mm Landscape)
    if not compact:
        widths = [64.0, 128.0, 100.0, 100.0, 96.0]
        gaps = [12.0, 24.0, 14.0, 22.0]
        hdr_h = 22.0
        t_sz = 5.9
        sub_sz = 4.65
        tag_sz = 4.4
        chip_sz = 4.75
        loop_lbl_w = 148.0
        icon_s = 8.4
        c2_pad = 4.0
        chip_gap = 3.5
    else:
        widths = [50.0, 104.0, 81.0, 81.0, 74.0]
        gaps = [11.0, 22.0, 13.0, 20.0]
        hdr_h = 20.0
        t_sz = 5.2
        sub_sz = 4.85
        tag_sz = 4.85
        chip_sz = 4.75
        loop_lbl_w = 160.0
        icon_s = 6.8
        c2_pad = 3.0
        chip_gap = 2.8

    xs: list[float] = []
    cur = 0.0
    for i, cw in enumerate(widths):
        xs.append(cur)
        cur += cw + (gaps[i] if i < len(gaps) else 0.0)

    top_y = 20.0
    box_h = h - 50.0
    loop_y = h - 12.5
    body_y = top_y + hdr_h + 5.0
    body_h = box_h - hdr_h - 10.0

    parts = [
        f'<svg viewBox="0 0 {w:.1f} {h:.1f}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">',
        "<defs>",
        '<marker id="aInk" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4.0" markerHeight="4.0" orient="auto"><path d="M0 0.7 L5.3 3 L0 5.3 Z" fill="#0D0D0D"/></marker>',
        '<marker id="aEm" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4.2" markerHeight="4.2" orient="auto"><path d="M0 0.7 L5.3 3 L0 5.3 Z" fill="#10A37F"/></marker>',
        "</defs>",
    ]

    # Credential & safety boundary around C3 + C4
    tb_x = xs[2] - 4.0
    tb_w = (xs[3] + widths[3]) - xs[2] + 8.0
    tb_lbl_w = 132.0 if not compact else 118.0
    parts.append(
        f'<rect x="{tb_x:.1f}" y="6.0" width="{tb_w:.1f}" height="{box_h + 20.0:.1f}" rx="4.0" '
        f'fill="#FAFAFA" stroke="#0D0D0D" stroke-width="0.6" stroke-dasharray="3.0 2.0"/>'
        f'<rect x="{tb_x + tb_w/2 - tb_lbl_w/2:.1f}" y="1.0" width="{tb_lbl_w:.1f}" height="9.0" fill="#FFFFFF"/>'
        f'<text x="{tb_x + tb_w/2:.1f}" y="7.1" text-anchor="middle" font-family="JetBrains Mono, monospace" '
        f'font-size="{tag_sz:.2f}" font-weight="500" letter-spacing="0.2" fill="#0D0D0D">CREDENTIAL &amp; SAFETY BOUNDARY</text>'
    )

    # Physical Air-Gap line between C4 and C5 (cleanly separated from trust boundary)
    pb_x = xs[3] + widths[3] + gaps[3] * 0.56
    parts.append(
        f'<line x1="{pb_x:.1f}" y1="15.0" x2="{pb_x:.1f}" y2="{top_y + box_h + 9.0:.1f}" '
        f'stroke="#10A37F" stroke-width="0.6" stroke-dasharray="2.4 1.6"/>'
        f'<rect x="{pb_x - 18.0:.1f}" y="9.4" width="36.0" height="7.2" fill="#FFFFFF"/>'
        f'<text x="{pb_x:.1f}" y="14.6" text-anchor="middle" font-family="JetBrains Mono, monospace" '
        f'font-size="{tag_sz:.2f}" font-weight="500" fill="#10A37F">AIR-GAP</text>'
    )

    def frame(i: int, code: str, title: str, hdr_bg: str, hdr_fg: str, num_fg: str, stroke: str, sw: str) -> None:
        x, cw = xs[i], widths[i]
        parts.append(
            f'<rect x="{x:.1f}" y="{top_y:.1f}" width="{cw:.1f}" height="{box_h:.1f}" rx="3.0" '
            f'fill="#FFFFFF" stroke="{stroke}" stroke-width="{sw}"/>'
            f'<rect x="{x:.1f}" y="{top_y:.1f}" width="{cw:.1f}" height="{hdr_h:.1f}" rx="2.8" fill="{hdr_bg}"/>'
            f'<rect x="{x:.1f}" y="{top_y + hdr_h - 4.0:.1f}" width="{cw:.1f}" height="4.0" fill="{hdr_bg}"/>'
            f'<text x="{x + 4.5:.1f}" y="{top_y + 7.2:.1f}" font-family="JetBrains Mono, monospace" '
            f'font-size="{tag_sz:.2f}" font-weight="500" fill="{num_fg}">{code}</text>'
            f'<text x="{x + 4.5:.1f}" y="{top_y + hdr_h - 4.8:.1f}" font-family="Inter, sans-serif" '
            f'font-size="{t_sz:.2f}" font-weight="600" fill="{hdr_fg}">{title}</text>'
        )

    def stack_cards(i: int, labels: list[tuple[str, str, str, str]]) -> None:
        x, cw = xs[i], widths[i]
        rh = (body_h - 5.0) / 2.0
        for r_idx, (txt, bg, st, fg) in enumerate(labels):
            ry = body_y + r_idx * (rh + 5.0)
            parts.append(
                f'<rect x="{x + 3.6:.1f}" y="{ry:.1f}" width="{cw - 7.2:.1f}" height="{rh:.1f}" rx="2.0" '
                f'fill="{bg}" stroke="{st}" stroke-width="0.38"/>'
                f'<text x="{x + cw/2:.1f}" y="{ry + rh*0.58:.1f}" text-anchor="middle" '
                f'font-family="Inter, sans-serif" font-size="{sub_sz:.2f}" font-weight="{"600" if r_idx == 0 else "500"}" fill="{fg}">{txt}</text>'
            )

    # C1: User / Operator
    frame(0, "01 · USER", "Operator", "#F5F5F5", "#0D0D0D", "#595959", "#D4D4D4", "0.45")
    u_cx = xs[0] + widths[0] / 2.0
    u_s = 16.0 if not compact else 14.0
    parts.append(
        f'<svg x="{u_cx - u_s/2:.1f}" y="{body_y + 2.0:.1f}" width="{u_s:.1f}" height="{u_s:.1f}" viewBox="0 0 24 24">'
        f'<circle cx="12" cy="8" r="4" fill="none" stroke="#0D0D0D" stroke-width="1.8"/>'
        f'<path d="M4.5 20.5c0-4.1 3.4-6.8 7.5-6.8s7.5 2.7 7.5 6.8" fill="none" stroke="#0D0D0D" stroke-width="1.8" stroke-linecap="round"/>'
        f'</svg>'
    )
    pill_y0 = body_y + u_s + 7.0
    pill_h = (body_y + body_h - pill_y0 - 4.5) / 2.0
    for p_idx, (ptxt, pbg, pst, pfg) in enumerate([
        ("Prompt", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
        ("Safe Stop", "#FEF3F2", "#F0B4AE", "#912018"),
    ]):
        py = pill_y0 + p_idx * (pill_h + 4.5)
        parts.append(
            f'<rect x="{xs[0] + 3.6:.1f}" y="{py:.1f}" width="{widths[0] - 7.2:.1f}" height="{pill_h:.1f}" rx="2.0" '
            f'fill="{pbg}" stroke="{pst}" stroke-width="0.38"/>'
            f'<text x="{u_cx:.1f}" y="{py + pill_h*0.60:.1f}" text-anchor="middle" '
            f'font-family="Inter, sans-serif" font-size="{sub_sz:.2f}" font-weight="500" fill="{pfg}">{ptxt}</text>'
        )

    # C2: AI Platform (with authentic monochrome brand logos)
    frame(1, "02 · AI PLATFORM", "Your AI Host", "#F5F5F5", "#0D0D0D", "#595959", "#D4D4D4", "0.45")
    c2_x, c2_w = xs[1], widths[1]
    ch_w = (c2_w - 2.0 * c2_pad - chip_gap) / 2.0
    ch_h = (body_h - 2.0 * chip_gap) / 3.0

    def logo_chip(cx: float, cy: float, cw: float, ch: float, icon_svg: str, label: str, bg: str = "#FAFAFA", st: str = "#E5E5E5", fg: str = "#0D0D0D") -> None:
        ix = cx + (3.2 if not compact else 2.2)
        iy = cy + (ch - icon_s) / 2.0
        tx = ix + icon_s + (2.6 if not compact else 1.8)
        parts.append(
            f'<rect x="{cx:.1f}" y="{cy:.1f}" width="{cw:.1f}" height="{ch:.1f}" rx="2.0" '
            f'fill="{bg}" stroke="{st}" stroke-width="0.4"/>'
            f'{icon_svg.format(x=ix, y=iy, s=icon_s)}'
            f'<text x="{tx:.1f}" y="{cy + ch*0.60:.1f}" font-family="Inter, sans-serif" '
            f'font-size="{chip_sz:.2f}" font-weight="600" fill="{fg}">{label}</text>'
        )

    openai_ic = f'<svg x="{{x:.1f}}" y="{{y:.1f}}" width="{{s:.1f}}" height="{{s:.1f}}" viewBox="0 0 24 24"><path fill="#0D0D0D" fill-rule="evenodd" d="{OPENAI_PATH}"/></svg>'
    claude_ic = f'<svg x="{{x:.1f}}" y="{{y:.1f}}" width="{{s:.1f}}" height="{{s:.1f}}" viewBox="0 0 24 24"><path fill="#0D0D0D" d="{CLAUDE_PATH}"/></svg>'
    agy_ic = f'<svg x="{{x:.1f}}" y="{{y:.1f}}" width="{{s:.1f}}" height="{{s:.1f}}" viewBox="12 16 88 82"><path fill="#0D0D0D" d="{ANTIGRAVITY_PATH}"/></svg>'
    lab_ic = f'<image x="{{x:.1f}}" y="{{y:.1f}}" width="{{s:.1f}}" height="{{s:.1f}}" href="{labxiii_uri}" preserveAspectRatio="xMidYMid meet"/>'
    mcp_ic = f'<svg x="{{x:.1f}}" y="{{y:.1f}}" width="{{s:.1f}}" height="{{s:.1f}}" viewBox="0 0 24 24"><path fill="#10A37F" d="{MCP_PATH}"/></svg>'

    logo_chip(c2_x + c2_pad, body_y, ch_w, ch_h, openai_ic, "OpenAI")
    logo_chip(c2_x + c2_pad + ch_w + chip_gap, body_y, ch_w, ch_h, claude_ic, "Claude")
    logo_chip(c2_x + c2_pad, body_y + ch_h + chip_gap, ch_w, ch_h, agy_ic, "Antigravity")
    logo_chip(c2_x + c2_pad + ch_w + chip_gap, body_y + ch_h + chip_gap, ch_w, ch_h, lab_ic, "LabXIII")

    # Full-width emerald MCP chip centered cleanly
    mcp_cy = body_y + 2.0 * (ch_h + chip_gap)
    mcp_cw = c2_w - 2.0 * c2_pad
    mcp_ic_x = c2_x + c2_w / 2.0 - (29.0 if not compact else 27.5)
    parts.append(
        f'<rect x="{c2_x + c2_pad:.1f}" y="{mcp_cy:.1f}" width="{mcp_cw:.1f}" height="{ch_h:.1f}" rx="2.0" '
        f'fill="#EDF9F5" stroke="#B7E4D8" stroke-width="0.48"/>'
        f'{mcp_ic.format(x=mcp_ic_x, y=mcp_cy + (ch_h - icon_s)/2.0, s=icon_s)}'
        f'<text x="{mcp_ic_x + icon_s + 2.8:.1f}" y="{mcp_cy + ch_h*0.60:.1f}" font-family="Inter, sans-serif" '
        f'font-size="{chip_sz:.2f}" font-weight="600" fill="#0D0D0D">Any MCP Agent</text>'
    )

    # C3: SRC Plugin & Security Gate (with SRC monitor-bolt mark in header)
    frame(2, "03 · SRC PLUGIN", "Security Gate", "#0D0D0D", "#FFFFFF", "#D4D4D4", "#0D0D0D", "0.65")
    src_s = 11.5 if not compact else 9.5
    parts.append(
        f'<svg x="{xs[2] + widths[2] - src_s - 4.0:.1f}" y="{top_y + (hdr_h - src_s)/2.0:.1f}" width="{src_s:.1f}" height="{src_s:.1f}" viewBox="10 16 108 96">'
        f'<rect x="14" y="20" width="100" height="68" rx="12" fill="none" stroke="#FFFFFF" stroke-width="7"/>'
        f'<path d="M68 35 L50 56 H63 L59 73 L78 51 H65 Z" fill="#10A37F"/>'
        f'<rect x="42" y="96" width="44" height="8" rx="4" fill="#FFFFFF"/>'
        f'</svg>'
    )
    stack_cards(2, [
        ("11 MCP / OpenAPI" if compact else "11 MCP / OpenAPI Tools", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
        ("Auth · 403 Power Lock", "#FEF3F2", "#F0B4AE", "#912018"),
    ])

    # C4: SRC Hardware Node
    frame(3, "04 · SRC NODE", "Pi Zero 2 W", "#EDF9F5", "#0D0D0D", "#10A37F", "#10A37F", "0.65")
    stack_cards(3, [
        ("HDMI Video Capture", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
        ("Physical USB HID", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
    ])

    # C5: Offline Target PC
    frame(4, "05 · TARGET", "Offline PC", "#F5F5F5", "#0D0D0D", "#595959", "#D4D4D4", "0.45")
    stack_cards(4, [
        ("Wi-Fi &amp; LAN OFF", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
        ("Zero Host Agent", "#FAFAFA", "#E5E5E5", "#0D0D0D"),
    ])

    # Connectors
    ym = top_y + hdr_h + (box_h - hdr_h) / 2.0
    # C1 -> C2
    parts.append(
        f'<line x1="{xs[0] + widths[0] + 0.6:.1f}" y1="{ym:.1f}" x2="{xs[1] - 0.9:.1f}" y2="{ym:.1f}" stroke="#0D0D0D" stroke-width="0.72" marker-end="url(#aInk)"/>'
    )
    # C2 -> C3: UML Ball-and-Socket MCP Plugin Connector (positioned cleanly left of dashed boundary)
    x_l = xs[1] + widths[1]
    x_r = xs[2]
    mx = x_l + (x_r - 4.0 - x_l) * 0.50
    ball_cx = mx + 0.8
    lbl_bg_w = 21.0 if compact else 19.0
    parts.append(
        f'<line x1="{x_l + 0.4:.1f}" y1="{ym:.1f}" x2="{ball_cx - 4.0:.1f}" y2="{ym:.1f}" stroke="#0D0D0D" stroke-width="0.75"/>'
        f'<path d="M {ball_cx:.1f} {ym - 4.0:.1f} A 4.0 4.0 0 0 0 {ball_cx:.1f} {ym + 4.0:.1f}" fill="none" stroke="#0D0D0D" stroke-width="0.78"/>'
        f'<circle cx="{ball_cx:.1f}" cy="{ym:.1f}" r="2.15" fill="#10A37F" stroke="#0D0D0D" stroke-width="0.45"/>'
        f'<line x1="{ball_cx + 2.2:.1f}" y1="{ym:.1f}" x2="{x_r - 0.4:.1f}" y2="{ym:.1f}" stroke="#10A37F" stroke-width="0.8"/>'
        f'<rect x="{mx - 7.5:.1f}" y="{ym - 12.2:.1f}" width="15.0" height="6.2" fill="#FFFFFF"/>'
        f'<text x="{mx:.1f}" y="{ym - 7.2:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.2f}" font-weight="500" fill="#10A37F">MCP</text>'
        f'<rect x="{mx - lbl_bg_w/2:.1f}" y="{ym + 5.6:.1f}" width="{lbl_bg_w:.1f}" height="6.4" fill="#FFFFFF"/>'
        f'<text x="{mx:.1f}" y="{ym + 10.6:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.2f}" font-weight="500" fill="#595959">PLUGIN</text>'
    )
    # C3 -> C4: IPC
    parts.append(
        f'<line x1="{xs[2] + widths[2] + 0.6:.1f}" y1="{ym:.1f}" x2="{xs[3] - 0.9:.1f}" y2="{ym:.1f}" stroke="#0D0D0D" stroke-width="0.72" marker-end="url(#aInk)"/>'
        f'<rect x="{xs[2] + widths[2] + gaps[2]/2 - 6.0:.1f}" y="{ym - 7.4:.1f}" width="12.0" height="5.8" fill="#FAFAFA"/>'
        f'<text x="{xs[2] + widths[2] + gaps[2]/2:.1f}" y="{ym - 2.6:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.2f}" fill="#525252">IPC</text>'
    )
    # C4 <-> C5: HDMI + USB across Air-Gap
    ax1 = xs[3] + widths[3] + 0.7
    ax2 = xs[4] - 0.9
    yu, yd = ym - 14.0, ym + 14.0
    parts.append(
        f'<line x1="{ax2:.1f}" y1="{yu:.1f}" x2="{ax1:.1f}" y2="{yu:.1f}" stroke="#10A37F" stroke-width="0.85" marker-end="url(#aEm)"/>'
        f'<rect x="{pb_x - 8.5:.1f}" y="{yu - 7.8:.1f}" width="17.0" height="6.0" fill="#FFFFFF"/>'
        f'<text x="{pb_x:.1f}" y="{yu - 3.0:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.2f}" font-weight="500" fill="#10A37F">HDMI</text>'
        f'<line x1="{ax1:.1f}" y1="{yd:.1f}" x2="{ax2:.1f}" y2="{yd:.1f}" stroke="#10A37F" stroke-width="0.85" marker-end="url(#aEm)"/>'
        f'<rect x="{pb_x - 7.5:.1f}" y="{yd + 1.8:.1f}" width="15.0" height="6.0" fill="#FFFFFF"/>'
        f'<text x="{pb_x:.1f}" y="{yd + 6.5:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="{tag_sz:.2f}" font-weight="500" fill="#10A37F">USB</text>'
    )

    # Bottom closed-loop HDMI feedback return from C5 to C2
    x_start = xs[4] + widths[4] / 2.0
    x_end = xs[1] + widths[1] / 2.0
    loop_cx = (x_start + x_end) / 2.0
    parts.append(
        f'<path d="M {x_start:.1f} {top_y + box_h:.1f} L {x_start:.1f} {loop_y:.1f} L {x_end:.1f} {loop_y:.1f} L {x_end:.1f} {top_y + box_h + 1.2:.1f}" '
        f'fill="none" stroke="#10A37F" stroke-width="0.82" marker-end="url(#aEm)"/>'
        f'<rect x="{loop_cx - loop_lbl_w/2:.1f}" y="{loop_y - 4.2:.1f}" width="{loop_lbl_w:.1f}" height="8.0" fill="#FFFFFF"/>'
        f'<text x="{loop_cx:.1f}" y="{loop_y + 1.6:.1f}" text-anchor="middle" font-family="JetBrains Mono, monospace" '
        f'font-size="{tag_sz:.2f}" font-weight="500" fill="#10A37F">CLOSED-LOOP HDMI SCREENSHOTS RETURNED VIA MCP</text>'
    )
    parts.append("</svg>")
    return "\n".join(parts)


def build_latency_chart_svg(w: float, h: float, compact: bool = False) -> str:
    """Fig 3: Spacious 6-bar horizontal latency chart (0-1000 ms, all text >= 4.4mm / 12.5pt)."""
    lbl_w = 78.0 if not compact else 72.0
    val_w = 38.0 if not compact else 35.0
    plot_x = lbl_w + 5.0
    plot_w = w - plot_x - val_w
    top_y = 14.0
    bot_y = h - 18.0
    n = len(LATENCY_BARS)
    pitch = (bot_y - top_y) / n
    bar_h = min(13.5, pitch * 0.54)
    scale = plot_w / 1000.0
    l_sz = 5.4 if not compact else 5.35
    v_sz = 5.1 if not compact else 5.15

    parts = [
        f'<svg viewBox="0 0 {w:.1f} {h:.1f}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">',
        f'<rect x="{plot_x:.1f}" y="3.0" width="6.2" height="4.4" rx="0.8" fill="#10A37F"/>'
        f'<text x="{plot_x + 9.0:.1f}" y="6.8" font-family="JetBrains Mono, monospace" font-size="4.5" fill="#262626">USB HID / HDMI Vision</text>'
        f'<rect x="{plot_x + (108.0 if not compact else 88.0):.1f}" y="3.0" width="6.2" height="4.4" rx="0.8" fill="#262626"/>'
        f'<text x="{plot_x + (117.0 if not compact else 97.0):.1f}" y="6.8" font-family="JetBrains Mono, monospace" font-size="4.5" fill="#262626">Protocol / Stress</text>',
    ]
    for tick in [0, 250, 500, 750, 1000]:
        gx = plot_x + tick * scale
        parts.append(
            f'<line x1="{gx:.1f}" y1="{top_y:.1f}" x2="{gx:.1f}" y2="{bot_y:.1f}" '
            f'stroke="{"#0D0D0D" if tick == 0 else "#E5E5E5"}" stroke-width="{"0.5" if tick == 0 else "0.35"}"/>'
            f'<text x="{gx:.1f}" y="{bot_y + 7.2:.1f}" text-anchor="middle" '
            f'font-family="JetBrains Mono, monospace" font-size="{"4.6" if not compact else "4.95"}" fill="#595959">{tick}</text>'
        )
    parts.append(
        f'<text x="{plot_x + plot_w/2:.1f}" y="{bot_y + 14.5:.1f}" text-anchor="middle" '
        f'font-family="JetBrains Mono, monospace" font-size="{"4.5" if not compact else "4.95"}" fill="#595959">LATENCY (ms · LOWER IS BETTER)</text>'
    )
    for idx, (label, ms, is_oob) in enumerate(LATENCY_BARS):
        cy = top_y + idx * pitch + pitch / 2.0
        by = cy - bar_h / 2.0
        bw = ms * scale
        color = "#10A37F" if is_oob else "#262626"
        parts.append(
            f'<rect x="{plot_x:.1f}" y="{by:.1f}" width="{plot_w:.1f}" height="{bar_h:.1f}" rx="1.2" fill="#F5F5F5"/>'
            f'<rect x="{plot_x:.1f}" y="{by:.1f}" width="{bw:.1f}" height="{bar_h:.1f}" rx="1.2" fill="{color}"/>'
            f'<text x="{lbl_w:.1f}" y="{cy + 1.8:.1f}" text-anchor="end" '
            f'font-family="Inter, sans-serif" font-size="{l_sz:.1f}" font-weight="{"500" if is_oob else "400"}" fill="#0D0D0D">{label}</text>'
            f'<text x="{w - 0.5:.1f}" y="{cy + 1.8:.1f}" text-anchor="end" '
            f'font-family="JetBrains Mono, monospace" font-size="{v_sz:.1f}" font-weight="500" fill="{color}">{ms:.1f} ms</text>'
        )
    parts.append("</svg>")
    return "\n".join(parts)


def build_shared_css(orientation: Literal["portrait", "landscape"]) -> str:
    is_p = orientation == "portrait"
    pw, ph = ("594mm", "841mm") if is_p else ("841mm", "594mm")
    pad = "17mm" if is_p else "15mm"
    return f"""
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');

    @page {{ size: {pw} {ph}; margin: 0; }}

    :root {{
      --bg: #FFFFFF; --well: #FAFAFA; --well-alt: #F5F5F5;
      --ink: #0D0D0D; --body: #262626; --muted: #595959;
      --rule: #E5E5E5; --emerald: #10A37F; --emerald-tint: #EDF9F5;
    }}

    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
      font-feature-settings: "cv02", "cv03", "cv04", "cv11";
      color: var(--body); background: #E5E5E5;
      -webkit-font-smoothing: antialiased;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }}
    body.screen-mode {{ display: flex; flex-direction: column; align-items: center; padding: 18px 0 36px; }}
    body.export-mode {{ margin: 0; padding: 0; background: var(--bg); width: {pw}; height: {ph}; overflow: hidden; }}

    .toolbar {{
      position: sticky; top: 10px; z-index: 1000; background: #0D0D0D; color: #FFFFFF;
      padding: 8px 14px; border-radius: 999px; display: flex; align-items: center; gap: 8px;
      margin-bottom: 14px; font-size: 12px; font-family: "JetBrains Mono", monospace;
      box-shadow: 0 8px 24px rgba(0,0,0,0.18); flex-wrap: wrap; justify-content: center;
    }}
    .toolbar button, .toolbar a {{
      background: #262626; color: #FFFFFF; border: 1px solid #404040; padding: 5px 12px;
      border-radius: 999px; cursor: pointer; text-decoration: none; font: inherit; line-height: 1.2;
      display: inline-flex; align-items: center; transition: background 0.15s ease, border-color 0.15s ease;
    }}
    .toolbar button:hover, .toolbar a:hover {{ background: var(--emerald); border-color: var(--emerald); }}
    .toolbar a.active {{ background: var(--emerald); border-color: var(--emerald); color: #FFFFFF; font-weight: 500; }}
    .toolbar .sep {{ width: 1px; height: 16px; background: #404040; margin: 0 2px; }}

    @media print {{
      #toolbar {{ display: none !important; }}
      body.screen-mode {{ padding: 0 !important; background: #FFFFFF !important; display: block !important; }}
      #posterCanvas {{ transform: none !important; margin: 0 !important; box-shadow: none !important; }}
    }}

    .poster {{
      width: {pw}; height: {ph}; background: var(--bg); padding: {pad};
      position: relative; overflow: hidden; transform-origin: top center;
      box-shadow: 0 20px 60px rgba(0,0,0,0.14); display: flex; flex-direction: column;
    }}

    .mono {{ font-family: "JetBrains Mono", "SFMono-Regular", Consolas, monospace; font-variant-numeric: tabular-nums; }}
    .eyebrow {{
      font-family: "JetBrains Mono", monospace;
      font-size: {"13.2pt" if is_p else "12.2pt"};
      font-weight: 500; letter-spacing: 0.06em; text-transform: uppercase;
      color: var(--muted); line-height: 1.15;
    }}
    .section-rule {{ border-top: 2.0pt solid var(--ink); padding-top: {"3.5mm" if is_p else "2.8mm"}; }}
    .section-head {{
      display: flex; justify-content: space-between; align-items: flex-end; gap: 5mm;
      margin-bottom: {"3.0mm" if is_p else "2.4mm"};
    }}
    .section-head h2 {{
      font-size: {"26pt" if is_p else "22.5pt"}; font-weight: 600;
      color: var(--ink); letter-spacing: -0.025em; line-height: 1.08; margin-top: 0.8mm;
    }}
    .section-pill {{
      font-family: "JetBrains Mono", monospace;
      font-size: {"12.0pt" if is_p else "11.8pt"};
      font-weight: 500; color: var(--muted); border: 0.9pt solid var(--rule);
      padding: 1.1mm 3.0mm; border-radius: 999px; white-space: nowrap; text-transform: uppercase;
    }}
    .section-pill.em {{ color: var(--emerald); border-color: #B7E4D8; background: var(--emerald-tint); }}

    .logo-bar {{
      display: flex; justify-content: space-between; align-items: center;
      padding-bottom: {"3.2mm" if is_p else "2.6mm"}; border-bottom: 0.9pt solid var(--rule);
    }}
    .logo-roehampton {{ height: {"15mm" if is_p else "12.5mm"}; width: auto; display: block; filter: grayscale(100%) contrast(115%); }}
    .labxiii-lockup {{ display: flex; align-items: center; gap: 3.4mm; }}
    .labxiii-lockup img {{ height: {"13.5mm" if is_p else "11.2mm"}; width: auto; display: block; filter: grayscale(100%) contrast(115%); }}
    .labxiii-wordmark {{ display: flex; flex-direction: column; align-items: flex-start; line-height: 1; }}
    .labxiii-wordmark .brand {{ font-size: {"20pt" if is_p else "17pt"}; font-weight: 600; letter-spacing: 0.12em; color: var(--ink); }}
    .labxiii-wordmark .sub {{ font-family: "JetBrains Mono", monospace; font-size: {"11.6pt" if is_p else "11.6pt"}; letter-spacing: 0.05em; color: var(--muted); margin-top: 0.8mm; text-transform: uppercase; }}

    .conf-meta {{
      font-family: "JetBrains Mono", monospace; font-size: {"12.2pt" if is_p else "11.8pt"};
      letter-spacing: 0.06em; color: var(--muted); text-transform: uppercase; text-align: center;
    }}
    .poster-title {{
      font-size: {"64pt" if is_p else "54pt"}; font-weight: 600; color: var(--ink);
      letter-spacing: -0.032em; line-height: 1.01;
    }}
    .poster-subtitle {{
      font-size: {"21.5pt" if is_p else "19pt"}; font-weight: 400; color: var(--body);
      letter-spacing: -0.012em; line-height: 1.24;
    }}
    .poster-authors {{ font-size: {"15pt" if is_p else "14.2pt"}; color: var(--muted); line-height: 1.25; }}
    .poster-authors strong {{ color: var(--ink); font-weight: 600; }}

    .kpi-card {{
      background: var(--well); border-top: 2.0pt solid var(--ink);
      border-right: 0.8pt solid var(--rule); border-bottom: 0.8pt solid var(--rule); border-left: 0.8pt solid var(--rule);
      padding: {"3.4mm 4.2mm" if is_p else "2.4mm 3.4mm"};
      display: flex; flex-direction: column; justify-content: space-between;
    }}
    .kpi-top {{ display: flex; justify-content: space-between; align-items: center; }}
    .kpi-dot {{ width: 2.6mm; height: 2.6mm; border-radius: 50%; background: var(--emerald); flex-shrink: 0; }}
    .kpi-num {{
      font-size: {"44pt" if is_p else "34pt"}; font-weight: 600; color: var(--ink);
      letter-spacing: -0.03em; font-variant-numeric: tabular-nums; line-height: 1.0;
      margin: {"1.6mm 0 1.0mm" if is_p else "0.8mm 0 0.6mm"};
    }}
    .kpi-num .unit {{ font-family: "JetBrains Mono", monospace; font-size: {"19pt" if is_p else "15pt"}; font-weight: 500; color: var(--muted); margin-left: 1.0mm; }}
    .kpi-sub {{ font-size: {"13.2pt" if is_p else "12.0pt"}; color: var(--muted); line-height: 1.18; }}

    .prose {{ font-size: {"17.5pt" if is_p else "16pt"}; line-height: 1.34; color: var(--body); }}
    .prose strong {{ color: var(--ink); font-weight: 600; }}

    .photo-box {{ position: relative; border: 0.8pt solid var(--rule); background: #F5F5F5; overflow: hidden; }}
    .photo-box img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
    .photo-box.contain img {{ object-fit: contain; background: #F7F7F8; padding: 2.5mm; }}
    .photo-tag {{
      position: absolute; top: 2.6mm; left: 2.6mm; background: rgba(13, 13, 13, 0.90); color: #FFFFFF;
      font-family: "JetBrains Mono", monospace; font-size: {"12.0pt" if is_p else "11.8pt"};
      letter-spacing: 0.05em; padding: 0.8mm 2.4mm; text-transform: uppercase;
    }}
    .photo-cap {{
      position: absolute; bottom: 0; left: 0; right: 0; background: rgba(255, 255, 255, 0.95);
      border-top: 0.7pt solid var(--rule); padding: 1.4mm 2.6mm;
      font-family: "JetBrains Mono", monospace; font-size: {"12.0pt" if is_p else "11.8pt"}; color: var(--ink);
    }}

    .step-card {{
      background: var(--well); border-top: 1.8pt solid var(--ink);
      border-right: 0.8pt solid var(--rule); border-bottom: 0.8pt solid var(--rule); border-left: 0.8pt solid var(--rule);
      padding: {"3.4mm 4.0mm" if is_p else "2.8mm 3.4mm"};
      display: flex; flex-direction: column; gap: {"1.4mm" if is_p else "1.0mm"};
    }}
    .step-card.pass {{ border-top-color: var(--emerald); background: var(--emerald-tint); border-color: #B7E4D8; border-top-width: 1.8pt; }}
    .step-card .step-title {{ font-size: {"15.5pt" if is_p else "14.2pt"}; font-weight: 600; color: var(--ink); line-height: 1.18; }}
    .step-card .step-desc {{ font-size: {"13.6pt" if is_p else "12.6pt"}; color: var(--body); line-height: 1.28; }}

    .takeaway {{
      background: var(--well); border-left: 2.6pt solid var(--emerald);
      border-top: 0.8pt solid var(--rule); border-right: 0.8pt solid var(--rule); border-bottom: 0.8pt solid var(--rule);
      padding: {"2.8mm 4.2mm" if is_p else "2.4mm 3.6mm"};
      font-size: {"15pt" if is_p else "13.8pt"}; line-height: 1.28; color: var(--body);
    }}
    .takeaway strong {{ color: var(--ink); font-weight: 600; }}

    .ref-list {{ list-style: none; font-size: {"12.4pt" if is_p else "12.0pt"}; line-height: 1.32; color: var(--body); }}
    .ref-list li {{ display: flex; gap: 2.0mm; margin-bottom: {"1.1mm" if is_p else "0.9mm"}; }}
    .ref-list .idx {{ font-family: "JetBrains Mono", monospace; color: var(--ink); font-weight: 500; flex-shrink: 0; }}

    .qr-card {{
      display: flex; align-items: center; gap: 4.0mm;
      background: var(--well); border: 0.9pt solid var(--rule); padding: {"2.8mm 3.4mm" if is_p else "2.2mm 3.0mm"};
    }}
    .qr-frame {{
      width: {"36mm" if is_p else "32mm"}; height: {"36mm" if is_p else "32mm"};
      background: #FFFFFF; border: 0.8pt solid var(--rule); flex-shrink: 0;
    }}
    .qr-frame svg {{ width: 100%; height: 100%; display: block; }}

    .footer-meta {{
      display: flex; justify-content: space-between; align-items: center;
      border-top: 0.8pt solid var(--rule); padding-top: 2.0mm;
      font-family: "JetBrains Mono", monospace; font-size: {"12.0pt" if is_p else "11.8pt"}; color: var(--muted);
    }}
    """


def build_toolbar(orientation: Literal["portrait", "landscape"], canvas_w_px: int, canvas_h_px: int) -> str:
    p_cls = ' class="active"' if orientation == "portrait" else ""
    l_cls = ' class="active"' if orientation == "landscape" else ""
    return f"""
    <div id="toolbar" class="toolbar">
      <a href="src-poster.html"{p_cls}>Portrait</a>
      <a href="src-poster-landscape.html"{l_cls}>Landscape</a>
      <span class="sep" aria-hidden="true"></span>
      <button type="button" onclick="fitPoster()">Fit</button>
      <button type="button" onclick="setScale(0.55)">55%</button>
      <button type="button" onclick="setScale(0.85)">85%</button>
      <button type="button" onclick="window.print()">Print / Save PDF</button>
    </div>
    <script>
      function setScale(s) {{
        const c = document.getElementById('posterCanvas');
        c.style.transform = `scale(${{s}})`;
        c.style.marginBottom = `${{(s - 1) * {canvas_h_px}}}px`;
      }}
      function fitPoster() {{
        const s = Math.max(0.18, Math.min(0.85, (window.innerWidth - 40) / {canvas_w_px}));
        setScale(s);
      }}
      window.addEventListener('DOMContentLoaded', () => {{
        const p = new URLSearchParams(window.location.search);
        if (p.get('export') === '1') {{
          document.body.classList.remove('screen-mode');
          document.body.classList.add('export-mode');
          document.getElementById('toolbar').style.display = 'none';
          const c = document.getElementById('posterCanvas');
          c.style.transform = 'none';
          c.style.marginBottom = '0';
          c.style.boxShadow = 'none';
          return;
        }}
        fitPoster();
        window.addEventListener('resize', fitPoster);
      }});
    </script>
    """


def build_portrait_html(imgs: dict[str, str], qr_svg: str) -> str:
    reach_svg = build_reachability_svg(316.0, 58.0, compact=False)
    arch_svg = build_plugin_component_svg(560.0, 160.0, imgs["labxiii"], compact=False)
    lat_svg = build_latency_chart_svg(550.0, 130.0, compact=False)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Semantic Remote Control (SRC v2.0) — Research &amp; Architecture Poster</title>
  <style>{build_shared_css("portrait")}</style>
</head>
<body class="screen-mode">
  <div id="posterCanvas" class="poster" style="gap:8.0mm;">

    <!-- BAND 0: MASTHEAD -->
    <header style="display:flex; flex-direction:column; gap:4.0mm;">
      <div class="logo-bar">
        <img class="logo-roehampton" src="{imgs['roehampton']}" alt="University of Roehampton London">
        <div class="conf-meta">RESEARCH &amp; ARCHITECTURE POSTER &nbsp;·&nbsp; SRC v2.0</div>
        <div class="labxiii-lockup">
          <img src="{imgs['labxiii']}" alt="LabXIII Mark">
          <div class="labxiii-wordmark">
            <span class="brand">LABXIII</span>
            <span class="sub">Partner · UK</span>
          </div>
        </div>
      </div>

      <div style="display:flex; flex-direction:column; gap:2.4mm; border-bottom:2.0pt solid #0D0D0D; padding-bottom:4.2mm;">
        <h1 class="poster-title">Semantic Remote Control (SRC)</h1>
        <p class="poster-subtitle">A universal MCP hardware plugin enabling AI platforms to control offline and air-gapped computers</p>
        <p class="poster-authors">
          <strong>Ali Ganji</strong> · BSc Cyber Security, University of Roehampton · Supervisor: <strong>Dr. Hadis Rezaei</strong> · Partner: <strong>LabXIII Ltd</strong>
        </p>
      </div>
    </header>

    <!-- BAND 1: 4 MINIMAL HERO KPI CARDS -->
    <section style="display:grid; grid-template-columns:repeat(4, 1fr); gap:6.5mm;">
      <div class="kpi-card">
        <div class="kpi-top"><span class="eyebrow">Live Hardware</span><span class="kpi-dot"></span></div>
        <div class="kpi-num">11<span class="unit">/11</span></div>
        <div class="kpi-sub">Offline checks passed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="eyebrow">USB HID Latency</span><span class="kpi-dot"></span></div>
        <div class="kpi-num">152.9<span class="unit">ms</span></div>
        <div class="kpi-sub">Physical input response</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="eyebrow">Automated Tests</span><span class="kpi-dot"></span></div>
        <div class="kpi-num">104<span class="unit">/104</span></div>
        <div class="kpi-sub">Core &amp; plugin suites</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="eyebrow">Universal Plugin</span><span class="kpi-dot"></span></div>
        <div class="kpi-num">11<span class="unit">Tools</span></div>
        <div class="kpi-sub">MCP &amp; OpenAPI 3.1</div>
      </div>
    </section>

    <!-- BAND 2: 01 — THE PROBLEM -->
    <section class="section-rule" style="display:grid; grid-template-columns:228mm 322mm; gap:10mm; align-items:stretch;">
      <div style="display:flex; flex-direction:column; justify-content:center;">
        <div class="eyebrow">01 — The Problem</div>
        <h2 style="font-size:24pt; font-weight:600; color:#0D0D0D; letter-spacing:-0.025em; margin:0.8mm 0 2.4mm; line-height:1.08;">Software plugins stop at the network edge</h2>
        <p class="prose">
          Standard AI plugins and agents rely on cloud APIs, SSH, or network tunnels inside the target OS—failing completely when a machine goes offline. Informed by KVM systems [4], <strong>SRC v2.0</strong> exposes physical HDMI vision and USB input as a universal MCP &amp; OpenAPI plugin.
        </p>
      </div>
      <div style="border:0.8pt solid #E5E5E5; background:#FFFFFF; padding:3.0mm; height:64mm; display:flex; align-items:center;">
        {reach_svg}
      </div>
    </section>

    <!-- BAND 3: 02 — PLUGIN COMPONENT ARCHITECTURE -->
    <section class="section-rule">
      <div class="section-head">
        <div>
          <div class="eyebrow">02 — Plugin Component Architecture</div>
          <h2>Universal MCP plugin from user to offline target</h2>
        </div>
        <span class="section-pill em">MCP · OpenAPI 3.1</span>
      </div>
      <div style="height:160mm;">
        {arch_svg}
      </div>
    </section>

    <!-- BAND 4: 03 — PLUG-AND-PLAY WORKFLOW -->
    <section class="section-rule" style="display:flex; flex-direction:column; gap:5.2mm;">
      <div class="section-head" style="margin-bottom:0;">
        <div>
          <div class="eyebrow">03 — Plug-and-Play Workflow</div>
          <h2>Hardware appliance &amp; 3-step integration</h2>
        </div>
        <span class="section-pill">Zero Host Software</span>
      </div>
      <div style="display:grid; grid-template-columns:268mm 282mm; gap:10mm; align-items:stretch; height:132mm;">
        <div class="photo-box contain" style="background:#F7F7F8;">
          <span class="photo-tag">SRC v2.0 Appliance</span>
          <img src="{imgs['hw_hero']}" alt="SRC v2.0 exterior enclosure" style="padding:6mm;">
          <div class="photo-cap">HDMI-TO-CSI CAPTURE · PHYSICAL USB HID · 5 V ISOLATED</div>
        </div>
        <div style="display:flex; flex-direction:column; justify-content:space-between; gap:4.5mm;">
          <div class="step-card" style="flex:1; justify-content:center;">
            <span class="eyebrow">Step 01</span>
            <div class="step-title">Install SRC Like Any Plugin</div>
            <p class="step-desc">Add the SRC MCP or OpenAPI connector to OpenAI, Claude, Antigravity, LabXIII, or any agent.</p>
          </div>
          <div class="step-card" style="flex:1; justify-content:center;">
            <span class="eyebrow">Step 02</span>
            <div class="step-title">Plug Into Target Computer</div>
            <p class="step-desc">Connect HDMI video and USB-OTG cables—zero target internet, LAN, or host software needed.</p>
          </div>
          <div class="step-card pass" style="flex:1; justify-content:center;">
            <span class="eyebrow" style="color:#10A37F;">Step 03 · Safety Verified</span>
            <div class="step-title">Supervised Hardware Control</div>
            <p class="step-desc">AI views live HDMI frames and sends physical USB input behind operator Stop &amp; HTTP 403 power lock.</p>
          </div>
        </div>
      </div>
    </section>

    <!-- BAND 5: 04 — LIVE BENCHMARKS -->
    <section class="section-rule" style="display:flex; flex-direction:column; gap:3.4mm;">
      <div class="section-head" style="margin-bottom:0;">
        <div>
          <div class="eyebrow">04 — Live Benchmarks</div>
          <h2>End-to-end hardware latency</h2>
        </div>
        <span class="section-pill em">Verified Dual-Node</span>
      </div>
      <div style="height:136mm; border:0.8pt solid #E5E5E5; background:#FFFFFF; padding:3.0mm 5.0mm;">
        {lat_svg}
      </div>
      <div class="takeaway">
        Physical USB HID responds in <strong>152.9–185.4 ms</strong> with zero errors across sequential stress runs.
      </div>
    </section>

    <!-- BAND 6: FOOTER -->
    <footer class="section-rule" style="margin-top:auto; display:flex; flex-direction:column; gap:3.0mm;">
      <div style="display:grid; grid-template-columns:382mm 170mm; gap:8mm; align-items:center;">
        <div style="display:flex; flex-direction:column; gap:2.2mm;">
          <ul class="ref-list" style="display:grid; grid-template-columns:1fr 1fr; column-gap:6mm; row-gap:1.2mm;">
            <li><span class="idx">[1]</span><span>Saltzer &amp; Schroeder, <em>Proc. IEEE</em>, 1975.</span></li>
            <li><span class="idx">[3]</span><span>Model Context Protocol Spec, 2024.</span></li>
            <li><span class="idx">[2]</span><span>Yao <em>et al.</em>, “ReAct,” <em>ICLR</em>, 2023.</span></li>
            <li><span class="idx">[4]</span><span>M. Devaev, “PiKVM (Related Work),” 2026.</span></li>
          </ul>
          <div class="mono" style="font-size:12.4pt; color:#595959;">
            Contact: <strong style="color:#0D0D0D;">aliganji@labxiii.org</strong>
          </div>
        </div>
        <div class="qr-card">
          <div class="qr-frame">{qr_svg}</div>
          <div style="display:flex; flex-direction:column; gap:1.0mm;">
            <span class="eyebrow" style="color:#0D0D0D;">Open Source</span>
            <span class="mono" style="font-size:12.2pt; font-weight:500; color:#0D0D0D; line-height:1.25;">github.com/<br>Z23599848/src</span>
            <span class="mono" style="font-size:12.0pt; color:#10A37F;">AGPL-3.0 · LabXIII</span>
          </div>
        </div>
      </div>
      <div class="footer-meta">
        <span><strong style="color:#0D0D0D;">SRC v2.0</strong> · ISO A1 PORTRAIT (594 × 841 mm)</span>
        <span>UNIVERSITY OF ROEHAMPTON × LABXIII LTD</span>
      </div>
    </footer>

  </div>
  {build_toolbar("portrait", 2245, 3179)}
</body>
</html>
"""


def build_landscape_html(imgs: dict[str, str], qr_svg: str) -> str:
    reach_svg = build_reachability_svg(338.0, 62.0, compact=True)
    lat_svg = build_latency_chart_svg(336.0, 204.0, compact=True)
    arch_svg = build_plugin_component_svg(456.0, 152.0, imgs["labxiii"], compact=True)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Semantic Remote Control (SRC v2.0) — Research &amp; Architecture Poster (Landscape)</title>
  <style>{build_shared_css("landscape")}</style>
</head>
<body class="screen-mode">
  <div id="posterCanvas" class="poster" style="gap:6.5mm;">

    <!-- ROW 0: MASTHEAD + TITLE + 2x2 KPI -->
    <header style="display:flex; flex-direction:column; gap:3.0mm;">
      <div class="logo-bar">
        <img class="logo-roehampton" src="{imgs['roehampton']}" alt="University of Roehampton London">
        <div class="conf-meta">RESEARCH &amp; ARCHITECTURE POSTER &nbsp;·&nbsp; SRC v2.0 &nbsp;·&nbsp; A1 LANDSCAPE</div>
        <div class="labxiii-lockup">
          <img src="{imgs['labxiii']}" alt="LabXIII Mark">
          <div class="labxiii-wordmark">
            <span class="brand">LABXIII</span>
            <span class="sub">Partner · UK</span>
          </div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns:517mm 284mm; gap:10mm; align-items:stretch; border-bottom:2.0pt solid #0D0D0D; padding-bottom:3.4mm;">
        <div style="display:flex; flex-direction:column; justify-content:center; gap:1.8mm;">
          <h1 class="poster-title">Semantic Remote Control (SRC)</h1>
          <p class="poster-subtitle">A universal MCP hardware plugin enabling AI platforms to control offline and air-gapped computers</p>
          <p class="poster-authors">
            <strong>Ali Ganji</strong> · BSc Cyber Security, University of Roehampton · Supervisor: <strong>Dr. Hadis Rezaei</strong> · Partner: <strong>LabXIII Ltd</strong>
          </p>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; grid-template-rows:1fr 1fr; gap:3.0mm;">
          <div class="kpi-card">
            <div class="kpi-top"><span class="eyebrow" style="font-size:11.6pt;">Live HW</span><span class="kpi-dot"></span></div>
            <div class="kpi-num">11<span class="unit">/11</span></div>
            <div class="kpi-sub">Checks passed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="eyebrow" style="font-size:11.6pt;">HID Latency</span><span class="kpi-dot"></span></div>
            <div class="kpi-num">152.9<span class="unit">ms</span></div>
            <div class="kpi-sub">Physical input</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="eyebrow" style="font-size:11.6pt;">Auto Tests</span><span class="kpi-dot"></span></div>
            <div class="kpi-num">104<span class="unit">/104</span></div>
            <div class="kpi-sub">Core &amp; plugin</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="eyebrow" style="font-size:11.6pt;">Plugin API</span><span class="kpi-dot"></span></div>
            <div class="kpi-num">11<span class="unit">Tools</span></div>
            <div class="kpi-sub">MCP &amp; OpenAPI 3.1</div>
          </div>
        </div>
      </div>
    </header>

    <!-- ROW 1: TWO-COLUMN MASTER STAGE -->
    <main style="display:grid; grid-template-columns:345mm 456mm; gap:10mm; flex:1; align-items:stretch;">

      <!-- LEFT COLUMN (345mm): 01 PROBLEM + 04 BENCHMARKS -->
      <section style="display:flex; flex-direction:column; gap:6.5mm;">
        <div class="section-rule">
          <div class="section-head" style="margin-bottom:2.0mm;">
            <div>
              <div class="eyebrow">01 — The Problem</div>
              <h2 style="font-size:21pt;">Software plugins stop at the network edge</h2>
            </div>
          </div>
          <p class="prose" style="margin-bottom:2.8mm;">
            Standard AI plugins rely on cloud APIs, SSH, or network tunnels—failing when a target goes offline. Informed by KVM systems [4], <strong>SRC v2.0</strong> exposes HDMI vision and USB input as a universal MCP &amp; OpenAPI plugin.
          </p>
          <div style="border:0.8pt solid #E5E5E5; background:#FFFFFF; padding:2.5mm; height:67mm; display:flex; align-items:center;">
            {reach_svg}
          </div>
        </div>

        <div class="section-rule" style="flex:1; display:flex; flex-direction:column; gap:3.4mm;">
          <div class="section-head" style="margin-bottom:0;">
            <div>
              <div class="eyebrow">04 — Live Benchmarks</div>
              <h2>End-to-end hardware latency</h2>
            </div>
            <span class="section-pill em">Dual-Node</span>
          </div>
          <div style="height:210mm; border:0.8pt solid #E5E5E5; background:#FFFFFF; padding:2.6mm 3.4mm;">
            {lat_svg}
          </div>
          <div class="takeaway" style="margin-top:auto;">
            Physical USB HID responds in <strong>152.9–185.4 ms</strong> with zero errors across sequential stress runs.
          </div>
        </div>
      </section>

      <!-- RIGHT COLUMN (456mm): 02 PLUGIN COMPONENT DIAGRAM + 03 PLUG-AND-PLAY WORKFLOW -->
      <section style="display:flex; flex-direction:column; gap:6.5mm;">
        <div class="section-rule">
          <div class="section-head" style="margin-bottom:1.8mm;">
            <div>
              <div class="eyebrow">02 — Plugin Component Architecture</div>
              <h2>Universal MCP plugin from user to offline target</h2>
            </div>
            <span class="section-pill em">MCP · OpenAPI 3.1</span>
          </div>
          <div style="height:152mm;">
            {arch_svg}
          </div>
        </div>

        <div class="section-rule" style="flex:1; display:flex; flex-direction:column; gap:4.0mm;">
          <div class="section-head" style="margin-bottom:0;">
            <div>
              <div class="eyebrow">03 — Plug-and-Play Workflow</div>
              <h2>Hardware appliance &amp; 3-step integration</h2>
            </div>
            <span class="section-pill">Zero Host Software</span>
          </div>
          <div style="display:grid; grid-template-columns:232mm 214mm; gap:10mm; flex:1; align-items:stretch;">
            <div class="photo-box contain" style="background:#F7F7F8;">
              <span class="photo-tag">SRC v2.0 Appliance</span>
              <img src="{imgs['hw_hero']}" alt="SRC v2.0 exterior enclosure" style="padding:5mm;">
              <div class="photo-cap">HDMI-TO-CSI · PHYSICAL USB HID · 5 V ISOLATED</div>
            </div>
            <div style="display:flex; flex-direction:column; justify-content:space-between; gap:3.6mm;">
              <div class="step-card" style="flex:1; justify-content:center;">
                <span class="eyebrow" style="font-size:11.6pt;">Step 01</span>
                <div class="step-title">Install SRC Like Any Plugin</div>
                <p class="step-desc">Add SRC via MCP or OpenAPI to OpenAI, Claude, Antigravity, or LabXIII.</p>
              </div>
              <div class="step-card" style="flex:1; justify-content:center;">
                <span class="eyebrow" style="font-size:11.6pt;">Step 02</span>
                <div class="step-title">Plug Into Target Computer</div>
                <p class="step-desc">Connect HDMI &amp; USB-OTG cables—no target network or host agent.</p>
              </div>
              <div class="step-card pass" style="flex:1; justify-content:center;">
                <span class="eyebrow" style="font-size:11.6pt; color:#10A37F;">Step 03 · Safety Verified</span>
                <div class="step-title">Supervised Hardware Control</div>
                <p class="step-desc">Live HDMI vision &amp; USB input gated by operator Stop &amp; HTTP 403 lock.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- ROW 2: FOOTER -->
    <footer class="section-rule" style="display:flex; flex-direction:column; gap:2.2mm;">
      <div style="display:grid; grid-template-columns:590mm 213mm; gap:8mm; align-items:center;">
        <div style="display:flex; flex-direction:column; gap:1.8mm;">
          <ul class="ref-list" style="display:grid; grid-template-columns:repeat(4, 1fr); gap:4mm;">
            <li><span class="idx">[1]</span><span>Saltzer &amp; Schroeder, <em>Proc. IEEE</em>, 1975.</span></li>
            <li><span class="idx">[2]</span><span>Yao <em>et al.</em>, “ReAct,” <em>ICLR</em>, 2023.</span></li>
            <li><span class="idx">[3]</span><span>Model Context Protocol Spec, 2024.</span></li>
            <li><span class="idx">[4]</span><span>M. Devaev, “PiKVM,” 2026.</span></li>
          </ul>
          <div class="mono" style="font-size:11.8pt; color:#595959;">
            Contact: <strong style="color:#0D0D0D;">aliganji@labxiii.org</strong>
          </div>
        </div>
        <div class="qr-card">
          <div class="qr-frame">{qr_svg}</div>
          <div style="display:flex; flex-direction:column; gap:0.8mm;">
            <span class="eyebrow" style="font-size:12.0pt; color:#0D0D0D;">Open Source</span>
            <span class="mono" style="font-size:12.2pt; font-weight:500; color:#0D0D0D; line-height:1.25;">github.com/<br>Z23599848/src</span>
            <span class="mono" style="font-size:12.0pt; color:#10A37F;">AGPL-3.0 · LabXIII</span>
          </div>
        </div>
      </div>
      <div class="footer-meta">
        <span><strong style="color:#0D0D0D;">SRC v2.0</strong> · ISO A1 LANDSCAPE (841 × 594 mm)</span>
        <span>UNIVERSITY OF ROEHAMPTON × LABXIII LTD</span>
      </div>
    </footer>

  </div>
  {build_toolbar("landscape", 3179, 2245)}
</body>
</html>
"""


def find_chrome() -> str:
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        shutil.which("google-chrome") or "",
        shutil.which("chromium") or "",
        shutil.which("chrome") or "",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and Path(c).is_file():
            return c
    raise RuntimeError("No Chrome/Chromium/Edge binary found for headless PDF export.")


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def verify_qr_pixels_in_pdf(
    pdf_path: Path,
    qr_css_rect: dict[str, float],
    canvas_w_px: float,
    canvas_h_px: float,
    qr_matrix: list[list[bool]],
) -> None:
    """Rasterize the exact PDF QR box and assert 0 mismatches out of 37x37=1,369 modules."""
    import fitz

    doc = fitz.open(str(pdf_path))
    page = doc[0]
    sx = page.rect.width / canvas_w_px
    sy = page.rect.height / canvas_h_px
    clip = fitz.Rect(
        qr_css_rect["left"] * sx,
        qr_css_rect["top"] * sy,
        (qr_css_rect["left"] + qr_css_rect["width"]) * sx,
        (qr_css_rect["top"] + qr_css_rect["height"]) * sy,
    )
    n = len(qr_matrix)
    target = n * 20
    mat = fitz.Matrix(target / clip.width, target / clip.height)
    pix = page.get_pixmap(matrix=mat, clip=clip, colorspace=fitz.csGRAY, alpha=False)
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
    doc.close()

    mismatches = 0
    for r in range(n):
        py = min(pix.height - 1, int((r + 0.5) * pix.height / n))
        for c in range(n):
            px = min(pix.width - 1, int((c + 0.5) * pix.width / n))
            is_dark_pdf = bool(arr[py, px] < 128)
            if is_dark_pdf != qr_matrix[r][c]:
                mismatches += 1

    total = n * n
    if mismatches != 0:
        raise RuntimeError(
            f"QR pixel verification FAILED for {pdf_path.name}: {mismatches}/{total} mismatches!"
        )
    print(f"  QR check {pdf_path.name}: {total}/{total} modules exact match (0 mismatches, {pix.width}x{pix.height}px)")


def cdp_export_pdf_and_png(
    html_path: Path,
    pdf_path: Path,
    png_path: Path,
    width_mm: float,
    height_mm: float,
    chrome_bin: str,
    port: int,
    user_data_dir: str,
    qr_matrix: list[list[bool]],
) -> None:
    import fitz
    import websocket

    url = html_path.resolve().as_uri() + "?export=1"
    proc = subprocess.Popen(
        [
            chrome_bin,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            f"--remote-debugging-port={port}",
            f"--user-data-dir={user_data_dir}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    qr_css_rect: dict[str, float] = {}
    dims: dict[str, float] = {}
    try:
        tabs_url = f"http://127.0.0.1:{port}/json/list"
        ws_url = None
        for _ in range(50):
            try:
                with urllib.request.urlopen(tabs_url, timeout=1.0) as resp:
                    tabs = json.loads(resp.read().decode("utf-8"))
                    page_tabs = [t for t in tabs if t.get("type") == "page" and t.get("webSocketDebuggerUrl")]
                    if page_tabs:
                        ws_url = page_tabs[0]["webSocketDebuggerUrl"]
                        break
            except Exception:
                time.sleep(0.15)
        if not ws_url:
            raise RuntimeError("Chrome DevTools WebSocket did not become ready.")

        ws = websocket.create_connection(ws_url, timeout=60, suppress_origin=True)
        msg_id = 0

        def send(method: str, params: dict | None = None) -> dict:
            nonlocal msg_id
            msg_id += 1
            cid = msg_id
            ws.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(ws.recv())
                if msg.get("id") == cid:
                    if "error" in msg:
                        raise RuntimeError(f"CDP {method} failed: {msg['error']}")
                    return msg.get("result", {})

        send("Page.enable")
        send("Runtime.enable")
        send("Page.navigate", {"url": url})
        for _ in range(40):
            res = send("Runtime.evaluate", {"expression": "document.readyState", "returnByValue": True})
            if res.get("result", {}).get("value") == "complete":
                break
            time.sleep(0.2)
        send(
            "Runtime.evaluate",
            {
                "expression": "Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3500))]).then(() => true)",
                "awaitPromise": True,
                "returnByValue": True,
            },
        )
        time.sleep(0.4)

        overflow_res = send(
            "Runtime.evaluate",
            {
                "expression": (
                    "(() => {"
                    " const c = document.getElementById('posterCanvas');"
                    " const cr = c.getBoundingClientRect();"
                    " const q = document.querySelector('.qr-svg').getBoundingClientRect();"
                    " return {"
                    "  sh: c.scrollHeight, ch: c.clientHeight, sw: c.scrollWidth, cw: c.clientWidth,"
                    "  qr: { left: q.left - cr.left, top: q.top - cr.top, width: q.width, height: q.height }"
                    " };"
                    "})()"
                ),
                "returnByValue": True,
            },
        )
        dims = overflow_res.get("result", {}).get("value", {})
        qr_css_rect = dims["qr"]
        print(
            f"  DOM check {html_path.name}: scroll={dims.get('sw')}x{dims.get('sh')} "
            f"vs client={dims.get('cw')}x{dims.get('ch')}"
        )
        if dims["sw"] > dims["cw"] or dims["sh"] > dims["ch"]:
            raise RuntimeError(
                f"DOM overflow detected in {html_path.name}: "
                f"{dims['sw']}x{dims['sh']} > {dims['cw']}x{dims['ch']}"
            )

        pdf_res = send(
            "Page.printToPDF",
            {
                "landscape": False,
                "printBackground": True,
                "paperWidth": width_mm / 25.4,
                "paperHeight": height_mm / 25.4,
                "marginTop": 0,
                "marginBottom": 0,
                "marginLeft": 0,
                "marginRight": 0,
                "preferCSSPageSize": True,
                "pageRanges": "1",
            },
        )
        pdf_path.write_bytes(base64.b64decode(pdf_res["data"]))
        ws.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    doc = fitz.open(str(pdf_path))
    if len(doc) != 1:
        raise RuntimeError(f"Expected 1 page in {pdf_path.name}, got {len(doc)}")
    rect = doc[0].rect
    exp_w = width_mm * 72.0 / 25.4
    exp_h = height_mm * 72.0 / 25.4
    if abs(rect.width - exp_w) > 3.0 or abs(rect.height - exp_h) > 3.0:
        raise RuntimeError(f"MediaBox mismatch in {pdf_path.name}: {rect.width:.1f}x{rect.height:.1f} pt")

    sizes = []
    for b in doc[0].get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            for s in l.get("spans", []):
                if s["text"].strip():
                    sizes.append(round(s["size"], 2))
    sizes_sorted = sorted(sizes)
    min_pt = sizes_sorted[0]
    med_pt = sizes_sorted[len(sizes_sorted) // 2]
    max_pt = sizes_sorted[-1]

    pix = doc[0].get_pixmap(dpi=100, alpha=False)
    pix.save(str(png_path))
    doc.close()

    verify_qr_pixels_in_pdf(pdf_path, qr_css_rect, dims["cw"], dims["ch"], qr_matrix)
    print(
        f"Exported {pdf_path.name} ({pdf_path.stat().st_size:,} B, {rect.width:.1f}x{rect.height:.1f} pt) | "
        f"fonts: min={min_pt:.1f}pt, median={med_pt:.1f}pt, max={max_pt:.1f}pt | "
        f"PNG {pix.width}x{pix.height}px"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate BCUR 2027 ISO A1 Portrait & Landscape posters (v5 Minimal).")
    parser.add_argument("--export", action="store_true", help="Render PDF and PNG previews via Chrome headless CDP + PyMuPDF.")
    args = parser.parse_args()

    qr_svg, qr_matrix = build_qr_svg_and_save_png(QR_TARGET_URL)
    print(f"Generated verified QR asset: {QR_PNG_PATH.name} ({len(qr_matrix)}x{len(qr_matrix)} ISO matrix)")

    imgs = {
        "roehampton": to_data_uri("roehampton-wordmark-bw.png", "image/png"),
        "labxiii": to_data_uri("labxiii-mark-bw.png", "image/png"),
        "hw_hero": to_data_uri("hardware_device.png", "image/png"),
    }

    p_html = build_portrait_html(imgs, qr_svg)
    l_html = build_landscape_html(imgs, qr_svg)
    PORTRAIT_HTML.write_text(p_html, encoding="utf-8")
    LANDSCAPE_HTML.write_text(l_html, encoding="utf-8")
    print(f"Generated {PORTRAIT_HTML.name} ({len(p_html):,} bytes)")
    print(f"Generated {LANDSCAPE_HTML.name} ({len(l_html):,} bytes)")

    if args.export:
        chrome_bin = find_chrome()
        with tempfile.TemporaryDirectory(prefix="src_poster_cdp_") as td1, tempfile.TemporaryDirectory(prefix="src_poster_cdp_") as td2:
            cdp_export_pdf_and_png(
                PORTRAIT_HTML, PORTRAIT_PDF, PORTRAIT_PNG, 594.0, 841.0, chrome_bin, free_port(), td1, qr_matrix
            )
            cdp_export_pdf_and_png(
                LANDSCAPE_HTML, LANDSCAPE_PDF, LANDSCAPE_PNG, 841.0, 594.0, chrome_bin, free_port(), td2, qr_matrix
            )


if __name__ == "__main__":
    main()
