"""Word documents with a consistent professional design.

    r = Report("Q3 Review", subtitle="Prepared for the board", theme="slate")
    r.heading("Summary"); r.paragraph("Revenue grew 12%."); r.bullets(["One", "Two"])
    r.callout("Key decision: expand to two markets.")
    r.table([["Region", "Q3"], ["North", "135"]])
    r.svg(svg.flow(["Plan", "Build", "Ship"]), caption="Delivery process")
    r.save("review.docx")
"""
import io

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

from . import svg as svglib
from .themes import theme as _theme


def _shade(element_pr, fill):
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), fill)
    element_pr.append(shd)


def _border(par, side, color, size="18"):
    pr = par._p.get_or_add_pPr()
    bdr = pr.find(qn("w:pBdr"))
    if bdr is None:
        bdr = OxmlElement("w:pBdr")
        pr.append(bdr)
    el = OxmlElement(f"w:{side}")
    for k, v in (("val", "single"), ("sz", size), ("space", "8"), ("color", color)):
        el.set(qn(f"w:{k}"), v)
    bdr.append(el)


class Report:
    def __init__(self, title, subtitle="", theme="slate", page="letter", author=""):
        t = self.t = _theme("slate" if theme == "midnight" else theme)  # documents stay light
        self.doc = d = Document()
        sec = d.sections[0]
        sec.page_width, sec.page_height = (Inches(8.27), Inches(11.69)) if page.lower() == "a4" else (Inches(8.5), Inches(11))
        sec.left_margin = sec.right_margin = sec.top_margin = sec.bottom_margin = Inches(1)
        self.width = (sec.page_width - sec.left_margin - sec.right_margin) / 914400
        normal = d.styles["Normal"]
        normal.font.name, normal.font.size = "Calibri", Pt(11)
        normal.font.color.rgb = RGBColor.from_string(t.ink)
        normal.paragraph_format.space_after, normal.paragraph_format.line_spacing = Pt(8), 1.15
        levels = (("Title", 28, t.primary, 0), ("Heading 1", 17, t.primary, 18), ("Heading 2", 13.5, t.accent, 12), ("Heading 3", 12, t.primary, 8))
        for name, size, color, before in levels:
            st = d.styles[name]
            st.font.name, st.font.size, st.font.bold = "Calibri", Pt(size), True
            st.font.color.rgb = RGBColor.from_string(color)
            st.paragraph_format.space_before, st.paragraph_format.space_after = Pt(before), Pt(6)
            st.paragraph_format.keep_with_next = True
            rfonts = st.element.get_or_add_rPr().find(qn("w:rFonts"))
            if rfonts is not None:  # theme fonts would override the font chosen above
                for a in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"):
                    rfonts.attrib.pop(qn(f"w:{a}"), None)
        last = d.add_paragraph(title, style="Title")
        if subtitle or author:
            last = d.add_paragraph()
            run = last.add_run("  ·  ".join(x for x in (subtitle, author) if x))
            run.font.size, run.font.color.rgb = Pt(12.5), RGBColor.from_string(t.muted)
        _border(last, "bottom", t.accent, "24")
        footer = sec.footer.paragraphs[0]
        footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        r = footer.add_run(f"{title}   |   Page ")
        r.font.size, r.font.color.rgb = Pt(9), RGBColor.from_string(t.muted)
        field = OxmlElement("w:fldSimple")
        field.set(qn("w:instr"), "PAGE")
        footer._p.append(field)

    def heading(self, text, level=1):
        return self.doc.add_heading(text, level)

    def paragraph(self, text, bold_lead=""):
        p = self.doc.add_paragraph()
        if bold_lead:
            p.add_run(bold_lead + " ").bold = True
        p.add_run(text)
        return p

    def bullets(self, items):
        for x in items:
            self.doc.add_paragraph(str(x), style="List Bullet")

    def numbered(self, items):
        for x in items:
            self.doc.add_paragraph(str(x), style="List Number")

    def callout(self, text):
        p = self.doc.add_paragraph()
        p.add_run(text).bold = True
        _border(p, "left", self.t.accent, "36")
        _shade(p._p.get_or_add_pPr(), self.t.surface)
        p.paragraph_format.left_indent = Inches(0.12)
        return p

    def table(self, rows, widths=None):
        cols = len(rows[0])
        t = self.doc.add_table(rows=len(rows), cols=cols)
        t.style, t.alignment = "Table Grid", WD_TABLE_ALIGNMENT.CENTER
        widths = widths or [self.width / cols] * cols
        for r, row in enumerate(rows):
            for c, value in enumerate(row):
                cell = t.cell(r, c)
                cell.width, cell.text = Inches(widths[c]), str(value)
                par = cell.paragraphs[0]
                par.paragraph_format.space_after = Pt(0)
                for run in par.runs:
                    run.font.size = Pt(10)
                    if r == 0:
                        run.bold = True
                        run.font.color.rgb = RGBColor.from_string(self.t.on_primary)
                if r == 0:
                    _shade(cell._tc.get_or_add_tcPr(), self.t.primary)
                elif r % 2 == 0:
                    _shade(cell._tc.get_or_add_tcPr(), self.t.surface)
        t.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))  # repeat the header on new pages
        self.doc.add_paragraph().paragraph_format.space_after = Pt(0)
        return t

    def image(self, path_or_bytes, width_in=None, caption=""):
        src = io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, bytes) else path_or_bytes
        self.doc.add_picture(src, width=Inches(min(width_in or self.width, self.width)))
        self.doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
        if caption:
            p = self.doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            run = p.add_run(caption)
            run.italic, run.font.size = True, Pt(9.5)
            run.font.color.rgb = RGBColor.from_string(self.t.muted)

    def svg(self, svg_text, width_in=None, caption=""):
        """SVG diagram, rendered sharp (Word receives a high-resolution picture)."""
        self.image(svglib.to_png(svg_text), width_in, caption)

    def page_break(self):
        self.doc.add_page_break()

    def save(self, path):
        self.doc.save(path)
        return path
