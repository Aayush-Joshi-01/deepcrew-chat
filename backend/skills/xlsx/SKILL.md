# Skill: Excel workbooks (.xlsx) with openpyxl

## Use officekit for a professional look (preferred)
Build data and formulas with openpyxl, then style:
```python
from openpyxl import Workbook
from officekit.sheet import style_table, add_chart, add_svg
from officekit import svg
wb = Workbook(); ws = wb.active; ws.title = "Budget"
ws.append(["Item", "Qty", "Unit price", "Total"])
for i, (item, q, p) in enumerate([("Laptops", 4, 1200), ("Monitors", 6, 300)], start=2):
    ws.append([item, q, p, f"=B{i}*C{i}"])
n = ws.max_row
ws.append(["Total", f"=SUM(B2:B{n})", None, f"=SUM(D2:D{n})"])
style_table(ws, title="Team budget", subtitle="FY26", formats={"C": "currency", "D": "currency"}, total_row=True)  # FIRST
add_chart(ws, "Cost by item", labels_col=1, value_cols=[4], anchor="F4")                                           # then charts
wb.save("budget.xlsx")
```
Put assumptions and inputs on their own sheet and add a short summary sheet for larger workbooks.


Workflow: script -> `run_python` -> verify -> `export_file`. Reuse the `artifact_id` when revising, to get a new version.

## Principles
- **Use formulas for anything derived** (`ws["D2"] = "=B2*C2"`, `=SUM(D2:D20)`), not numbers you computed in Python, so the sheet stays live.
- Put assumptions (rates, targets) in their own labelled cells and reference them; no magic numbers inside formulas.
- Convention: inputs in blue font, formulas in black. Guard divisions with `=IFERROR(...)` or `IF(x=0,...)`.
- openpyxl writes formulas without cached values: Excel and LibreOffice calculate on open. So also compute the key results in Python and print them to sanity-check.

## Recipe
```python
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.chart import BarChart, LineChart, Reference

wb = Workbook(); ws = wb.active; ws.title = "Sales"
ws.append(["Region", "Units", "Price", "Revenue"])
data = [("North", 120, 9.5), ("South", 98, 9.5), ("East", 143, 9.0)]
for i, (region, units, price) in enumerate(data, start=2):
    ws.append([region, units, price, f"=B{i}*C{i}"])
last = len(data) + 1
ws.append(["Total", f"=SUM(B2:B{last})", None, f"=SUM(D2:D{last})"])

head = PatternFill("solid", start_color="1F3A5F")
for c in ws[1]:
    c.font = Font(bold=True, color="FFFFFF"); c.fill = head; c.alignment = Alignment(horizontal="center")
for c in ws[last + 1]: c.font = Font(bold=True)
for row in ws.iter_rows(min_row=2, min_col=3, max_col=4):
    for c in row: c.number_format = '#,##0.00'          # '0.0%' percentages, 'yyyy-mm-dd' dates
ws.freeze_panes = "A2"; ws.auto_filter.ref = f"A1:D{last}"
for col in range(1, 5):
    width = max(len(str(c.value or "")) for c in ws[get_column_letter(col)]) + 2
    ws.column_dimensions[get_column_letter(col)].width = min(max(width, 10), 40)

chart = BarChart(); chart.title = "Revenue by region"; chart.y_axis.title = "Revenue"
chart.add_data(Reference(ws, min_col=4, min_row=1, max_row=last), titles_from_data=True)
chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=last))
ws.add_chart(chart, "F2")
wb.save("sales.xlsx")
```
Quick dumps: `df.to_excel("out.xlsx", index=False)` with pandas, then re-open with openpyxl to style it. For a dataframe plus formulas use `ws.append` row by row.

## Pitfalls
- Do not merge cells inside data tables (breaks sorting and filters). Headers only.
- Dates must be real `datetime` objects, numbers real numbers (not strings), or formulas and sorting break.
- Sheet names: max 31 chars, no `[]:*?/\`.
- Conditional formatting: `from openpyxl.formatting.rule import CellIsRule, ColorScaleRule`. Dropdowns: `DataValidation(type="list", formula1='"A,B,C"')`.

## Verify before exporting
```python
from openpyxl import load_workbook
wb = load_workbook("sales.xlsx")
for ws in wb: print(ws.title, ws.dimensions, "formulas:", sum(1 for r in ws.iter_rows() for c in r if isinstance(c.value, str) and c.value.startswith("=")))
```
Check no `#REF!` text, headers present, totals reference the right ranges. Then `export_file("sales.xlsx", title="Sales", artifact_id="sales")`.
