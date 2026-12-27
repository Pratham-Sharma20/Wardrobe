from __future__ import annotations
from typing import Iterable
from .models import ColorPair, WardrobeItemOut, WardrobeOutfitOut

CATEGORY_TO_ROLE = {
    "top": "top",
    "bottom": "bottom",
    "traditional-bottom": "bottom",
    "one-piece": "one-piece",
    "fusion-set": "one-piece",
    "kurta": "kurta",
    "saree": "saree",
    "blouse": "blouse",
    "lehenga": "lehenga",
    "choli": "choli",
    "dupatta": "dupatta",
    "layer": "layer",
    "footwear": "footwear",
    "accessory": "accessory",
}

NEUTRAL_COLORS = {"black", "white", "ivory", "beige", "grey", "navy", "brown", "gold", "silver"}

WEATHER_TO_SEASON = {
    "hot": "summer",
    "warm": "spring",
    "rainy": "monsoon",
    "cool": "autumn",
    "cold": "winter",
}


def _matches_context(
    item: WardrobeItemOut,
    occasion: str,
    effective_season: str,
    comfort: list[str],
    is_footwear: bool = False,
) -> bool:
    if occasion != "any" and item.occasions and occasion not in item.occasions:
        return False
    if (
        effective_season != "any"
        and item.seasons
        and "all-season" not in item.seasons
        and effective_season not in item.seasons
    ):
        return False
    if comfort:
        item_comfort = set(item.comfort)
        for req in comfort:
            if req == "flat-comfort" and not is_footwear:
                continue
            if req not in item_comfort:
                return False
    return True


def _score_colors(items: Iterable[WardrobeItemOut], color_pairs: list[ColorPair]) -> int:
    colors = [i.color for i in items]
    non_neutrals = [c for c in colors if c not in NEUTRAL_COLORS]
    if len(non_neutrals) <= 1:
        return 15
    pair_map = {(p.a, p.b): p.rating for p in color_pairs}
    pair_map.update({(p.b, p.a): p.rating for p in color_pairs})

    score = 0
    count = 0
    for i in range(len(non_neutrals)):
        for j in range(i + 1, len(non_neutrals)):
            c1, c2 = non_neutrals[i], non_neutrals[j]
            count += 1
            if c1 == c2:
                score += 12
            else:
                rating = pair_map.get((c1, c2))
                if rating == "great":
                    score += 14
                elif rating == "good":
                    score += 9
                elif rating == "clash":
                    score -= 8
                else:
                    score += 4
    return round(score / max(1, count))


def generate_server_recommendations(
    items: list[WardrobeItemOut],
    outfits: list[WardrobeOutfitOut],
    color_pairs: list[ColorPair],
    *,
    occasion: str = "any",
    season: str = "any",
    weather: str = "any",
    comfort: list[str] | None = None,
    limit: int = 5,
) -> dict:
    comfort_list = comfort or []
    clean = [i for i in items if not i.archived and not i.inLaundry]
    if not clean:
        return {
            "status": "no_matches",
            "outfits": [],
            "message": "No clean, unarchived items available.",
        }

    effective_season = season if season != "any" else WEATHER_TO_SEASON.get(weather, "any")

    def pool(role: str, is_footwear: bool = False) -> list[WardrobeItemOut]:
        return [
            i
            for i in clean
            if CATEGORY_TO_ROLE.get(i.category, "accessory") == role
            and _matches_context(i, occasion, effective_season, comfort_list, is_footwear)
        ]

    tops = pool("top")
    bottoms = pool("bottom")
    one_pieces = pool("one-piece")
    sarees = pool("saree")
    blouses = pool("blouse")
    kurtas = pool("kurta")
    lehengas = pool("lehenga")
    cholis = pool("choli")

    candidates: list[tuple[str, str, list[WardrobeItemOut]]] = []
    for t in tops:
        for b in bottoms:
            candidates.append(("Separates", f"sep:{t.id}+{b.id}", [t, b]))
    for op in one_pieces:
        candidates.append(("One-piece", f"one:{op.id}", [op]))
    for s in sarees:
        for bl in blouses:
            candidates.append(("Saree", f"saree:{s.id}+{bl.id}", [s, bl]))
    for k in kurtas:
        for b in bottoms:
            candidates.append(("Kurta", f"kurta:{k.id}+{b.id}", [k, b]))
    for le in lehengas:
        for ch in cholis:
            candidates.append(("Lehenga", f"lehenga:{le.id}+{ch.id}", [le, ch]))

    if not candidates:
        return {
            "status": "no_matches",
            "outfits": [],
            "message": "No clean, unarchived outfits match the selected filters.",
        }

    disliked_sigs = {o.signature for o in outfits if o.feedback == "dislike"}
    liked_sigs = {o.signature for o in outfits if o.feedback == "like"}

    scored = []
    for outfit_type, base_key, core in candidates:
        sig = "|".join(sorted(i.id for i in core))
        if sig in disliked_sigs:
            continue
        score = _score_colors(core, color_pairs)
        if sig in liked_sigs:
            score += 18
        scored.append(
            {
                "id": f"srv-{sig}",
                "outfitType": outfit_type,
                "signature": sig,
                "baseKey": base_key,
                "itemIds": [i.id for i in core],
                "items": [i.model_dump() for i in core],
                "score": score,
                "explanation": f"Rule-based ({outfit_type}): Server-verified clean match",
            }
        )

    scored.sort(key=lambda x: x["score"], reverse=True)
    selected = []
    used_bases = set()
    usage: dict[str, int] = {}

    for cand in scored:
        if cand["baseKey"] in used_bases:
            continue
        if any(usage.get(item_id, 0) >= 2 for item_id in cand["itemIds"]):
            continue
        used_bases.add(cand["baseKey"])
        for item_id in cand["itemIds"]:
            usage[item_id] = usage.get(item_id, 0) + 1
        selected.append(cand)
        if len(selected) >= limit:
            break

    return {"status": "ok", "outfits": selected, "message": None}
