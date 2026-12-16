from dataclasses import dataclass


@dataclass(frozen=True)
class Theme:
    name: str
    bg: str  # page / slide background
    surface: str  # cards, banding
    ink: str  # body text
    muted: str
    primary: str  # headings, header rows
    accent: str
    accent2: str
    on_primary: str = "FFFFFF"
    head_font: str = "Segoe UI Semibold"
    body_font: str = "Segoe UI"


THEMES = {
    "slate": Theme("slate", "FFFFFF", "F1F5F9", "1E293B", "64748B", "0F2A47", "2563EB", "F59E0B"),
    "emerald": Theme("emerald", "FFFFFF", "ECFDF5", "10261E", "5B7268", "065F46", "10B981", "F97316"),
    "plum": Theme("plum", "FFFFFF", "F5F3FF", "221B35", "6B6485", "3B2670", "7C3AED", "EC4899"),
    "midnight": Theme("midnight", "0B1220", "17223A", "E6EDF7", "93A4BF", "38BDF8", "38BDF8", "FBBF24", on_primary="0B1220"),
}


def theme(name="slate") -> Theme:
    return name if isinstance(name, Theme) else THEMES.get(name, THEMES["slate"])
