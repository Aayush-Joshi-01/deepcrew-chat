# Skill: Word documents (.docx) with python-docx

## Use officekit for a professional look (preferred)
```python
from officekit.report import Report
from officekit import svg
r = Report("Quarterly Report", subtitle="Prepared for the board", theme="slate", page="letter")   # themes: slate, emerald, plum
r.heading("Summary"); r.paragraph("Revenue grew 12% quarter over quarter.")
r.callout("Decision needed: approve the second market.")
r.heading("Details", 2); r.bullets(["North grew fastest", "Churn fell to 3%"]); r.numbered(["Approve", "Hire", "Launch"])
r.table([["Region", "Q2", "Q3"], ["North", "120", "135"], ["South", "98", "110"]])
r.svg(svg.flow(["Plan", "Build", "Ship"]), caption="Delivery process")
r.save("report.docx")
```
`r.doc` is the python-docx Document for anything else. Structure like a real report: summary first, headings, short paragraphs, a table or diagram where it helps.


Workflow: write one Python script -> run it with `run_python` -> **verify** (below) -> `export_file`.
Re-exporting the same `artifact_id` after a revision makes a new version, so reuse the id when the user asks for changes.

## Recipe
```python
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

doc = Document()

# 1. Page setup: set it explicitly (Letter for US, A4 elsewhere) and keep ~1 inch margins.
sec = doc.sections[0]
sec.page_width, sec.page_height = Inches(8.5), Inches(11)          # A4: Inches(8.27), Inches(11.69)
sec.left_margin = sec.right_margin = sec.top_margin = sec.bottom_margin = Inches(1)

# 2. Style the styles once, instead of formatting each paragraph.
normal = doc.styles["Normal"]; normal.font.name = "Calibri"; normal.font.size = Pt(11)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
for name, size in (("Title", 26), ("Heading 1", 16), ("Heading 2", 13)):
    st = doc.styles[name]; st.font.name = "Calibri"; st.font.size = Pt(size); st.font.bold = True
    st.font.color.rgb = RGBColor(0x1F, 0x3A, 0x5F)

# 3. Content.
doc.add_heading("Quarterly Report", 0)                               # level 0 = Title style
doc.add_heading("Summary", 1)
p = doc.add_paragraph("Revenue grew ")
p.add_run("12%").bold = True
p.add_run(" quarter over quarter.")
doc.add_paragraph("First point", style="List Bullet")               # real list styles, never a typed "•"
doc.add_paragraph("Step one", style="List Number")

# 4. Table with a styled header row and explicit column widths.
rows = [("Region", "Q1", "Q2"), ("North", "120", "135"), ("South", "98", "110")]
t = doc.add_table(rows=len(rows), cols=3); t.style = "Table Grid"; t.alignment = WD_TABLE_ALIGNMENT.CENTER
for r, row in enumerate(rows):
    for c, val in enumerate(row):
        cell = t.cell(r, c); cell.text = val; cell.width = Inches(2)
        if r == 0:
            cell.paragraphs[0].runs[0].bold = True
            shd = OxmlElement("w:shd"); shd.set(qn("w:val"), "clear"); shd.set(qn("w:fill"), "D9E2F3")  # CLEAR, never SOLID
            cell._tc.get_or_add_tcPr().append(shd)

# 5. Images, page breaks, footer.
# doc.add_picture("chart.png", width=Inches(6))
# doc.add_page_break()
sec.footer.paragraphs[0].text = "Confidential"
doc.save("report.docx")
```

## Pitfalls
- Separate paragraphs, not `\n`, for paragraph breaks. Use `style="List Bullet"` / `"List Number"` for lists.
- Use built-in heading styles (`add_heading`) so navigation and a table of contents work.
- Table shading: `w:val="clear"` with a fill colour. Never `solid` (renders black).
- Page numbers and a TOC are fields: insert `w:fldSimple` (`w:instr="PAGE"` / `TOC \o "1-3"`) via `OxmlElement`; Word fills them on open.
- Over a page limit? **Cut words**; do not shrink fonts below 10-11 pt or margins below ~0.75 in. Say what you cut.
- Editing an existing .docx the user supplied: open with `Document(path)`, change runs in place, save under a new name; do not rebuild it from scratch.

## Verify before exporting
```python
from docx import Document
d = Document("report.docx")
print(len(d.paragraphs), "paragraphs;", len(d.tables), "tables;", len(d.inline_shapes), "images")
for p in d.paragraphs[:15]: print(p.style.name, "|", p.text[:70])
```
Check headings are in the right order, no empty placeholder text, numbers match the source, then `export_file("report.docx", title="Quarterly Report", artifact_id="quarterly-report")`.
