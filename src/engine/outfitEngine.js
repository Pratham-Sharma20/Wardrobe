import {
  CATEGORY_MAP,
  COLOR_MAP,
  DEFAULT_COLOR_PAIRS,
  WEATHER_OPTIONS,
} from '../data/constants.js';
import { daysSinceDate } from './analytics.js';

export function getItemRole(item) {
  return CATEGORY_MAP[item?.category]?.role ?? 'accessory';
}

export function buildOutfitSignature(items) {
  return items
    .map((item) => item.id)
    .sort()
    .join('|');
}

function lookupColorPair(a, b, colorPairs) {
  return colorPairs.find(
    (p) => (p.a === a && p.b === b) || (p.a === b && p.b === a)
  );
}

/**
 * Rule-based color compatibility scorer:
 * - Neutrals match anything
 * - Editable colorPairs table defines other pairs (great / good / clash)
 */
export function scoreColorCompatibility(items, colorPairs = DEFAULT_COLOR_PAIRS) {
  const colors = items.map((item) => COLOR_MAP[item.color]).filter(Boolean);

  if (colors.length < 2) {
    return { score: 8, reason: 'Single-piece color palette' };
  }

  const nonNeutrals = colors.filter((c) => c.family !== 'neutral');
  const uniqueIds = new Set(colors.map((c) => c.id));

  if (uniqueIds.size === 1) {
    return { score: 13, reason: `Monochrome ${colors[0].label.toLowerCase()} harmony` };
  }

  if (nonNeutrals.length === 0) {
    return { score: 15, reason: 'Classic all-neutral palette (neutrals match anything)' };
  }

  if (nonNeutrals.length === 1) {
    return {
      score: 15,
      reason: `Neutral base paired with ${nonNeutrals[0].label.toLowerCase()}`,
    };
  }

  // Evaluate all non-neutral pairs against the editable color table
  let pairScore = 0;
  let pairCount = 0;
  let hasGreat = false;
  let hasClash = false;

  for (let i = 0; i < nonNeutrals.length; i += 1) {
    for (let j = i + 1; j < nonNeutrals.length; j += 1) {
      const c1 = nonNeutrals[i];
      const c2 = nonNeutrals[j];
      pairCount += 1;

      if (c1.id === c2.id) {
        pairScore += 12;
        continue;
      }

      const entry = lookupColorPair(c1.id, c2.id, colorPairs);
      if (entry) {
        if (entry.rating === 'great') {
          pairScore += 14;
          hasGreat = true;
        } else if (entry.rating === 'good') {
          pairScore += 9;
        } else if (entry.rating === 'clash') {
          pairScore -= 8;
          hasClash = true;
        }
      } else if (c1.family === c2.family) {
        pairScore += 7;
      } else {
        pairScore += 2;
      }
    }
  }

  const avg = Math.round(pairScore / Math.max(1, pairCount));
  if (hasClash) {
    return { score: avg, reason: 'Bold color pair (marked as clash in color table)' };
  }
  if (hasGreat) {
    return { score: avg, reason: 'High-compatibility color pair from your color table' };
  }
  const families = new Set(nonNeutrals.map((c) => c.family));
  if (families.size === 1) {
    return { score: avg, reason: `Coordinated ${nonNeutrals[0].family}-toned palette` };
  }
  return { score: avg, reason: 'Balanced color pairing' };
}

function resolveEffectiveSeason(season, weather) {
  if (season && season !== 'any') return season;
  if (weather && weather !== 'any') {
    const match = WEATHER_OPTIONS.find((w) => w.id === weather);
    return match?.mapsToSeason ?? 'any';
  }
  return 'any';
}

function matchesOccasion(item, occasion) {
  if (!occasion || occasion === 'any') return { matches: true, explicit: false };
  const list = item.occasions ?? [];
  if (list.length === 0) return { matches: true, explicit: false };
  return { matches: list.includes(occasion), explicit: list.includes(occasion) };
}

function matchesSeason(item, effectiveSeason) {
  if (!effectiveSeason || effectiveSeason === 'any') return { matches: true, explicit: false };
  const list = item.seasons ?? [];
  if (list.length === 0 || list.includes('all-season')) {
    return { matches: true, explicit: list.includes(effectiveSeason) };
  }
  return { matches: list.includes(effectiveSeason), explicit: list.includes(effectiveSeason) };
}

function matchesComfort(item, comfortFilters, isFootwear = false) {
  if (!comfortFilters || comfortFilters.length === 0) return true;
  const itemComfort = new Set(item.comfort ?? []);
  return comfortFilters.every((req) => {
    if (req === 'flat-comfort' && !isFootwear) return true;
    return itemComfort.has(req);
  });
}

