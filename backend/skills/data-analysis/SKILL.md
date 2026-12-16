# Skill: data analysis and charts (pandas + matplotlib)

## Recipe
```python
import pandas as pd
import matplotlib
matplotlib.use("Agg")                      # no display available
import matplotlib.pyplot as plt

df = pd.read_csv("data.csv")               # or pd.read_excel("data.xlsx"), pd.DataFrame(list_of_dicts)
print(df.shape); print(df.dtypes); print(df.head(5)); print(df.isna().sum())

summary = df.groupby("region", as_index=False).agg(units=("units", "sum"), revenue=("revenue", "sum")).sort_values("revenue", ascending=False)
print(summary.to_string(index=False))

fig, ax = plt.subplots(figsize=(8, 4.5))
ax.bar(summary["region"], summary["revenue"], color="#1F3A5F")
ax.set_title("Revenue by region"); ax.set_xlabel("Region"); ax.set_ylabel("Revenue ($)")
ax.bar_label(ax.containers[0], fmt="%.0f", padding=2)
fig.tight_layout(); fig.savefig("revenue.png", dpi=150); plt.close(fig)
summary.to_csv("summary.csv", index=False)
```

## Practice
- Look first (shape, dtypes, missing values, duplicates) before computing; say what you cleaned.
- One message per chart; label axes with units, give it a title, avoid 3D and pie charts with many slices; use `figsize` about (8, 4.5).
- Report findings with concrete numbers from the data, not from memory. Mention sample size and caveats.
- Charts go to PNG; tables to CSV or to Excel (see the xlsx skill). To put a chart in a report, `doc.add_picture("revenue.png", width=Inches(6))` (docx), `ws.add_image` (xlsx) or `shapes.add_picture` (pptx).
- Finish with `export_file("revenue.png", ...)` and/or the spreadsheet or document.
