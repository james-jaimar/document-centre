"""Write docker/31-dc-font-substitutes.conf from the font substitution tables.

Run from pdf-server/:  python scripts/gen_font_substitutes.py
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.services.font_check import fontconfig_aliases  # noqa: E402

target = ROOT / "docker" / "31-dc-font-substitutes.conf"
target.write_text(fontconfig_aliases(), encoding="utf-8")
print(f"wrote {target}")