function scoreRecency(items, now) {
  let total = 0;
  let hasUnwornOrNeglected = false;

  for (const item of items) {
    const wearCount = item.wearCount ?? 0;
    const days = daysSinceDate(item.lastWornAt, now);
    if (wearCount === 0 || days === null) {
      total += 12;
      hasUnwornOrNeglected = true;
    } else if (days >= 14) {
      total += 9;
      hasUnwornOrNeglected = true;
    } else if (days >= 7) {
      total += 4;
    } else if (days < 2) {
      total -= 8;
    }
  }

  const avg = Math.round(total / Math.max(1, items.length));
  return {
    score: avg,
    reason: hasUnwornOrNeglected
      ? 'Prioritizes unworn or less-recently worn pieces'
      : 'Balances recent rotation',
  };
}

function scoreFeedback(items, signature, feedbackOutfits) {
  let score = 0;
  let note = null;

  const exactMatch = feedbackOutfits.find((o) => o.signature === signature);
  if (exactMatch?.feedback === 'dislike') {
    return { score: -100, excluded: true, reason: 'Previously disliked combination' };
  }
  if (exactMatch?.feedback === 'like') {
    score += 18;
    note = 'Boosted by your previous like';
  }

  const itemIds = new Set(items.map((i) => i.id));
  let likedOverlap = 0;
  let dislikedOverlap = 0;

  for (const outfit of feedbackOutfits) {
    const overlap = (outfit.itemIds ?? []).some((id) => itemIds.has(id));
    if (!overlap) continue;
    if (outfit.feedback === 'like') likedOverlap += 1;
    if (outfit.feedback === 'dislike') dislikedOverlap += 1;
  }

  score += likedOverlap * 3 - dislikedOverlap * 4;
  if (!note && likedOverlap > 0) {
    note = 'Includes pieces from liked outfits';
  }

  return { score, excluded: false, reason: note };
}

function deterministicJitter(signature, seed) {
  if (!seed) return 0;
  let hash = seed;
  for (let i = 0; i < signature.length; i += 1) {
    hash = (hash * 31 + signature.charCodeAt(i)) % 997;
  }
  return (hash % 11) - 5;
}

/**
 * Generates up to 5 varied rule-based outfits across all 5 outfit types:
 * Separates, One-piece, Saree, Kurta, Lehenga.
 * Enforces max 2 appearances per item when the closet allows it.
 */
