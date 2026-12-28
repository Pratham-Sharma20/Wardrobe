import base64
import json
import re
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .config import Settings, get_settings

_PALETTE_PATH = Path(__file__).with_name("palette.json")
with _PALETTE_PATH.open("r", encoding="utf-8") as _f:
    _PALETTE = json.load(_f)

VALID_COLORS = {c["id"] for c in _PALETTE["colors"]}
VALID_CATEGORIES = {
    "top",
    "bottom",
    "one-piece",
    "kurta",
    "traditional-bottom",
    "saree",
    "blouse",
    "lehenga",
    "choli",
    "dupatta",
    "fusion-set",
    "layer",
    "footwear",
    "accessory",
}
VALID_SEASONS = {"all-season", "summer", "spring", "monsoon", "autumn", "winter"}
VALID_OCCASIONS = {"casual", "work", "formal", "festive", "active", "lounge", "travel"}
VALID_COMFORT = {
    "breathable",
    "loose-fit",
    "modest",
    "sensory-friendly",
    "easy-fastening",
    "stretch",
    "warm-layer",
    "flat-comfort",
}

_DATA_URL_RE = re.compile(
    r"^data:(image/(?:png|jpeg|jpg|webp|gif|avif));base64,([A-Za-z0-9+/=\s]+)$",
    re.IGNORECASE,
)

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"

router = APIRouter(prefix="/api/ai", tags=["ai"])


class AnalyzeItemRequest(BaseModel):
    photoDataUrl: str = Field(..., min_length=20)


class AnalyzeItemResponse(BaseModel):
    name: str
    category: str
    color: str
    fabric: str
    seasons: list[str]
    occasions: list[str]
    comfort: list[str]
    tags: list[str]
    aiSummary: str = ""
    model: str = ""


class PairItemInput(BaseModel):
    id: str
    name: str = ""
    category: str = "top"
    color: str = "black"
    fabric: str = ""
    seasons: list[str] = Field(default_factory=lambda: ["all-season"])
    occasions: list[str] = Field(default_factory=lambda: ["casual"])
    comfort: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    inLaundry: bool = False
    archived: bool = False
    photoDataUrl: str | None = None


class PairOutfitsRequest(BaseModel):
    items: list[PairItemInput]
    occasion: str = "any"
    season: str = "any"
    weather: str = "any"
    limit: int = Field(default=5, ge=1, le=10)


class PairedOutfitOut(BaseModel):
    id: str
    title: str
    outfitType: str
    itemIds: list[str]
    score: int
    reasons: list[str]
    stylingNotes: str
    source: str = "ai"


class PairOutfitsResponse(BaseModel):
    outfits: list[PairedOutfitOut]
    model: str = ""


class GenerateOutfitImageRequest(BaseModel):
    items: list[PairItemInput]
    title: str = "Styled Outfit"
    stylingNotes: str = ""


class GenerateOutfitImageResponse(BaseModel):
    imageDataUrl: str
    model: str = ""


def parse_image_data_url(data_url: str) -> tuple[str, str]:
    """Validate and split a base64 image data URL into (mime_type, raw_base64)."""
    match = _DATA_URL_RE.match((data_url or "").strip())
    if not match:
        raise HTTPException(
            status_code=422,
            detail="Invalid image data URL. Expected base64-encoded PNG, JPEG, WebP, GIF, or AVIF.",
        )
    mime_type = match.group(1).lower()
    if mime_type == "image/jpg":
        mime_type = "image/jpeg"
    raw_b64 = re.sub(r"\s+", "", match.group(2))
    try:
        base64.b64decode(raw_b64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=422, detail="Malformed base64 image payload.") from exc
    return mime_type, raw_b64


