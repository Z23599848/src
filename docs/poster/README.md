# Semantic Remote Control (SRC v2.0) — Research & Architecture Posters

General-purpose, conference-agnostic ISO A1 posters showcasing **SRC v2.0** as a universal **MCP & OpenAPI 3.1 hardware plugin** for OpenAI, Claude, Antigravity, LabXIII, and any MCP-compatible agentic platform.

| Orientation | Interactive HTML | Print-Ready Vector PDF (ISO A1) | Preview PNG |
| :--- | :--- | :--- | :--- |
| **Portrait (`594 × 841 mm`)** | [`src-poster.html`](src-poster.html) | [`src-poster-A1.pdf`](src-poster-A1.pdf) | [`src-poster-preview.png`](src-poster-preview.png) |
| **Landscape (`841 × 594 mm`)** | [`src-poster-landscape.html`](src-poster-landscape.html) | [`src-poster-A1-landscape.pdf`](src-poster-A1-landscape.pdf) | [`src-poster-landscape-preview.png`](src-poster-landscape-preview.png) |

## Live Preview (Portrait)

![SRC v2.0 Research & Architecture Poster (Portrait)](src-poster-preview.png)

## Live Preview (Landscape)

![SRC v2.0 Research & Architecture Poster (Landscape)](src-poster-landscape-preview.png)

## Features

- **Interactive Web Toolbar:** Switch between Portrait and Landscape, auto-fit to viewport (`Fit`), zoom (`55%`, `85%`), and print directly (`Print / Save PDF` via `@media print` with toolbar hidden).
- **Verified QR Code:** Programmatically generated ISO/IEC 18004 QR code (`ECC M`, `border=4`, pure `<rect>` SVG modules + `assets/qr-github-src.png`) linking to <https://github.com/Z23599848/src>, pixel-verified across all `1,369` (`37 × 37`) modules in the exported PDFs.
- **True A1 Typography Floor:** `min 11.6 pt`, `median 14.1–14.4 pt`, `max 54–64 pt` across both PDFs with zero DOM overflow.

## Rebuilding

```sh
python docs/poster/generate_src_poster.py --export
```

Requires `segno`, `numpy`, `PyMuPDF` (`fitz`), `websocket-client`, and a local Chrome/Chromium/Edge binary.
