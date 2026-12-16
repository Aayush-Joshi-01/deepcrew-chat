# Skill: PowerPoint decks (.pptx) with python-pptx

## Use officekit for a professional deck (required unless the user supplies a template)
```python
from officekit.deck import Deck
from officekit import svg
d = Deck("Q3 Review", theme="slate")            # themes: slate, emerald, plum, midnight
d.title("Q3 Review", "Results and next steps", kicker="Board meeting")
d.section("Where we are", 1)
d.bullets("Growth is compounding", ["Revenue up 12%", "Churn down to 3%"], takeaway="Retention drives it")
d.diagram("How an order flows", svg.flow(["Order", "Pick", "Ship", "Invoice"]), caption="Median 26 hours")
d.cards("Three bets", [("Speed", "Ship weekly"), ("Quality", "Test first"), ("Reach", "Two new markets")])
d.diagram("Key numbers", svg.stats([("12%", "revenue growth"), ("3%", "churn")]))
d.chart("Revenue by region", ["North", "South"], {"Q3": [135, 110]}, kind="column", takeaway="North leads")
d.table("Plan", [["Milestone", "Owner", "Date"], ["Beta", "Ana", "May"]])
d.closing("Thank you", "Questions?")
d.save("review.pptx")
```
**Draw diagrams as SVG.** Use `svg.flow`, `svg.timeline`, `svg.cycle`, `svg.stats`, or write your own SVG string (self-contained,
`viewBox` set, Segoe UI, 2:1 or wider, theme colours) and pass it to `d.diagram(...)` or `d.bullets(..., svg=...)`.
A good deck: title, agenda or sections, one idea per slide with a headline that states the takeaway, a visual on at least
every third slide, at most 6 short bullets, real content (no placeholders), then a closing slide.


## Recipe
```python
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)          # 16:9

s = prs.slides.add_slide(prs.slide_layouts[0])                           # 0 title, 1 title+content, 5 title only, 6 blank
s.shapes.title.text = "Q3 Review"; s.placeholders[1].text = "Prepared for the board"

s = prs.slides.add_slide(prs.slide_layouts[1])
s.shapes.title.text = "Highlights"
tf = s.placeholders[1].text_frame; tf.text = "Revenue up 12%"
for line in ("Churn down to 3%", "Two launches shipped"):
    p = tf.add_paragraph(); p.text = line; p.level = 0
for p in tf.paragraphs:
    for r in p.runs: r.font.size = Pt(24)

s = prs.slides.add_slide(prs.slide_layouts[5]); s.shapes.title.text = "Revenue by region"
cd = CategoryChartData(); cd.categories = ["North", "South", "East"]; cd.add_series("Q3", (135, 110, 150))
s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1.6), Inches(11), Inches(5), cd)
# s.shapes.add_picture("chart.png", Inches(1), Inches(1.6), width=Inches(11))
s.notes_slide.notes_text_frame.text = "Speaker notes here."
prs.save("deck.pptx")
```

## Craft
- One idea per slide, a headline that states the takeaway, at most ~6 short bullets, body text 18 pt or larger.
- Use a chart or picture instead of a wall of numbers; keep a consistent colour palette and font.
- Placeholders are in `slide.placeholders`; inspect `[ (p.placeholder_format.idx, p.name) for p in slide.placeholders ]` if one is missing.

## Verify
```python
p = Presentation("deck.pptx"); print(len(p.slides), "slides")
for i, sl in enumerate(p.slides, 1): print(i, sl.shapes.title.text if sl.shapes.title else "(no title)")
```
Then `export_file("deck.pptx", title="Q3 Review", artifact_id="q3-review")`.
