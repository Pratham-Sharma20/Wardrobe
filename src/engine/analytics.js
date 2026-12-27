/**
 * Calculates cost per wear ONLY when a valid non-negative price and wearCount > 0 exist.
 * Returns null otherwise.
 */
export function calculateCostPerWear(price, wearCount) {
  if (typeof price !== 'number' || Number.isNaN(price) || !Number.isFinite(price) || price < 0) {
    return null;
  }
  if (typeof wearCount !== 'number' || Number.isNaN(wearCount) || wearCount <= 0) {
    return null;
  }
  return price / wearCount;
}

export function formatCurrency(amount) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '—';
  return `$${amount.toFixed(2)}`;
}

export function daysSinceDate(isoDate, now = new Date()) {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const diffMs = now.getTime() - parsed.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

/**
 * Surfaces active (non-archived) items not worn in `daysThreshold` days,
 * counting from `createdAt` (date added) if never worn.
 */
export function getNeglectedItems(items, { daysThreshold = 30, now = new Date() } = {}) {
  const threshold = Math.max(1, Number(daysThreshold) || 30);

  return items
    .filter((item) => !item.archived)
    .map((item) => {
      const wearCount = item.wearCount ?? 0;
      const referenceDate = wearCount === 0 ? item.createdAt : item.lastWornAt;
      const daysSince = daysSinceDate(referenceDate, now);
      const isNeglected =
        daysSince !== null ? daysSince >= threshold : wearCount === 0;

      return {
        item,
        wearCount,
        daysSince,
        countedFrom: wearCount === 0 ? 'added' : 'last-worn',
        isNeglected,
      };
    })
    .filter((entry) => entry.isNeglected)
    .sort((a, b) => {
      const aDays = a.daysSince ?? Infinity;
      const bDays = b.daysSince ?? Infinity;
      return bDays - aDays;
    });
}

export function getWardrobeStats(items, outfits, { daysThreshold = 30, now = new Date() } = {}) {
  const activeItems = items.filter((item) => !item.archived);
  const archivedCount = items.length - activeItems.length;
  const inLaundryCount = activeItems.filter((item) => item.inLaundry).length;
  const cleanCount = activeItems.length - inLaundryCount;
  const totalWears = items.reduce((sum, item) => sum + (item.wearCount ?? 0), 0);
  const neglectedCount = getNeglectedItems(items, { daysThreshold, now }).length;
  const savedOutfitsCount = outfits.filter((o) => o.saved).length;
  const likedOutfitsCount = outfits.filter((o) => o.feedback === 'like').length;

  return {
    totalItems: items.length,
    activeCount: activeItems.length,
    archivedCount,
    cleanCount,
    inLaundryCount,
    totalWears,
    neglectedCount,
    savedOutfitsCount,
    likedOutfitsCount,
  };
}
