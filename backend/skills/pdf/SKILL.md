# Skill: PDF files (reportlab to create, pypdf to read and edit)

## Create
```python
from reportlab.lib.pagesizes import letter          # or A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Image

styles = getSampleStyleSheet()
doc = SimpleDocTemplate("report.pdf", pagesize=letter, leftMargin=inch, rightMargin=inch, topMargin=inch, bottomMargin=inch, title="Report")
story = [Paragraph("Quarterly Report", styles["Title"]), Spacer(1, 12),
         Paragraph("Revenue grew <b>12%</b>. Use simple tags like &lt;b&gt;, &lt;i&gt;, &lt;br/&gt;.", styles["BodyText"])]
t = Table([["Region", "Q1", "Q2"], ["North", "120", "135"]], colWidths=[2.5*inch, 1.5*inch, 1.5*inch])
t.setStyle(TableStyle([("BACKGROUND", (0,0), (-1,0), colors.HexColor("#1F3A5F")), ("TEXTCOLOR", (0,0), (-1,0), colors.white),
                       ("GRID", (0,0), (-1,-1), 0.5, colors.grey), ("ALIGN", (1,1), (-1,-1), "RIGHT")]))
story += [Spacer(1, 12), t]
# story.append(Image("chart.png", width=6*inch, height=3.5*inch))
doc.build(story)
```
- Escape `&`, `<`, `>` in text that goes into `Paragraph` (use `xml.sax.saxutils.escape`).
- Built-in fonts have no CJK/emoji; for those register a TTF with `pdfmetrics.registerFont`.
- Long tables: pass `repeatRows=1` to `Table` so the header repeats.
- Page numbers: use `doc.build(story, onFirstPage=fn, onLaterPages=fn)` where `fn(canvas, doc)` draws `canvas.drawString(...)`.

## Read, merge, split (pypdf)
```python
from pypdf import PdfReader, PdfWriter
r = PdfReader("in.pdf"); print(len(r.pages)); print(r.pages[0].extract_text()[:500])
w = PdfWriter(); [w.add_page(p) for p in r.pages[:3]]; w.write("first3.pdf")
```
Scanned PDFs have no text layer: say so rather than guessing.

## Verify
Re-open the output with `PdfReader`, print the page count and the first lines of text from each page. Then `export_file("report.pdf", title="Report", artifact_id="report")`.
