import json
from pathlib import Path

PALETTE = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
COLOR_FAMILIES = {color["id"]: color["family"] for color in PALETTE["colors"]}
