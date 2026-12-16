"""Turn a published file into a small JSON preview the UI can draw (no office suite needed)."""
from __future__ import annotations

import csv
import io
from pathlib import Path
from typing import Any

MAX_ROWS = 100
MAX_COLS = 26
TEXT_EXT = {".txt", ".md", ".json", ".html", ".htm", ".xml", ".yaml", ".yml", ".py", ".js", ".ts", ".tsx", ".css", ".log", ".sql", ".ini", ".toml"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"}


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.6g}"
    return str(v)


def _docx(path: Path) -> dict[str, Any]:
    from docx import Document

    doc = Document(str(path))
    blocks: list[dict[str, Any]] = []
    body = doc.element.body
    paragraphs = {p._p: p for p in doc.paragraphs}
    tables = {t._tbl: t for t in doc.tables}
    for child in body.iterchildren():
        if child in paragraphs:
            p = paragraphs[child]
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else "") or ""
            if style.startswith("Heading") or style == "Title":
                level = 0 if style == "Title" else int(style.split()[-1]) if style.split()[-1].isdigit() else 1
                blocks.append({"t": "h", "level": level, "text": text})
            elif "List" in style:
                blocks.append({"t": "li", "text": text, "ordered": "Number" in style})
            else:
                bold = bool(p.runs) and all(r.bold for r in p.runs if r.text.strip())
                blocks.append({"t": "p", "text": text, "bold": bold})
        elif child in tables:
            t = tables[child]
            rows = [[c.text.strip() for c in r.cells][:MAX_COLS] for r in t.rows[:MAX_ROWS]]
            blocks.append({"t": "table", "rows": rows})
        if len(blocks) >= 400:
            break
    return {"type": "docx", "blocks": blocks, "stats": {"paragraphs": len(doc.paragraphs), "tables": len(doc.tables), "images": len(doc.inline_shapes)}}


def _xlsx(path: Path) -> dict[str, Any]:
    from openpyxl import load_workbook

    formulas = load_workbook(str(path), data_only=False)
    values = load_workbook(str(path), data_only=True)
    sheets = []
    for ws in formulas.worksheets[:8]:
        vs = values[ws.title]
        rows = []
        n_formulas = 0
        for r_idx, row in enumerate(ws.iter_rows(min_row=1, max_row=min(ws.max_row, MAX_ROWS), max_col=min(ws.max_column, MAX_COLS)), start=1):
            out = []
            for c in row:
                v = c.value
                if isinstance(v, str) and v.startswith("="):
                    n_formulas += 1
                    cached = vs.cell(row=r_idx, column=c.column).value
                    out.append({"f": v, "v": _cell(cached)})  # a never-opened workbook has no cached values yet
                else:
                    out.append(_cell(v))
            rows.append(out)
        sheets.append({"name": ws.title, "dimensions": ws.dimensions, "rows": rows, "formulas": n_formulas, "truncated": ws.max_row > MAX_ROWS or ws.max_column > MAX_COLS})
    return {"type": "xlsx", "sheets": sheets}


def _pptx(path: Path) -> dict[str, Any]:
    from pptx import Presentation

    prs = Presentation(str(path))
    slides = []
    for i, s in enumerate(prs.slides, start=1):
        title = s.shapes.title.text if s.shapes.title is not None and s.shapes.title.has_text_frame else ""
        lines: list[str] = []
        for sh in s.shapes:
            if sh.has_text_frame and sh != s.shapes.title:
                lines += [p.text for p in sh.text_frame.paragraphs if p.text.strip()]
        slides.append({"n": i, "title": title, "lines": lines[:12], "has_chart": any(getattr(sh, "has_chart", False) and sh.has_chart for sh in s.shapes), "has_picture": any(sh.shape_type == 13 for sh in s.shapes)})
    return {"type": "pptx", "slides": slides}


def _csv(path: Path, delimiter: str) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8", errors="replace")
    rows = list(csv.reader(io.StringIO(text), delimiter=delimiter))
    total = len(rows)
    return {"type": "csv", "rows": [[c[:200] for c in r[:MAX_COLS]] for r in rows[:MAX_ROWS]], "truncated": total > MAX_ROWS, "total_rows": total}


def _pdf(path: Path) -> dict[str, Any]:
    from pypdf import PdfReader

    r = PdfReader(str(path))
    first = ""
    try:
        first = (r.pages[0].extract_text() or "")[:1500]
    except Exception:
        pass
    return {"type": "pdf", "pages": len(r.pages), "first_page_text": first}


def preview(path: Path) -> dict[str, Any]:
    ext = path.suffix.lower()
    try:
        if ext == ".docx":
            return _docx(path)
        if ext in (".xlsx", ".xlsm"):
            return _xlsx(path)
        if ext == ".pptx":
            return _pptx(path)
        if ext == ".csv":
            return _csv(path, ",")
        if ext == ".tsv":
            return _csv(path, "\t")
        if ext == ".pdf":
            return _pdf(path)
        if ext in IMAGE_EXT:
            return {"type": "image"}
        if ext in TEXT_EXT:
            return {"type": "text", "text": path.read_text(encoding="utf-8", errors="replace")[:20000]}
    except Exception as exc:  # a corrupt file should still be downloadable
        return {"type": "error", "message": f"Couldn't read this file for preview: {exc}"}
    return {"type": "binary"}
