import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

// A valid one-pixel PNG with a comment large enough to cross a storage chunk.
function image(encodedSize) {
  function chunk(type, data) {
    const content = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(content));
    return Buffer.concat([length, content, checksum]);
  }
  const bytes = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')),
    chunk('tEXt', Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(encodedSize * 3 / 4, 65)])),
    chunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 255]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return 'data:image/png;base64,' + bytes.toString('base64');
}
const fixture = {
  app: 'ai-wardrobe', version: 1,
  items: [
    { id: 'dress', name: 'Indigo dress', category: 'one-piece', color: 'blue', price: 65,
      photoDataUrl: image(1200000), tags: ['handmade'], wearCount: 4, lastWornAt: '2026-10-01T12:00:00Z',
      comfort: ['breathable'], seasons: ['summer'], occasions: ['casual'], fabric: 'silk' },
    { id: 'blouse', name: 'Archived blouse', category: 'blouse', color: 'red', archived: true, inLaundry: true },
  ],
  outfits: [{ id: 'saved', signature: 'dress|removed', itemIds: ['dress', 'removed'],
    saved: true, feedback: 'like', wearCount: 2, lastWornAt: '2026-10-01T12:00:00Z' }],
  settings: { neglectedDaysThreshold: 17, colorPairs: [{ a: 'blue', b: 'red', rating: 'great' }] },
};

const button = (page, name) => page.getByRole('button', { name, exact: true });
const insights = (page) => page.getByRole('navigation').getByRole('button', { name: /Saved & Insights/ }).click();
const closet = (page) => page.getByRole('navigation').getByRole('button', { name: /Closet/ }).click();

async function importLocal(page, data) {
  await closet(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'closet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  await button(page, 'Restore backup').click();
  await expect(page.getByText(/Restored .* from backup/)).toBeVisible();
}

async function exportLocal(page) {
  await closet(page);
  const download = page.waitForEvent('download');
  await button(page, 'Export backup').click();
  const { exportedAt, ...data } = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(exportedAt).toBeTruthy();
  return data;
}

async function credentials(page, email) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('synthetic-test-password');
}

async function upload(page) {
  await button(page, 'Back up closet').click();
  await expect(page.getByRole('alertdialog')).toContainText('including photo contents');
  await button(page, 'Upload backup').click();
}

test('fresh account session recovers the complete previous backup after a late upload failure', async ({ page, browser, baseURL }) => {
  const email = randomUUID() + '@example.test';
  await page.goto('/');
  await importLocal(page, fixture);
  const original = await exportLocal(page);
  await insights(page);
  await button(page, 'Create an account').click();
  await credentials(page, email);
  await button(page, 'Register account').click();
  await upload(page);
  await expect(page.getByText(/Backup verified for/)).toBeVisible();
  await importLocal(page, { ...fixture, items: [{ ...fixture.items[0], name: 'New dress', photoDataUrl: image(2400000) }] });
  const changed = await exportLocal(page);
  await insights(page);
  await upload(page);
  await expect(page.getByRole('alert')).toContainText('Could not verify');
  expect(await exportLocal(page)).toEqual(changed);

  const fresh = await browser.newContext({ baseURL });
  try {
    const recovery = await fresh.newPage();
    await recovery.goto('/');
    await expect(recovery.getByText('Your local closet is empty')).toBeVisible();
    await insights(recovery);
    await credentials(recovery, email);
    await button(recovery, 'Sign in').click();
    await button(recovery, 'Restore from cloud').click();
    const preview = recovery.getByRole('alertdialog');
    await expect(preview).toContainText(email);
    await expect(preview).toContainText('2 items, 1 photo and 1 outfit record');
    await button(recovery, 'Cancel').click();
    await closet(recovery);
    await expect(recovery.getByText('Your local closet is empty')).toBeVisible();
    await insights(recovery);
    await button(recovery, 'Restore from cloud').click();
    await button(recovery, 'Restore backup').click();
    await expect(recovery.getByText(/Restored .* from .*@example.test/)).toBeVisible();
    await recovery.reload();
    expect(await exportLocal(recovery)).toEqual(original);
    await expect.poll(() => recovery.getByAltText('Indigo dress', { exact: true })
      .evaluate((img) => img.naturalWidth)).toBe(1);
    await insights(recovery);
    await button(recovery, 'Sign out').click();
    await expect(button(recovery, 'Sign in')).toBeVisible();

    // A successful replacement removes records absent from the replacement.
    await importLocal(page, { ...fixture, items: [fixture.items[1]], outfits: [] });
    const replacement = await exportLocal(page);
    await insights(page);
    await upload(page);
    await expect(page.getByText(/Backup verified for/)).toBeVisible();
    await credentials(recovery, email);
    await button(recovery, 'Sign in').click();
    await button(recovery, 'Restore from cloud').click();
    await button(recovery, 'Restore backup').click();
    expect(await exportLocal(recovery)).toEqual(replacement);
    await insights(page);
    await button(page, 'Delete cloud account').click();
    await button(page, 'Delete account').click();
    await expect(button(page, 'Sign in')).toBeVisible();
    await insights(recovery);
    await button(recovery, 'Restore from cloud').click();
    await expect(recovery.getByRole('alert')).toContainText('Your session ended');
    await expect(button(recovery, 'Sign in')).toBeVisible();
  } finally {
    await fresh.close();
  }
});