def call_gemini_generate(
    *,
    model: str,
    api_key: str,
    parts: list[dict[str, Any]],
    generation_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Call the Google Gemini generateContent REST endpoint."""
    if not api_key.strip():
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured in backend/.env. Add it to enable AI analysis and outfit pairing.",
        )
    url = f"{GEMINI_API_BASE}/{model}:generateContent"
    payload: dict[str, Any] = {"contents": [{"parts": parts}]}
    if generation_config:
        payload["generationConfig"] = generation_config

    try:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(url, params={"key": api_key}, json=payload)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Failed to reach Gemini API: {exc}") from exc

    if resp.status_code >= 400:
        detail = f"Gemini API error ({resp.status_code})"
        try:
            err_json = resp.json()
            msg = err_json.get("error", {}).get("message")
            if msg:
                detail = f"Gemini API error: {msg}"
        except Exception:
            pass
        raise HTTPException(status_code=502, detail=detail)

    return resp.json()


def _extract_json_text(gemini_response: dict[str, Any]) -> dict[str, Any]:
    candidates = gemini_response.get("candidates") or []
    for cand in candidates:
        parts = (cand.get("content") or {}).get("parts") or []
        for part in parts:
            text = part.get("text")
            if isinstance(text, str) and text.strip():
                cleaned = text.strip()
                if cleaned.startswith("```"):
                    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL)
                try:
                    return json.loads(cleaned)
                except json.JSONDecodeError:
                    continue
    raise HTTPException(status_code=502, detail="AI model did not return valid JSON.")


def _sanitize_list(values: Any, allowed: set[str], fallback: list[str]) -> list[str]:
    if not isinstance(values, list):
        return list(fallback)
    filtered = [str(v).strip().lower() for v in values if str(v).strip().lower() in allowed]
    deduped = list(dict.fromkeys(filtered))
    return deduped if deduped else list(fallback)


@router.post("/analyze-item", response_model=AnalyzeItemResponse)
def analyze_item(payload: AnalyzeItemRequest):
    settings: Settings = get_settings()
    mime_type, raw_b64 = parse_image_data_url(payload.photoDataUrl)

    prompt = (
        "You are a fashion wardrobe cataloging assistant. Analyze the clothing/footwear/accessory item in this photo.\n"
        "Return ONLY a JSON object with these exact keys:\n"
        '- "name": concise 2-5 word item title (e.g. "Navy Cotton Chinos", "Ivory Handloom Kurta")\n'
        f'- "category": exactly one of {sorted(VALID_CATEGORIES)}\n'
        f'- "color": primary color, exactly one of {sorted(VALID_COLORS)}\n'
        '- "fabric": best guess of material/fabric (e.g. "Cotton", "Denim", "Silk", "Linen", "Leather", or "" if unclear)\n'
        f'- "seasons": array of 1-3 values from {sorted(VALID_SEASONS)}\n'
        f'- "occasions": array of 1-3 values from {sorted(VALID_OCCASIONS)}\n'
        f'- "comfort": array of 0-3 values from {sorted(VALID_COMFORT)}\n'
        '- "tags": array of 2-5 short lowercase descriptive tags (e.g. ["crew-neck", "relaxed", "everyday"])\n'
        '- "aiSummary": 1 short sentence describing the piece and how it wears.'
    )

    response = call_gemini_generate(
        model=settings.gemini_model,
        api_key=settings.gemini_api_key,
        parts=[
            {"text": prompt},
            {"inline_data": {"mime_type": mime_type, "data": raw_b64}},
        ],
        generation_config={"responseMimeType": "application/json", "temperature": 0.2},
    )
    data = _extract_json_text(response)

    category = str(data.get("category", "top")).strip().lower()
    if category not in VALID_CATEGORIES:
        category = "top"

    color = str(data.get("color", "black")).strip().lower()
    if color not in VALID_COLORS:
        color = "black"

    name = str(data.get("name") or "").strip() or f"{color.title()} {category.replace('-', ' ').title()}"
    fabric = str(data.get("fabric") or "").strip()
    seasons = _sanitize_list(data.get("seasons"), VALID_SEASONS, ["all-season"])
    occasions = _sanitize_list(data.get("occasions"), VALID_OCCASIONS, ["casual"])
    comfort = _sanitize_list(data.get("comfort"), VALID_COMFORT, [])
    raw_tags = data.get("tags") if isinstance(data.get("tags"), list) else []
    tags = list(dict.fromkeys(str(t).strip().lower() for t in raw_tags if str(t).strip()))[:6]
    ai_summary = str(data.get("aiSummary") or "").strip()

    return AnalyzeItemResponse(
        name=name,
        category=category,
        color=color,
        fabric=fabric,
        seasons=seasons,
        occasions=occasions,
        comfort=comfort,
        tags=tags,
        aiSummary=ai_summary,
        model=settings.gemini_model,
    )


@router.post("/pair-outfits", response_model=PairOutfitsResponse)
def pair_outfits(payload: PairOutfitsRequest):
    settings: Settings = get_settings()
    usable = [item for item in payload.items if not item.archived and not item.inLaundry]
    if len(usable) < 2:
        raise HTTPException(
            status_code=422,
            detail="Add at least 2 clean, non-archived items so AI can pair outfits.",
        )

    item_lookup = {item.id: item for item in usable}
    parts: list[dict[str, Any]] = []

    catalog_lines = []
    # Include up to 16 item images inline so Gemini can visually inspect colors, patterns & cuts
    attached_images = 0
    for item in usable:
        catalog_lines.append(
            f"- id={item.id} | name={item.name} | category={item.category} | color={item.color} "
            f"| fabric={item.fabric or 'unknown'} | seasons={','.join(item.seasons)} "
            f"| occasions={','.join(item.occasions)} | tags={','.join(item.tags)}"
        )
        if item.photoDataUrl and attached_images < 16:
            try:
                mime_type, raw_b64 = parse_image_data_url(item.photoDataUrl)
                parts.append({"text": f"Photo for item id={item.id} ({item.name}):"})
                parts.append({"inline_data": {"mime_type": mime_type, "data": raw_b64}})
                attached_images += 1
            except HTTPException:
                pass

    context_parts = []
    if payload.occasion != "any":
        context_parts.append(f"Occasion: {payload.occasion}")
    if payload.season != "any":
        context_parts.append(f"Season: {payload.season}")
    if payload.weather != "any":
        context_parts.append(f"Weather: {payload.weather}")
    context_str = "; ".join(context_parts) if context_parts else "Any occasion / everyday versatility"

    instruction = (
        "You are an expert personal wardrobe stylist. Evaluate the wardrobe items (and their photos above) "
        f"and create up to {payload.limit} cohesive outfit pairings.\n"
        f"Target context: {context_str}.\n"
        "Rules:\n"
        "- Pair 2 or more complementary items per outfit (e.g., top + bottom + optional layer/footwear/accessory, "
        "kurta + bottom + optional dupatta/footwear, saree + blouse + optional footwear, or one-piece + layer/footwear/accessory).\n"
        "- Only use item IDs from the provided list.\n"
        "- Do not repeat the exact same item combination.\n\n"
        "Wardrobe items:\n"
        + "\n".join(catalog_lines)
        + "\n\nReturn ONLY a JSON object with key \"outfits\" containing an array of objects, each with:\n"
        '- "title": short catchy outfit name (e.g. "Crisp Indigo & Ivory Work Look")\n'
        '- "outfitType": one of "Separates", "One-piece", "Kurta", "Saree", "Lehenga", "Fusion"\n'
        '- "itemIds": array of 2+ item IDs from the list\n'
        '- "score": integer 1-100 representing visual & contextual harmony\n'
        '- "reasons": array of 2-3 short bullet strings explaining why the colors, fabrics, and silhouettes pair well\n'
        '- "stylingNotes": 1-2 sentences on how to wear/style this pairing.'
    )
    parts.insert(0, {"text": instruction})

    response = call_gemini_generate(
        model=settings.gemini_model,
        api_key=settings.gemini_api_key,
        parts=parts,
        generation_config={"responseMimeType": "application/json", "temperature": 0.4},
    )
    data = _extract_json_text(response)
    raw_outfits = data.get("outfits") if isinstance(data.get("outfits"), list) else []

    outfits: list[PairedOutfitOut] = []
    seen_sigs: set[str] = set()
    for idx, entry in enumerate(raw_outfits):
        if not isinstance(entry, dict):
            continue
        raw_ids = entry.get("itemIds") if isinstance(entry.get("itemIds"), list) else []
        valid_ids = list(dict.fromkeys(str(i) for i in raw_ids if str(i) in item_lookup))
        if len(valid_ids) < 2:
            continue
        sig = "|".join(sorted(valid_ids))
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        reasons = [str(r).strip() for r in (entry.get("reasons") or []) if str(r).strip()][:4]
        if not reasons:
            reasons = ["Paired by AI stylist for color and silhouette harmony"]
        score_val = entry.get("score", 85)
        try:
            score = max(1, min(100, int(score_val)))
        except (TypeError, ValueError):
            score = 85

        outfits.append(
            PairedOutfitOut(
                id=f"ai-outfit-{idx + 1}",
                title=str(entry.get("title") or f"AI Look #{idx + 1}").strip(),
                outfitType=str(entry.get("outfitType") or "Separates").strip(),
                itemIds=valid_ids,
                score=score,
                reasons=reasons,
                stylingNotes=str(entry.get("stylingNotes") or "").strip(),
                source="ai",
            )
        )
        if len(outfits) >= payload.limit:
            break

    if not outfits:
        raise HTTPException(
            status_code=502,
            detail="AI stylist could not form valid 2+ piece outfits from the current items.",
        )

    return PairOutfitsResponse(outfits=outfits, model=settings.gemini_model)


@router.post("/generate-outfit-image", response_model=GenerateOutfitImageResponse)
def generate_outfit_image(payload: GenerateOutfitImageRequest):
    settings: Settings = get_settings()
    items_with_photos = [i for i in payload.items if i.photoDataUrl]
    if len(items_with_photos) < 2:
        raise HTTPException(
            status_code=422,
            detail="At least 2 items with photos are required to generate an AI outfit image.",
        )

    parts: list[dict[str, Any]] = [
        {
            "text": (
                f"Create a clean, high-fashion editorial flat-lay outfit styling photograph titled '{payload.title}'. "
                "Arrange the exact garments/accessories shown in the attached photos together as one cohesive, neatly styled outfit on a soft warm neutral studio background. "
                "Preserve the exact colors, patterns, and textures of each uploaded garment. "
                f"{payload.stylingNotes}"
            )
        }
    ]
    for item in items_with_photos[:6]:
        mime_type, raw_b64 = parse_image_data_url(item.photoDataUrl)
        parts.append({"text": f"Piece: {item.name} ({item.category}, {item.color})"})
        parts.append({"inline_data": {"mime_type": mime_type, "data": raw_b64}})

    response = call_gemini_generate(
        model=settings.gemini_image_model,
        api_key=settings.gemini_api_key,
        parts=parts,
        generation_config={"responseModalities": ["IMAGE", "TEXT"]},
    )

    candidates = response.get("candidates") or []
    for cand in candidates:
        cand_parts = (cand.get("content") or {}).get("parts") or []
        for part in cand_parts:
            inline = part.get("inlineData") or part.get("inline_data")
            if isinstance(inline, dict) and inline.get("data"):
                out_mime = inline.get("mimeType") or inline.get("mime_type") or "image/png"
                return GenerateOutfitImageResponse(
                    imageDataUrl=f"data:{out_mime};base64,{inline['data']}",
                    model=settings.gemini_image_model,
                )

    raise HTTPException(
        status_code=502,
        detail="Gemini image model did not return an image. Use the styled collage or check GEMINI_IMAGE_MODEL.",
    )
