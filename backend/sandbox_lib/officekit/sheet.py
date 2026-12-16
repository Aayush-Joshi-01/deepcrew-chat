"""Excel formatting. Build the data and formulas with openpyxl, then:

    style_table(ws, title="Budget", formats={"C": "currency", "D": "currency"}, total_row=True)
    add_chart(ws, "Revenue", labels_col=1, value_cols=[4], anchor="F4")
    add_svg(ws, svg.stats([("12%", "growth")]), "F22", width_px=420)

Call style_table BEFORE add_chart: a title inserts two rows (formulas are moved with them).
"""
import datetime as dt
import io

from openpyxl.chart import BarChart, LineChart, PieChart, Reference
from openpyxl.formula.translate import Translator
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import svg as svglib
from .themes import theme as _theme

FORMATS = {"currency": '"$"#,##0.00', "number": "#,##0", "decimal": "#,##0.00", "percent": "0.0%", "date": "yyyy-mm-dd"}


def _insert_title(ws, title, subtitle, t):
    """Shift the table down two rows, moving formula references with it."""
    formulas = [(c.row, c.column, c.value) for row in ws.iter_rows() for c in row if isinstance(c.value, str) and c.value.startswith("=")]
    ws.insert_rows(1, 2)
    for r, c, formula in formulas:
        old, new = f"{get_column_letter(c)}{r}", f"{get_column_letter(c)}{r + 2}"
        ws[new] = Translator(formula, origin=old).translate_formula(new)
    ws["A1"] = title
    ws["A1"].font = Font(name="Calibri", size=16, bold=True, color=t.primary)
    ws.row_dimensions[1].height = 26
    if subtitle:
        ws["A2"] = subtitle
        ws["A2"].font = Font(size=10, italic=True, color=t.muted)


def style_table(ws, theme="slate", title="", subtitle="", formats=None, total_row=False, header_row=1):
    """Header band, row banding, borders, number formats, widths, freeze panes, filter and fit-to-width printing."""
    t = _theme("slate" if theme == "midnight" else theme)
    last_row, last_col = ws.max_row, ws.max_column
    if title and header_row == 1:
        _insert_title(ws, title, subtitle, t)
        header_row, last_row = 3, last_row + 2
    thin = Side(style="thin", color="D5DCE6")
    for row in ws.iter_rows(min_row=header_row, max_row=last_row, max_col=last_col):
        for c in row:
            i = c.row - header_row
            c.border = Border(bottom=thin, left=thin, right=thin, top=thin)
            c.alignment = Alignment(vertical="center")
            if i == 0:
                c.font = Font(bold=True, color=t.on_primary)
                c.fill = PatternFill("solid", start_color=t.primary)
                c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            elif total_row and c.row == last_row:
                c.font = Font(bold=True, color=t.ink)
                c.fill = PatternFill("solid", start_color=t.surface)
                c.border = Border(top=Side(style="medium", color=t.primary), bottom=Side(style="double", color=t.primary))
            elif i % 2 == 0:
                c.fill = PatternFill("solid", start_color=t.surface)
    for col, fmt in (formats or {}).items():
        for r in range(header_row + 1, last_row + 1):
            ws[f"{col}{r}"].number_format = FORMATS.get(fmt, fmt)
    for col in range(1, last_col + 1):
        longest = 0
        for r in range(header_row, last_row + 1):
            v = ws.cell(r, col).value
            if isinstance(v, (dt.date, dt.datetime)):
                longest = max(longest, 12)
            elif v is not None and not (isinstance(v, str) and v.startswith("=")):
                longest = max(longest, len(str(v)))
        ws.column_dimensions[get_column_letter(col)].width = min(max(longest + 4, 13), 48)
    ws.row_dimensions[header_row].height = 22
    ws.freeze_panes = ws.cell(header_row + 1, 1)
    ws.auto_filter.ref = f"A{header_row}:{get_column_letter(last_col)}{last_row - 1 if total_row else last_row}"
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation, ws.page_setup.fitToHeight = "landscape", 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = f"{header_row}:{header_row}"
    return ws


def add_chart(ws, title, labels_col, value_cols, anchor, kind="bar", header_row=None, last_row=None):
    """Chart from the styled table. header_row and last_row default to the table's (a total row is left out)."""
    header_row = header_row or (3 if ws["A1"].value and ws["A1"].font.sz == 16 else 1)
    if last_row is None:
        last_row = ws.max_row
        if str(ws.cell(last_row, labels_col).value or "").strip().lower().startswith("total"):
            last_row -= 1
    chart = {"bar": BarChart, "line": LineChart, "pie": PieChart}[kind]()
    chart.title, chart.width, chart.height = title, 18, 9
    for col in value_cols:
        chart.add_data(Reference(ws, min_col=col, min_row=header_row, max_row=last_row), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=labels_col, min_row=header_row + 1, max_row=last_row))
    if kind != "pie":
        chart.x_axis.delete = chart.y_axis.delete = False
    ws.add_chart(chart, anchor)
    return chart


def add_svg(ws, svg_text, anchor, width_px=480):
    from openpyxl.drawing.image import Image

    img = Image(io.BytesIO(svglib.to_png(svg_text, width_px * 2)))
    w, h = svglib.size_of(svg_text)
    img.width, img.height = width_px, int(width_px * h / w)
    ws.add_image(img, anchor)
