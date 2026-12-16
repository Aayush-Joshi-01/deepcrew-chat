"""16:9 presentations with a consistent professional design.

    d = Deck("Q3 Review", theme="slate")
    d.title("Q3 Review", "Results and next steps", kicker="Board meeting")
    d.bullets("Highlights", ["Revenue up 12%", "Churn down to 3%"], takeaway="Growth is compounding")
    d.cards("Three bets", [("Speed", "Ship weekly"), ("Quality", "Test first"), ("Reach", "Two new markets")])
    d.diagram("How it works", svg.flow(["Collect", "Model", "Act"]), caption="End to end")
    d.table("Plan", [["Item", "Owner", "Date"], ["Beta", "Ana", "May"]])
    d.chart("Revenue", ["N", "S"], {"Q3": [135, 110]}, kind="column")
    d.closing("Thank you", "Questions?")
    d.save("review.pptx")
"""
import io

from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.opc.package import Part
from pptx.opc.packuri import PackURI
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

from . import svg as svglib
from .themes import theme as _theme

_SVG_EXT = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}"
_ASVG = "http://schemas.microsoft.com/office/drawing/2016/SVG/main"


def add_svg(slide, svg_text, left, top, width, height):
    """Place an SVG inside the box, keeping its shape. PowerPoint 365 shows the vector; older apps the PNG."""
    sw, sh = svglib.size_of(svg_text)
    scale = min(width / sw, height / sh)
    w, h = int(sw * scale), int(sh * scale)
    pic = slide.shapes.add_picture(io.BytesIO(svglib.to_png(svg_text)), int(left + (width - w) / 2), int(top + (height - h) / 2), w, h)
    package = slide.part.package
    n = sum(1 for p in package.iter_parts() if str(p.partname).endswith(".svg")) + 1
    part = Part(PackURI(f"/ppt/media/officekit{n}.svg"), "image/svg+xml", package, svg_text.encode("utf-8"))
    rid = slide.part.relate_to(part, RT.IMAGE)
    blip = pic._element.blipFill.find(qn("a:blip"))
    ext_list = etree.SubElement(blip, qn("a:extLst"))
    ext = etree.SubElement(ext_list, qn("a:ext"), uri=_SVG_EXT)
    etree.SubElement(ext, f"{{{_ASVG}}}svgBlip", nsmap={"asvg": _ASVG}).set(qn("r:embed"), rid)
    return pic