export function generateOutfits(
  items,
  {
    occasion = 'any',
    season = 'any',
    weather = 'any',
    comfort = [],
    feedbackOutfits = [],
    colorPairs = DEFAULT_COLOR_PAIRS,
    limit = 5,
    seed = 0,
    now = new Date(),
  } = {}
) {
  if (!items || items.length === 0) {
    return {
      status: 'empty_wardrobe',
      outfits: [],
      message: 'Your closet is empty. Add items to generate outfits.',
    };
  }

  const activeItems = items.filter((item) => !item.archived);
  if (activeItems.length === 0) {
    return {
      status: 'all_archived',
      outfits: [],
      message: 'All items in your closet are archived. Unarchive items to generate outfits.',
    };
  }

  const cleanItems = activeItems.filter((item) => !item.inLaundry);
  if (cleanItems.length === 0) {
    return {
      status: 'all_in_laundry',
      outfits: [],
      message: 'All active items in your closet are currently marked as in laundry.',
    };
  }

  const effectiveSeason = resolveEffectiveSeason(season, weather);

  const byRole = (pool, role) => pool.filter((i) => getItemRole(i) === role);

  const cleanTops = byRole(cleanItems, 'top');
  const cleanBottoms = byRole(cleanItems, 'bottom');
  const cleanOnePieces = byRole(cleanItems, 'one-piece');
  const cleanSarees = byRole(cleanItems, 'saree');
  const cleanBlouses = byRole(cleanItems, 'blouse');
  const cleanKurtas = byRole(cleanItems, 'kurta');
  const cleanLehengas = byRole(cleanItems, 'lehenga');
  const cleanCholis = byRole(cleanItems, 'choli');

  const hasAnyBaseInClean =
    (cleanTops.length > 0 && cleanBottoms.length > 0) ||
    cleanOnePieces.length > 0 ||
    (cleanSarees.length > 0 && cleanBlouses.length > 0) ||
    (cleanKurtas.length > 0 && cleanBottoms.length > 0) ||
    (cleanLehengas.length > 0 && cleanCholis.length > 0);

  if (!hasAnyBaseInClean) {
    const missingHints = [];
    if (cleanSarees.length > 0 && cleanBlouses.length === 0) {
      missingHints.push('Saree needs a clean Blouse');
    }
    if (cleanKurtas.length > 0 && cleanBottoms.length === 0) {
      missingHints.push('Kurta needs a clean Bottom');
    }
    if (cleanLehengas.length > 0 && cleanCholis.length === 0) {
      missingHints.push('Lehenga needs a clean Choli');
    }
    if (cleanTops.length > 0 && cleanBottoms.length === 0) {
      missingHints.push('Top needs a clean Bottom');
    }
    if (cleanBottoms.length > 0 && cleanTops.length === 0 && cleanKurtas.length === 0) {
      missingHints.push('Bottom needs a clean Top or Kurta');
    }

    const detail = missingHints.length > 0 ? ` (${missingHints.join('; ')}.)` : '';
    return {
      status: 'insufficient_items',
      outfits: [],
      message: `Not enough matching clean pieces to form a complete outfit.${detail}`,
    };
  }

  const filterItem = (item, isFootwear = false) =>
    matchesOccasion(item, occasion).matches &&
    matchesSeason(item, effectiveSeason).matches &&
    matchesComfort(item, comfort, isFootwear);

  const tops = cleanTops.filter((i) => filterItem(i));
  const bottoms = cleanBottoms.filter((i) => filterItem(i));
  const onePieces = cleanOnePieces.filter((i) => filterItem(i));
  const sarees = cleanSarees.filter((i) => filterItem(i));
  const blouses = cleanBlouses.filter((i) => filterItem(i));
  const kurtas = cleanKurtas.filter((i) => filterItem(i));
  const lehengas = cleanLehengas.filter((i) => filterItem(i));
  const cholis = cleanCholis.filter((i) => filterItem(i));

  const layers = cleanItems.filter((i) => getItemRole(i) === 'layer' && filterItem(i));
  const dupattas = cleanItems.filter((i) => getItemRole(i) === 'dupatta' && filterItem(i));
  const footwears = cleanItems.filter((i) => getItemRole(i) === 'footwear' && filterItem(i, true));
  const accessories = cleanItems.filter((i) => getItemRole(i) === 'accessory' && filterItem(i));

  const candidates = [];

  // 1. Separates: Top + Bottom
  for (const top of tops) {
    for (const bottom of bottoms) {
      candidates.push({
        outfitType: 'Separates',
        baseKey: `sep:${top.id}+${bottom.id}`,
        coreItems: [top, bottom],
        optionalLayerPool: layers,
      });
    }
  }

  // 2. One-piece: Dress / Jumpsuit / Fusion Set
  for (const onePiece of onePieces) {
    candidates.push({
      outfitType: 'One-piece',
      baseKey: `one:${onePiece.id}`,
      coreItems: [onePiece],
      optionalLayerPool: layers,
    });
  }

  // 3. Saree: Saree + Blouse
  for (const saree of sarees) {
    for (const blouse of blouses) {
      candidates.push({
        outfitType: 'Saree',
        baseKey: `saree:${saree.id}+${blouse.id}`,
        coreItems: [saree, blouse],
        optionalLayerPool: [],
      });
    }
  }

  // 4. Kurta: Kurta + Bottom (+ optional Dupatta)
  for (const kurta of kurtas) {
    for (const bottom of bottoms) {
      candidates.push({
        outfitType: 'Kurta',
        baseKey: `kurta:${kurta.id}+${bottom.id}`,
        coreItems: [kurta, bottom],
        optionalLayerPool: dupattas,
      });
    }
  }

  // 5. Lehenga: Lehenga + Choli (+ optional Dupatta)
  for (const lehenga of lehengas) {
    for (const choli of cholis) {
      candidates.push({
        outfitType: 'Lehenga',
        baseKey: `lehenga:${lehenga.id}+${choli.id}`,
        coreItems: [lehenga, choli],
        optionalLayerPool: dupattas,
      });
    }
  }

  if (candidates.length === 0) {
    const reasons = [];
    if (occasion !== 'any') reasons.push(`occasion "${occasion}"`);
    if (effectiveSeason !== 'any') reasons.push(`season/weather "${effectiveSeason}"`);
    if (comfort.length > 0) reasons.push(`comfort (${comfort.join(', ')})`);

    const missingPairs = [];
    if (sarees.length > 0 && blouses.length === 0) missingPairs.push('Blouse for Saree');
    if (kurtas.length > 0 && bottoms.length === 0) missingPairs.push('Bottom for Kurta');
    if (lehengas.length > 0 && cholis.length === 0) missingPairs.push('Choli for Lehenga');

    const pairNote = missingPairs.length > 0 ? ` Missing matching ${missingPairs.join(', ')}.` : '';
    const constraintNote =
      reasons.length > 0 ? ` Blocking constraints: ${reasons.join(', ')}.` : '';

    return {
      status: 'no_matches',
      outfits: [],
      message: `No clean, unarchived outfits match your current filters.${constraintNote}${pairNote}`,
    };
  }

  const preferLayer =
    effectiveSeason === 'winter' ||
    effectiveSeason === 'autumn' ||
    effectiveSeason === 'monsoon' ||
    comfort.includes('modest') ||
    comfort.includes('warm-layer');

  const scoredCandidates = [];

  for (const candidate of candidates) {
    const outfitItems = [...candidate.coreItems];

    if (candidate.optionalLayerPool.length > 0) {
      const bestLayer = pickBestOptional(outfitItems, candidate.optionalLayerPool, preferLayer, colorPairs);
      if (bestLayer && (preferLayer || bestLayer.bonus >= 10)) {
        outfitItems.push(bestLayer.item);
      }
    }

    if (footwears.length > 0) {
      const bestFootwear = pickBestOptional(outfitItems, footwears, true, colorPairs);
      if (bestFootwear) {
        outfitItems.push(bestFootwear.item);
      }
    }

    if (accessories.length > 0) {
      const bestAccessory = pickBestOptional(outfitItems, accessories, false, colorPairs);
      if (bestAccessory && bestAccessory.bonus >= 10) {
        outfitItems.push(bestAccessory.item);
      }
    }

    const signature = buildOutfitSignature(outfitItems);
    const feedbackResult = scoreFeedback(outfitItems, signature, feedbackOutfits);
    if (feedbackResult.excluded) continue;

    const colorResult = scoreColorCompatibility(outfitItems, colorPairs);
    const recencyResult = scoreRecency(outfitItems, now);

    let contextBonus = 0;
    for (const item of candidate.coreItems) {
      if (matchesOccasion(item, occasion).explicit) contextBonus += 4;
      if (matchesSeason(item, effectiveSeason).explicit) contextBonus += 4;
    }

    const totalScore =
      colorResult.score +
      recencyResult.score +
      feedbackResult.score +
      contextBonus +
      deterministicJitter(signature, seed);

    const reasons = [`${candidate.outfitType} rule`, colorResult.reason];
    if (occasion !== 'any') reasons.push(`Matches ${occasion} occasion`);
    if (effectiveSeason !== 'any') reasons.push(`Fits ${effectiveSeason} weather`);
    if (comfort.length > 0) {
      reasons.push(`Meets ${comfort.length} comfort/modesty preference${comfort.length > 1 ? 's' : ''}`);
    }
    reasons.push(recencyResult.reason);
    if (feedbackResult.reason) reasons.push(feedbackResult.reason);

    scoredCandidates.push({
      id: `gen-${signature}`,
      outfitType: candidate.outfitType,
      signature,
      baseKey: candidate.baseKey,
      items: outfitItems,
      itemIds: outfitItems.map((i) => i.id),
      score: totalScore,
      explanation: `Rule-based (${candidate.outfitType}): ${reasons.slice(1).join(' • ')}`,
      reasons,
    });
  }

  if (scoredCandidates.length === 0) {
    return {
      status: 'no_matches',
      outfits: [],
      message: 'All matching combinations were previously disliked. Try adjusting filters or clearing dislikes.',
    };
  }

  scoredCandidates.sort((a, b) => b.score - a.score || (a.baseKey < b.baseKey ? -1 : a.baseKey > b.baseKey ? 1 : 0));

  // Pass 1: Enforce distinct baseKey AND max 2 appearances per item
  const selected = [];
  const usedBaseKeys = new Set();
  const itemCounts = new Map();

  for (const cand of scoredCandidates) {
    if (usedBaseKeys.has(cand.baseKey)) continue;
    const violatesCap = cand.itemIds.some((id) => (itemCounts.get(id) ?? 0) >= 2);
    if (violatesCap) continue;

    usedBaseKeys.add(cand.baseKey);
    for (const id of cand.itemIds) {
      itemCounts.set(id, (itemCounts.get(id) ?? 0) + 1);
    }
    selected.push(cand);
    if (selected.length >= limit) break;
  }

  // Pass 2: If closet is small and couldn't reach `limit` under the cap, fill remaining distinct bases
  if (selected.length < limit) {
    for (const cand of scoredCandidates) {
      if (usedBaseKeys.has(cand.baseKey)) continue;
      usedBaseKeys.add(cand.baseKey);
      selected.push(cand);
      if (selected.length >= limit) break;
    }
  }

  return {
    status: 'ok',
    outfits: selected,
    message: null,
  };
}

function pickBestOptional(currentItems, pool, requiredFeel, colorPairs) {
  let best = null;
  for (const candidate of pool) {
    if (currentItems.some((i) => i.id === candidate.id)) continue;
    const color = scoreColorCompatibility([...currentItems, candidate], colorPairs);
    const bonus = color.score + (requiredFeel ? 4 : 0);
    if (!best || bonus > best.bonus || (bonus === best.bonus && candidate.id < best.item.id)) {
      best = { item: candidate, bonus };
    }
  }
  return best;
}
