# Skill: fetching and extracting web data

The workspace has `requests`, `httpx`, `beautifulsoup4` and `lxml`. There is **no browser**: pages that need JavaScript will not render.

## Recipe
```python
import requests, time, json, csv
from bs4 import BeautifulSoup
from urllib.parse import urljoin
from urllib import robotparser

UA = {"User-Agent": "Mozilla/5.0 (compatible; DeepCrewBot/1.0)"}
url = "https://example.com/"

rp = robotparser.RobotFileParser(urljoin(url, "/robots.txt")); rp.read()
print("allowed by robots.txt:", rp.can_fetch(UA["User-Agent"], url))

r = requests.get(url, headers=UA, timeout=20); r.raise_for_status()
r.encoding = r.apparent_encoding or r.encoding
soup = BeautifulSoup(r.text, "lxml")
print(soup.title.string if soup.title else "(no title)")
rows = [{"title": a.get_text(strip=True), "url": urljoin(url, a["href"])} for a in soup.select("a[href]")][:50]
with open("links.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["title", "url"]); w.writeheader(); w.writerows(rows)
print(len(rows), "rows saved")
```

## Rules of the road
- Be polite: honour robots.txt, `time.sleep(1)` between requests, cap pages (for example 20), always set `timeout`.
- Prefer a site's JSON API, RSS/Atom feed, sitemap, JSON-LD (`script[type="application/ld+json"]`) or embedded state (`__NEXT_DATA__`) over scraping HTML.
- Do not scrape behind logins, paywalls or CAPTCHAs, and do not collect personal data. Say so if the task needs that.
- Print only a sample (first 5 rows, first 500 chars), never whole pages.
- Handle failures: check `status_code`, catch `requests.RequestException`, and report which URLs failed.
- Give the user the source URLs and the date fetched. Save structured results as CSV/JSON, or into an xlsx/docx using those skills, and `export_file` them.
