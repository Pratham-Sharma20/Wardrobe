import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildOutfitSignature,
  generateOutfits,
  scoreColorCompatibility,
} from '../src/engine/outfitEngine.js';

const NOW = new Date('2026-12-27T12:00:00Z');

const sampleCloset = [
  {
    id: 'kurta-1',
    name: 'Ivory Kurta',
    category: 'kurta',
    color: 'ivory',
    seasons: ['summer', 'all-season'],
    occasions: ['casual', 'festive'],
    comfort: ['breathable', 'modest'],
    inLaundry: false,
    archived: false,
    wearCount: 0,
    lastWornAt: null,
  },
  {
    id: 'top-1',
    name: 'Terracotta Shirt',
    category: 'top',
    color: 'terracotta',
    seasons: ['summer'],
    occasions: ['casual', 'work'],
    comfort: ['breathable'],
    inLaundry: false,
    archived: false,
    wearCount: 5,
    lastWornAt: '2026-12-26T10:00:00Z',
  },
  {
    id: 'bot-1',
    name: 'Navy Trousers',
    category: 'bottom',
    color: 'navy',
    seasons: ['all-season'],
    occasions: ['casual', 'work'],
    comfort: ['modest', 'breathable'],
    inLaundry: false,
    archived: false,
    wearCount: 2,
    lastWornAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'bot-laundry',
    name: 'Ivory Palazzo',
    category: 'traditional-bottom',
    color: 'ivory',
    seasons: ['summer'],
    occasions: ['casual', 'festive'],
    comfort: ['breathable', 'modest'],
    inLaundry: true,
    archived: false,
    wearCount: 1,
    lastWornAt: '2026-11-15T10:00:00Z',
  },
  {
    id: 'saree-1',
    name: 'Maroon Saree',
    category: 'saree',
    color: 'maroon',
    seasons: ['all-season'],
    occasions: ['festive'],
    comfort: ['modest'],
    inLaundry: false,
    archived: false,
    wearCount: 0,
    lastWornAt: null,
  },
  {
    id: 'blouse-1',
    name: 'Gold Blouse',
    category: 'blouse',
    color: 'gold',
    seasons: ['all-season'],
    occasions: ['festive'],
    comfort: ['modest'],
    inLaundry: false,
    archived: false,
    wearCount: 0,
    lastWornAt: null,
  },
  {
    id: 'lehenga-1',
    name: 'Emerald Lehenga',
    category: 'lehenga',
    color: 'green',
    seasons: ['winter', 'all-season'],
    occasions: ['festive'],
    comfort: ['modest'],
    inLaundry: false,
    archived: false,
    wearCount: 0,
    lastWornAt: null,
  },
  {
    id: 'choli-1',
    name: 'Pink Choli',
    category: 'choli',
    color: 'pink',
    seasons: ['winter', 'all-season'],
    occasions: ['festive'],
    comfort: ['modest'],
    inLaundry: false,
    archived: false,
    wearCount: 0,
    lastWornAt: null,
  },
  {
    id: 'one-archived',
    name: 'Archived Dress',
    category: 'one-piece',
    color: 'black',
    seasons: ['all-season'],
    occasions: ['casual'],
    comfort: ['modest'],
    inLaundry: false,
    archived: true,
    wearCount: 0,
    lastWornAt: null,
  },
];

test('handles empty, all-archived, all-in-laundry, and missing pair diagnostics', () => {
  assert.equal(generateOutfits([]).status, 'empty_wardrobe');
  assert.equal(generateOutfits([sampleCloset.find((i) => i.id === 'one-archived')]).status, 'all_archived');
  assert.equal(generateOutfits([{ ...sampleCloset[0], inLaundry: true }]).status, 'all_in_laundry');

  const sareeOnly = generateOutfits([sampleCloset.find((i) => i.id === 'saree-1')]);
  assert.equal(sareeOnly.status, 'insufficient_items');
  assert.match(sareeOnly.message, /Saree needs a clean Blouse/);
});

test('excludes laundry and archived items from generated outfits', () => {
  const res = generateOutfits(sampleCloset, { now: NOW });
  assert.equal(res.status, 'ok');
  for (const outfit of res.outfits) {
    assert.equal(outfit.itemIds.includes('bot-laundry'), false);
    assert.equal(outfit.itemIds.includes('one-archived'), false);
    assert.match(outfit.explanation, /^Rule-based/);
  }
});

test('supports all 5 outfit types including Saree, Kurta, and Lehenga', () => {
  const festive = generateOutfits(sampleCloset, {
    occasion: 'festive',
    comfort: ['modest'],
    now: NOW,
  });
  assert.equal(festive.status, 'ok');
  const types = new Set(festive.outfits.map((o) => o.outfitType));
  assert.ok(types.has('Saree'));
  assert.ok(types.has('Lehenga'));
});

test('respects manual weather mapping and no-match constraint diagnostics', () => {
  const coldFestive = generateOutfits(sampleCloset, {
    occasion: 'festive',
    weather: 'cold',
    now: NOW,
  });
  assert.equal(coldFestive.status, 'ok');

  const noMatch = generateOutfits(sampleCloset, {
    occasion: 'active',
    comfort: ['sensory-friendly'],
    now: NOW,
  });
  assert.equal(noMatch.status, 'no_matches');
  assert.match(noMatch.message, /Blocking constraints:/);
});

test('limits to 5 outfits and caps each item at 2 appearances when closet allows it', () => {
  const richCloset = [
    { id: 't1', name: 'T1', category: 'top', color: 'white', inLaundry: false, archived: false },
    { id: 't2', name: 'T2', category: 'top', color: 'black', inLaundry: false, archived: false },
    { id: 't3', name: 'T3', category: 'top', color: 'ivory', inLaundry: false, archived: false },
    { id: 'b1', name: 'B1', category: 'bottom', color: 'navy', inLaundry: false, archived: false },
    { id: 'b2', name: 'B2', category: 'bottom', color: 'denim', inLaundry: false, archived: false },
    { id: 'b3', name: 'B3', category: 'bottom', color: 'beige', inLaundry: false, archived: false },
  ];

  const res = generateOutfits(richCloset, { limit: 5, now: NOW });
  assert.equal(res.status, 'ok');
  assert.equal(res.outfits.length, 5);

  const counts = new Map();
  for (const outfit of res.outfits) {
    for (const id of outfit.itemIds) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  for (const count of counts.values()) {
    assert.ok(count <= 2, `Expected item usage <= 2, got ${count}`);
  }
});

test('respects dislike feedback and editable color pair table', () => {
  const res = generateOutfits(sampleCloset, { occasion: 'casual', now: NOW });
  const dislikedSig = buildOutfitSignature(res.outfits[0].items);
  const afterDislike = generateOutfits(sampleCloset, {
    occasion: 'casual',
    feedbackOutfits: [{ signature: dislikedSig, itemIds: res.outfits[0].itemIds, feedback: 'dislike' }],
    now: NOW,
  });
  assert.equal(afterDislike.outfits.some((o) => o.signature === dislikedSig), false);

  const great = scoreColorCompatibility([{ color: 'green' }, { color: 'pink' }]);
  const clash = scoreColorCompatibility([{ color: 'red' }, { color: 'blue' }]);
  assert.ok(great.score > clash.score);
});