test('two synced devices retain offline edits, deletions and interrupted photos across account switches', async ({ page: a, browser, baseURL }) => {
  test.setTimeout(150000);
  const ctx = await browser.newContext({ baseURL });
  const b = await ctx.newPage();
  const account = randomUUID() + '@example.test';
  const other = randomUUID() + '@example.test';
  const heading = (p, name) => p.getByRole('heading', { name, exact: true });
  const card = (p, name) => p.locator('article').filter({ has: heading(p, name) });
  async function sign(p, email, register = false) {
    await insights(p);
    if (register) await button(p, 'Create an account').click();
    await credentials(p, email);
    await button(p, register ? 'Register account' : 'Sign in').click();
  }
  async function connect(p) {
    await button(p, 'Enable ongoing sync').click();
    await button(p, 'Start syncing').click();
    await expect(p.getByRole('region', { name: 'Device sync' })).toBeVisible();
  }
  async function edit(p, name, selector, value) {
    await card(p, name).getByRole('button', { name: 'Edit', exact: true }).click();
    await p.locator(selector).fill(value);
    await button(p, 'Save changes').click();
    await expect(p.getByRole('dialog')).toHaveCount(0);
  }
  try {
    await a.goto('/');
    await b.goto('/');
    await sign(a, account, true);
    await connect(a);
    const initial = { ...fixture, items: [
      { ...fixture.items[0], photoDataUrl: image(240) },
      { ...fixture.items[1], archived: false, name: 'Spare blouse' },
    ] };
    await importLocal(a, initial);
    await sign(b, account);
    await connect(b);
    await expect(heading(b, 'Indigo dress')).toBeVisible({ timeout: 15000 });
    await expect(heading(b, 'Spare blouse')).toBeVisible();
    await ctx.setOffline(true);
    await edit(b, 'Indigo dress', '#item-fabric', 'linen');
    await card(b, 'Spare blouse').getByRole('button', { name: 'Delete', exact: true }).click();
    await button(b, 'Delete permanently').click();
    await edit(a, 'Indigo dress', '#item-name', 'Travel dress');
    await ctx.setOffline(false);
    await b.reload();
    await expect(heading(b, 'Travel dress')).toBeVisible({ timeout: 20000 });
    await expect(card(a, 'Travel dress')).toContainText('linen', { timeout: 20000 });
    await expect(heading(a, 'Spare blouse')).toHaveCount(0, { timeout: 15000 });

    // The API commits a new record, but this device never receives its receipt.
    // Delete it offline before it can checkpoint, then reconnect.
    const current = await exportLocal(b);
    let lostReceipt = false;
    const recordsRoute = '**/api/sync/records';
    await b.route(recordsRoute, async (route) => {
      if (route.request().method() !== 'PUT' || route.request().postDataJSON().id !== 'temporary') return route.continue();
      expect((await route.fetch()).ok()).toBe(true);
      lostReceipt = true;
      await ctx.setOffline(true);
      await route.abort();
    });
    await importLocal(b, { ...current, items: [...current.items, { id: 'temporary', name: 'Temporary hat', category: 'accessory', color: 'blue' }] });
    await expect.poll(() => lostReceipt, { timeout: 15000 }).toBe(true);
    await expect(heading(a, 'Temporary hat')).toBeVisible({ timeout: 15000 });
    await card(b, 'Temporary hat').getByRole('button', { name: 'Delete', exact: true }).click();
    await button(b, 'Delete permanently').click();
    await b.unroute(recordsRoute);
    await ctx.setOffline(false);
    await expect(heading(a, 'Temporary hat')).toHaveCount(0, { timeout: 15000 });

    // Both devices edit the same field from an identical ancestor.
    await ctx.setOffline(true);
    await edit(b, 'Travel dress', '#item-name', 'Beach dress');
    await edit(a, 'Travel dress', '#item-name', 'City dress');
    await expect.poll(async () => {
      const token = await a.evaluate(() => JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith('wardrobe.session.')))).accessToken);
      const res = await a.request.get(process.env.VITE_WARDROBE_API_URL + '/api/sync/records?kind=items', { headers: { Authorization: 'Bearer ' + token } });
      return (await res.json()).records.find(row => row.id === 'dress')?.value?.name;
    }).toBe('City dress');
    await ctx.setOffline(false);
    const conflict = b.locator('details').filter({ hasText: 'Resolve conflicting items' });
    await conflict.locator('summary').click();
    await expect(conflict).toContainText('Beach dress');
    await expect(conflict).toContainText('City dress');
    await button(b, 'Use device version').click();
    await expect(heading(a, 'Beach dress')).toBeVisible({ timeout: 20000 });

    const nextPhoto = image(1800);
    let rejected = 0;
    const uploads = '**/api/sync/photos/*';
    await a.route(uploads, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      const partial = await route.fetch({ postData: route.request().postData().slice(0, 100) });
      expect(partial.status()).toBe(422);
      rejected++;
      await route.fulfill({ response: partial });
    });
    const before = await exportLocal(a);
    const changed = { ...before, items: before.items.map(row => row.id === 'dress'
      ? { ...row, name: 'Photo pending', photoDataUrl: nextPhoto } : row) };
    await importLocal(a, changed);
    await expect.poll(() => rejected, { timeout: 15000 }).toBeGreaterThan(0);
    const peer = await exportLocal(b);
    expect(peer.items.find(row => row.id === 'dress').photoDataUrl).toBe(initial.items[0].photoDataUrl);
    await insights(a);
    await button(a, 'Sign out').click();
    await sign(a, other, true);
    await connect(a);
    await expect(a.getByText('Your local closet is empty')).toBeVisible();
    await a.unroute(uploads);
    await importLocal(a, { ...fixture, outfits: [], items: [{ id: 'private', name: 'Other account coat', category: 'layer', color: 'blue' }] });
    await insights(a);
    await button(a, 'Sign out').click();
    await sign(a, account);
    await expect(heading(a, 'Photo pending')).toBeVisible({ timeout: 15000 });
    await expect(heading(b, 'Photo pending')).toBeVisible({ timeout: 20000 });
    const recovered = await exportLocal(b);
    expect(recovered.items).toEqual(changed.items);
    expect(recovered.outfits).toEqual(changed.outfits);
    expect(recovered.settings).toEqual(changed.settings);
    await insights(a);
    await button(a, 'Sign out').click();
    await sign(a, other);
    expect((await exportLocal(a)).items.map(row => row.name)).toEqual(['Other account coat']);
  } finally {
    await ctx.close();
  }
});

