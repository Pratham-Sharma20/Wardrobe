from __future__ import annotations
from datetime import datetime, timezone
from itertools import combinations
from math import floor
from .palette import COLOR_FAMILIES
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


def _mean(scores):
    # JavaScript Math.round resolves half points toward positive infinity.
    return floor(sum(scores) / len(scores) + 0.5)


def _score_colors(items, ratings):
    colors = [item.color for item in items if item.color in COLOR_FAMILIES]
    if len(colors) < 2:
        return 8
    if len(set(colors)) == 1:
        return 13
    accents = [color for color in colors if COLOR_FAMILIES[color] != "neutral"]
    if len(accents) <= 1:
        return 15
    scores = []
    for a, b in combinations(accents, 2):
        if a == b:
            scores.append(12)
        else:
            scores.append(ratings.get(frozenset((a, b)), 7 if COLOR_FAMILIES[a] == COLOR_FAMILIES[b] else 2))
    return _mean(scores)


def _wear_score(item, now):
    if not item.wearCount or not item.lastWornAt:
        return 12
    try:
        worn = datetime.fromisoformat(item.lastWornAt)
        if worn.tzinfo is None:
            worn = worn.replace(tzinfo=timezone.utc)
        days = (now - worn).days
    except ValueError:
        return 12
    if days >= 14:
        return 9
    if days >= 7:
        return 4
    return -8 if days < 2 else 0


def _js_key(value):
    return value.encode("utf-16-be", errors="surrogatepass")


def _jitter(signature, seed):
    if not seed:
        return 0
    data = _js_key(signature)
    for index in range(0, len(data), 2):
        seed = (seed * 31 + int.from_bytes(data[index:index + 2], "big")) % 997
    return seed % 11 - 5


def _add_optional(pieces, options, preferred, always, ratings):
    best = None
    best_bonus = None
    for item in options:
        bonus = _score_colors([*pieces, item], ratings) + (4 if preferred else 0)
        if best is None or bonus > best_bonus or (bonus == best_bonus and _js_key(item.id) < _js_key(best.id)):
            best = item
            best_bonus = bonus
    if best is not None and (always or best_bonus >= 10):
        pieces.append(best)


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
    seed: int = 0,
    now: datetime | None = None,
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

    ratings = {}
    for pair in color_pairs:
        ratings.setdefault(frozenset((pair.a, pair.b)), {"great": 14, "good": 9, "clash": -8}[pair.rating])
    now = now or datetime.now(timezone.utc)
    prefer_layer = effective_season in {"winter", "autumn", "monsoon"} or bool({"warm-layer", "modest"}.intersection(comfort_list))
    layers = pool("layer")
    dupattas = pool("dupatta")
    shoes = pool("footwear", is_footwear=True)
    accessories = pool("accessory")
    exact = {}
    for outfit in outfits:
        exact.setdefault(outfit.signature, outfit.feedback)

    scored = []
    for outfit_type, base_key, core in candidates:
        pieces = core.copy()
        if outfit_type in ("Separates", "One-piece"):
            _add_optional(pieces, layers, prefer_layer, prefer_layer, ratings)
        elif outfit_type in ("Kurta", "Lehenga"):
            _add_optional(pieces, dupattas, prefer_layer, prefer_layer, ratings)
        _add_optional(pieces, shoes, True, True, ratings)
        _add_optional(pieces, accessories, False, False, ratings)
        ids = {item.id for item in pieces}
        sig = "|".join(sorted(ids, key=_js_key))
        if exact.get(sig) == "dislike":
            continue
        score = _score_colors(pieces, ratings) + _mean([_wear_score(item, now) for item in pieces])
        score += 18 if exact.get(sig) == "like" else 0
        for outfit in outfits:
            if not ids.isdisjoint(outfit.itemIds):
                score += {"like": 3, "dislike": -4}.get(outfit.feedback, 0)
        for item in core:
            if occasion != "any" and occasion in item.occasions:
                score += 4
            if effective_season != "any" and effective_season in item.seasons:
                score += 4
        score += _jitter(sig, seed)
        scored.append(
            {
                "id": f"srv-{sig}",
                "outfitType": outfit_type,
                "signature": sig,
                "baseKey": base_key,
                "itemIds": [i.id for i in pieces],
                "items": pieces,
                "score": score,
                "explanation": f"Rule-based ({outfit_type}): Server-verified clean match",
            }
        )

    if not scored:
        return {"status": "no_matches", "outfits": [], "message": "All matching combinations were previously disliked."}
    scored.sort(key=lambda x: (-x["score"], _js_key(x["baseKey"])))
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

    for cand in scored:
        if len(selected) >= limit:
            break
        if cand["baseKey"] not in used_bases:
            selected.append(cand)
            used_bases.add(cand["baseKey"])

    for outfit in selected:
        outfit["items"] = [item.model_dump() for item in outfit["items"]]
    return {"status": "ok", "outfits": selected, "message": None}