class Deck:
    def __init__(self, name="Presentation", theme="slate", footer=None):
        self.t = _theme(theme)
        self.footer = footer if footer is not None else name
        self.prs = Presentation()
        self.prs.slide_width, self.prs.slide_height = Inches(13.333), Inches(7.5)

    # -- building blocks -----------------------------------------------------------------
    def _rgb(self, hex_):
        return RGBColor.from_string(hex_)

    def _background(self, slide, color):
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = self._rgb(color)

    def _box(self, s, x, y, w, h, color, shape=MSO_SHAPE.RECTANGLE):
        b = s.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
        b.fill.solid()
        b.fill.fore_color.rgb = self._rgb(color)
        b.line.fill.background()
        b.shadow.inherit = False
        return b

    def _text(self, s, x, y, w, h, lines, size, color, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, head=False):
        tf = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
        tf.word_wrap = True
        tf.vertical_anchor = anchor
        for i, line in enumerate(lines if isinstance(lines, list) else [lines]):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.alignment, p.space_after = align, Pt(8)
            r = p.add_run()
            r.text = str(line)
            r.font.size, r.font.bold = Pt(size), bold
            r.font.name = self.t.head_font if head else self.t.body_font
            r.font.color.rgb = self._rgb(color)
        return tf

    def _page(self, heading):
        """A content slide: accent bar, real slide title, footer and page number."""
        s = self.prs.slides.add_slide(self.prs.slide_layouts[5])
        self._background(s, self.t.bg)
        self._box(s, 0.6, 0.55, 0.12, 0.75, self.t.accent)
        title = s.shapes.title
        title.left, title.top, title.width, title.height = Inches(0.88), Inches(0.45), Inches(11.8), Inches(0.95)
        tf = title.text_frame
        tf.word_wrap, tf.vertical_anchor = True, MSO_ANCHOR.MIDDLE
        tf.text = heading
        p = tf.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT
        f = p.runs[0].font
        f.size, f.bold, f.name = Pt(32 if len(heading) < 48 else 26), True, self.t.head_font
        f.color.rgb = self._rgb(self.t.ink if self.t.name == "midnight" else self.t.primary)
        self._text(s, 0.6, 6.95, 9, 0.35, self.footer, 11, self.t.muted)
        self._text(s, 11.6, 6.95, 1.15, 0.35, str(len(self.prs.slides)), 11, self.t.muted, align=PP_ALIGN.RIGHT)
        return s

    def _takeaway(self, s, text, y):
        self._box(s, 0.6, y, 12.1, 0.75, self.t.surface, MSO_SHAPE.ROUNDED_RECTANGLE)
        self._text(s, 0.9, y + 0.05, 11.6, 0.65, text, 17, self.t.ink, True, anchor=MSO_ANCHOR.MIDDLE)

    # -- slide types ---------------------------------------------------------------------
    def title(self, heading, subtitle="", kicker=""):
        dark = self.t.bg if self.t.name == "midnight" else self.t.primary
        ink = self.t.ink if self.t.name == "midnight" else self.t.on_primary
        s = self.prs.slides.add_slide(self.prs.slide_layouts[6])
        self._background(s, dark)
        self._box(s, 10.2, 0.6, 2.6, 2.6, self.t.accent, MSO_SHAPE.OVAL)
        self._box(s, 11.2, 4.9, 1.6, 1.6, self.t.accent2, MSO_SHAPE.OVAL)
        if kicker:
            self._text(s, 0.9, 1.5, 8, 0.5, kicker.upper(), 15, self.t.accent2, True)
        self._text(s, 0.9, 2.1, 9, 2.4, heading, 48 if len(heading) < 36 else 38, ink, True, head=True, anchor=MSO_ANCHOR.BOTTOM)
        self._box(s, 0.95, 4.75, 1.6, 0.08, self.t.accent2)
        if subtitle:
            self._text(s, 0.9, 5.0, 9, 1.2, subtitle, 20, ink)
        return s

    def section(self, heading, number=None):
        s = self.prs.slides.add_slide(self.prs.slide_layouts[6])
        self._background(s, self.t.surface)
        self._box(s, 0, 0, 0.35, 7.5, self.t.accent)
        if number is not None:
            self._text(s, 1.2, 1.6, 4, 1.4, f"{number:02d}" if isinstance(number, int) else str(number), 80, self.t.accent, True, head=True)
        self._text(s, 1.2, 3.2, 11, 2, heading, 44, self.t.ink, True, head=True)
        return s

    def bullets(self, heading, points, takeaway="", svg=None):
        points = [str(p) for p in points]
        pages = [points[i : i + 6] for i in range(0, len(points), 6)] or [[]]
        for i, chunk in enumerate(pages):
            s = self._page(heading + (" (cont.)" if i else ""))
            width = 6.2 if svg else 11.8
            longest = max((len(p) for p in chunk), default=0)
            size = 22 if len(chunk) <= 4 and longest < 90 else 18
            step = min(1.15, (4.1 if takeaway else 5.0) / max(1, len(chunk)))
            for k, point in enumerate(chunk):
                y = 1.75 + k * step
                self._box(s, 0.7, y + 0.13, 0.16, 0.16, self.t.accent, MSO_SHAPE.OVAL)
                self._text(s, 1.05, y, width - 0.4, step, point, size, self.t.ink)
            if svg:
                add_svg(s, svg, Inches(7.2), Inches(1.7), Inches(5.5), Inches(4.1))
            if takeaway and i == len(pages) - 1:
                self._takeaway(s, takeaway, 6.0)

    def cards(self, heading, items):
        """2 to 4 side-by-side cards: [(title, text), ...]"""
        items = items[:4]
        s = self._page(heading)
        n = max(1, len(items))
        w = (12.1 - 0.3 * (n - 1)) / n
        for i, (head, body) in enumerate(items):
            x = 0.6 + i * (w + 0.3)
            self._box(s, x, 1.85, w, 4.7, self.t.surface)
            self._box(s, x, 1.85, w, 0.12, self.t.accent if i % 2 == 0 else self.t.accent2)
            self._text(s, x + 0.25, 2.25, w - 0.5, 1.0, head, 22, self.t.ink, True, head=True)
            self._text(s, x + 0.25, 3.3, w - 0.5, 3.1, body, 16, self.t.ink)
        return s

    def diagram(self, heading, svg_text, caption=""):
        s = self._page(heading)
        add_svg(s, svg_text, Inches(0.6), Inches(1.65), Inches(12.1), Inches(4.6 if caption else 5.1))
        if caption:
            self._text(s, 0.6, 6.35, 12.1, 0.5, caption, 15, self.t.muted, align=PP_ALIGN.CENTER)
        return s

    def table(self, heading, rows):
        head, data = rows[0], rows[1:]
        for i, start in enumerate(range(0, max(1, len(data)), 10)):
            chunk = [head] + data[start : start + 10]
            s = self._page(heading + (" (cont.)" if i else ""))
            tbl = s.shapes.add_table(len(chunk), len(head), Inches(0.6), Inches(1.7), Inches(12.1), Inches(0.45 * len(chunk))).table
            tbl.horz_banding = False
            for r, row in enumerate(chunk):
                for c, value in enumerate(row):
                    cell = tbl.cell(r, c)
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = self._rgb(self.t.primary if r == 0 else self.t.surface if r % 2 == 0 else self.t.bg)
                    cell.text = str(value)
                    f = cell.text_frame.paragraphs[0].font
                    f.size, f.bold, f.name = Pt(14 if len(chunk) < 9 else 12), r == 0, self.t.body_font
                    f.color.rgb = self._rgb(self.t.on_primary if r == 0 else self.t.ink)

    def chart(self, heading, categories, series, kind="column", takeaway=""):
        kinds = {
            "column": XL_CHART_TYPE.COLUMN_CLUSTERED,
            "bar": XL_CHART_TYPE.BAR_CLUSTERED,
            "line": XL_CHART_TYPE.LINE_MARKERS,
            "pie": XL_CHART_TYPE.PIE,
            "doughnut": XL_CHART_TYPE.DOUGHNUT,
        }
        s = self._page(heading)
        data = CategoryChartData()
        data.categories = categories
        for name, values in series.items():
            data.add_series(name, values)
        frame = s.shapes.add_chart(kinds.get(kind, kinds["column"]), Inches(0.6), Inches(1.65), Inches(12.1), Inches(4.3 if takeaway else 5.1), data)
        chart = frame.chart
        chart.font.size, chart.font.name = Pt(14), self.t.body_font
        chart.font.color.rgb = self._rgb(self.t.ink)
        round_ = kind in ("pie", "doughnut")
        chart.has_legend = round_ or len(series) > 1
        if chart.has_legend:
            chart.legend.position, chart.legend.include_in_layout = XL_LEGEND_POSITION.BOTTOM, False
        if not round_:
            colors = [self.t.accent, self.t.accent2, self.t.primary, self.t.muted]
            for i, series_ in enumerate(chart.plots[0].series):
                if kind == "line":
                    series_.format.line.color.rgb = self._rgb(colors[i % 4])
                else:
                    series_.format.fill.solid()
                    series_.format.fill.fore_color.rgb = self._rgb(colors[i % 4])
        if takeaway:
            self._takeaway(s, takeaway, 6.05)
        return s

    def closing(self, heading="Thank you", subtitle=""):
        return self.title(heading, subtitle)

    def save(self, path):
        self.prs.save(path)
        return path