test('compare browser and API recommendations for five outfit types', async ({ page, request }) => {
  const api = process.env.VITE_WARDROBE_API_URL;
  const comparisons = [];
  await page.goto('/');
  for (const [type, core] of [
    ['Separates', ['top', 'bottom']], ['One-piece', ['one-piece']], ['Saree', ['saree', 'blouse']],
    ['Kurta', ['kurta', 'traditional-bottom']], ['Lehenga', ['lehenga', 'choli']],
  ]) {
    const reg = await request.post(api + '/api/auth/register', { data: {
      email: randomUUID() + '@example.test', password: 'synthetic-test-password',
    } });
    expect(reg.ok()).toBe(true);
    const headers = { Authorization: 'Bearer ' + (await reg.json()).accessToken };
    const now = new Date();
    const items = [...core, core[0], 'footwear', core[0], core[0]].map((category, index) => ({
      id: 'piece-' + index, name: category + index, category, color: 'ivory',
      wearCount: index === 0 ? 4 : 0, lastWornAt: index === 0 ? now.toISOString() : null,
      archived: index === core.length + 2, inLaundry: index === core.length + 3,
    }));
    async function putItems(rows) {
      // Deliberately reverse insertion order to exercise deterministic ties.
      for (const item of [...rows].reverse()) {
        expect((await request.put(api + '/api/items/' + item.id, { headers, data: item })).ok()).toBe(true);
      }
    }
    async function compare(scenario, options, feedbackOutfits = [], colorPairs) {
      const browserResult = await page.evaluate(async ({ items, options, now, feedbackOutfits, colorPairs }) => {
        const { generateOutfits } = await import('/src/engine/outfitEngine.js');
        return generateOutfits(items, { ...options, now: new Date(now), feedbackOutfits, colorPairs });
      }, { items, options, now: now.toISOString(), feedbackOutfits, colorPairs });
      const response = await request.post(api + '/api/recommendations', { headers, data: options });
      expect(response.ok()).toBe(true);
      const server = await response.json();
      expect(browserResult.status).toBe('ok');
      expect(server.status).toBe('ok');
      const ranked = result => result.outfits.map(({ outfitType, baseKey, itemIds, signature, score }) =>
        ({ outfitType, baseKey, itemIds, signature, score }));
      expect(ranked(server), type + ' ' + scenario).toEqual(ranked(browserResult));
      for (const outfit of server.outfits) {
        expect(outfit.outfitType).toBe(type);
        expect(outfit.itemIds.every(id => items.some(i => i.id === id && !i.archived && !i.inLaundry))).toBe(true);
      }
      comparisons.push(`| ${type} | ${scenario} | ${server.outfits.length} | ${server.outfits[0].score} |`);
      return server.outfits;
    }

    await putItems(items);
    const basic = await compare('Footwear and wear recency', {});
    expect(basic).toHaveLength(2);
    expect(basic[0].itemIds).toContain('piece-' + core.length);
    expect(basic[0].itemIds).toContain('piece-' + (core.length + 1));

    const extra = [core[0], 'layer', 'dupatta', 'accessory', 'footwear'].map((category, index) => ({
      id: 'extra-' + index, name: category, category, color: ['green', 'pink', 'pink', 'pink', 'green'][index],
      occasions: ['festive'], seasons: ['winter'],
    }));
    items.push(...extra);
    await putItems(extra);
    const options = { weather: 'cold', occasion: 'festive', seed: 19 };
    const winter = await compare('Winter layers and shuffle', options);
    expect(winter).toHaveLength(3);
    for (const outfit of winter) {
      expect(outfit.itemIds).toContain('extra-3');
      if (['Separates', 'One-piece'].includes(type)) expect(outfit.itemIds).toContain('extra-1');
      if (['Kurta', 'Lehenga'].includes(type)) expect(outfit.itemIds).toContain('extra-2');
      if (type === 'Saree') expect(outfit.itemIds).not.toContain('extra-2');
    }
    const pairs = [{ a: 'green', b: 'pink', rating: 'clash' }];
    expect((await request.put(api + '/api/settings', { headers, data: { colorPairs: pairs } })).ok()).toBe(true);
    const edited = await compare('Edited color table', options, [], pairs);
    const feedback = [edited[0], edited[2]].map((o, index) => ({
      id: 'feedback-' + index, itemIds: o.itemIds, signature: o.signature, feedback: index ? 'like' : 'dislike',
    }));
    for (const row of feedback) {
      expect((await request.put(api + '/api/outfits/' + row.id, { headers, data: row })).ok()).toBe(true);
    }
    const after = await compare('Likes and dislikes', options, feedback, pairs);
    expect(after).toHaveLength(2);
    expect(after.some(o => o.signature === feedback[0].signature)).toBe(false);
    expect((await request.delete(api + '/api/account', { headers })).ok()).toBe(true);
  }
  const table = ['| Type | Scenario | Ranked outfits matched | First score |',
    '|---|---|---|---|', ...comparisons].join('\n');
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, '\n' + table + '\n');
  }
});
