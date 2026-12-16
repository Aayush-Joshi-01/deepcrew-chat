"""Professional formatting for generated Word, Excel and PowerPoint files.

    from officekit.deck import Deck            # PowerPoint
    from officekit.report import Report        # Word
    from officekit.sheet import style_table    # Excel
    from officekit import svg                  # SVG diagrams
"""
from .themes import THEMES, Theme, theme

__all__ = ["THEMES", "Theme", "theme"]
