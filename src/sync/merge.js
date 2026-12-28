export function sameRecord(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && sameRecord(a[key], b[key]));
}

// Overlapping edits and delete-versus-edit require a choice. Disjoint fields merge.
export function mergeRecord(base, local, cloud) {
  if (sameRecord(local, cloud) || sameRecord(cloud, base)) return { value: local };
  if (sameRecord(local, base)) return { value: cloud };
  if (!base || !local || !cloud) return { conflict: true };
  const result = { ...cloud };
  // Distinct wear events increment both replicas from the same count.
  const oldCount = base.wearCount ?? 0;
  const separateWears = local.wearCount > oldCount && cloud.wearCount > oldCount
    && local.lastWornAt !== cloud.lastWornAt && local.lastWornAt !== base.lastWornAt
    && cloud.lastWornAt !== base.lastWornAt;
  for (const key of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (separateWears && key === 'wearCount') {
      result.wearCount = local.wearCount + cloud.wearCount - oldCount;
      continue;
    }
    if (separateWears && key === 'lastWornAt') {
      result.lastWornAt = [local.lastWornAt, cloud.lastWornAt].sort().at(-1);
      continue;
    }
    if (sameRecord(local[key], base[key])) continue;
    if (!sameRecord(cloud[key], base[key]) && !sameRecord(local[key], cloud[key])) {
      if (key === 'createdAt' && !base.createdAt) {
        result[key] = [local[key], cloud[key]].sort()[0];
        continue;
      }
      if (key === 'updatedAt') {
        result[key] = [local[key], cloud[key]].sort().at(-1);
        continue;
      }
      return { conflict: true };
    }
    if (Object.hasOwn(local, key)) result[key] = local[key];
    else delete result[key];
  }
  return { value: result };
}
