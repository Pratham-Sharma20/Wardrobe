import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  calculateCostPerWear,
  getNeglectedItems,
  getWardrobeStats,
} from '../src/engine/analytics.js';

test('calculateCostPerWear returns null unless valid price and wearCount > 0 exist', () => {
  assert.equal(calculateCostPerWear(null, 5), null);
  assert.equal(calculateCostPerWear(undefined, 5), null);
  assert.equal(calculateCostPerWear(50, 0), null);
  assert.equal(calculateCostPerWear(-10, 2), null);
  assert.equal(calculateCostPerWear(60, 3), 20);
  assert.equal(calculateCostPerWear(0, 2), 0);
});

test('getNeglectedItems counts from createdAt when never worn and respects custom threshold', () => {
  const now = new Date('2026-12-27T12:00:00Z');
  const items = [
    {
      id: '1',
      name: 'Recent',
      wearCount: 3,
      lastWornAt: '2026-12-20T12:00:00Z',
      createdAt: '2026-10-01T12:00:00Z',
      archived: false,
    },
    {
      id: '2',
      name: 'Old worn',
      wearCount: 2,
      lastWornAt: '2026-11-01T12:00:00Z',
      createdAt: '2026-09-01T12:00:00Z',
      archived: false,
    },
    {
      id: '3',
      name: 'Unworn old',
      wearCount: 0,
      lastWornAt: null,
      createdAt: '2026-11-10T12:00:00Z', // 47 days ago
      archived: false,
    },
    {
      id: '4',
      name: 'Unworn brand new',
      wearCount: 0,
      lastWornAt: null,
      createdAt: '2026-12-25T12:00:00Z', // 2 days ago
      archived: false,
    },
    {
      id: '5',
      name: 'Archived old',
      wearCount: 0,
      lastWornAt: null,
      createdAt: '2026-01-01T12:00:00Z',
      archived: true,
    },
  ];

  // At 30 days: Old worn (56d) and Unworn old (47d) are neglected; brand new (2d) and archived are excluded
  const neglected30 = getNeglectedItems(items, { daysThreshold: 30, now });
  assert.deepEqual(
    neglected30.map((n) => n.item.id),
    ['2', '3']
  );

  // At 50 days: only Old worn (56d)
  const neglected50 = getNeglectedItems(items, { daysThreshold: 50, now });
  assert.deepEqual(
    neglected50.map((n) => n.item.id),
    ['2']
  );

  const stats = getWardrobeStats(items, [{ id: 'o1', saved: true, feedback: 'like' }], {
    daysThreshold: 30,
    now,
  });
  assert.equal(stats.totalItems, 5);
  assert.equal(stats.activeCount, 4);
  assert.equal(stats.archivedCount, 1);
  assert.equal(stats.neglectedCount, 2);
});
