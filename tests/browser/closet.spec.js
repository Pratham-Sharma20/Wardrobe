import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

async function tabTo(page, target, reverse = false) {
  await target.waitFor();
  for (let i = 0; i < 160; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
  }
  throw new Error('Keyboard could not reach ' + target);
}

async function fitsViewport(page, surface = page.locator('html')) {
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await surface.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
  expect(await surface.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

test('closet workflow from first photo to restored wardrobe', async ({ page }, info) => {
  const keyboard = info.project.name === 'keyboard';
  const button = (name) => page.getByRole('button', { name, exact: true });
  const activate = async (target, reverse = false) => {
    if (keyboard) {
      await tabTo(page, target, reverse);
      await page.keyboard.press('Enter');
    } else {
      await target.tap();
    }
  };
  const type = async (field, value) => {
    if (keyboard) {
      await tabTo(page, field);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(value);
    } else {
      await field.tap();
      await field.fill(value);
    }
  };
  const select = async (field, label) => {
    if (keyboard) {
      await tabTo(page, field);
      await page.keyboard.press(label[0]);
    } else {
      await field.selectOption({ label });
    }
  };
  const pick = async (control, file) => {
    const chosen = page.waitForEvent('filechooser');
    await activate(control);
    await (await chosen).setFiles(file);
  };
  const exportData = async () => {
    const download = page.waitForEvent('download');
    await activate(button('Export backup'));
    return JSON.parse(await readFile(await (await download).path(), 'utf8'));
  };
  const nav = (name) => page.getByRole('navigation').getByRole('button', { name });
  const photo = { name: 'piece.png', mimeType: 'image/png', buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+k9ioAAAAASUVORK5CYII=', 'base64') };

  await page.goto('/');
  await expect(page.getByText('Your local closet is empty')).toBeVisible();
  if (keyboard) {
    await page.keyboard.press('Tab');
    await expect(page.getByText('Skip to main content')).toBeFocused();
    await page.keyboard.press('Enter');
  }
  const add = button('+ Add item');
  await activate(add);
  const dialog = page.getByRole('dialog');
  await fitsViewport(page, dialog.locator('.modal-panel'));
  const name = page.getByLabel('Item name');
  if (keyboard) {
    await expect(name).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button('Close modal')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button('Add to closet')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button('Close modal')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await activate(add);
  }
  const started = Date.now();
  for (let i = 0; i < 10; i++) {
    if (i) await activate(add);
    await type(name, i === 0 ? 'Travel dress' : 'Cotton top ' + i);
    if (i === 0) {
      await select(page.locator('#item-category'), 'Dress / Jumpsuit');
      await pick(keyboard ? page.locator('#item-photo') : page.getByText('Choose image'), photo);
      await expect(page.getByAltText('Travel dress preview')).toBeVisible();
      const tags = page.locator('#item-tag-input');
      await type(tags, 'soft');
      await activate(button('Add tag'));
    }
    await activate(button('Add to closet'), i > 0);
    await expect(dialog).toHaveCount(0);
  }
  await activate(nav('Outfit Studio'));
  await expect(page.getByText('Travel dress', { exact: true })).toBeVisible();
  const elapsed = (Date.now() - started) / 1000;
  console.log(info.project.name + ' ten-item entry to suggestion: ' + elapsed.toFixed(1) + ' seconds');
  expect(elapsed).toBeLessThan(600);
  await fitsViewport(page);
  await activate(button('Like'));
  await activate(button('Save'));
  await activate(button('Wear today'));
  await activate(button('Undo wear'));
  await activate(nav(/Saved & Insights/));
  await fitsViewport(page);
  await expect(page.getByText(/Worn 0×/)).toBeVisible();
  await activate(nav(/Closet/));
  await fitsViewport(page);
  const search = page.getByRole('searchbox');
  await type(search, 'Travel dress');
  await activate(button('Edit'));
  await type(name, 'Weekend dress');
  await activate(button('Save changes'), true);
  await type(search, 'Weekend dress');
  await activate(button('Send to laundry'));
  await expect(button('+1 Wear')).toBeDisabled();
  await activate(button('Mark clean'));
  await activate(button('+1 Wear'));
  await expect(page.getByText(/Logged wear for "Weekend dress"/)).toBeVisible();
  await activate(button('Archive'));
  await expect(page.getByText('No items match your filters')).toBeVisible();
  await select(page.getByLabel('Archive status'), 'Archived only');
  if (keyboard) {
    // The two A-prefixed options need explicit arrow navigation.
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
  }
  await activate(button('Unarchive'));
  await activate(button('Clear filters'));
  const backup = await exportData();
  expect(backup.items).toHaveLength(10);
  const dress = backup.items.find((item) => item.name === 'Weekend dress');
  expect(dress).toMatchObject({ wearCount: 1, tags: ['soft'], archived: false });
  expect(dress.photoDataUrl).toMatch(/^data:image\/png/);
  expect(backup.outfits[0]).toMatchObject({ saved: true, feedback: 'like', wearCount: 0 });
  await type(search, 'Weekend dress');
  await activate(button('Delete'));
  await activate(button('Cancel'));
  if (keyboard) await expect(button('Delete')).toBeFocused();
  await activate(button('Delete'));
  await activate(button('Delete permanently'));
  await expect(page.getByText('No items match your filters')).toBeVisible();
  await activate(nav(/Saved & Insights/));
  await expect(page.getByText('[Removed item]')).toBeVisible();
  await activate(nav(/Closet/));
  await pick(button('Import backup'), { name: 'wardrobe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await activate(button('Restore backup'));
  await expect(page.getByText(/Restored 10 items/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Weekend dress' })).toBeVisible();
  const restored = await exportData();
  expect(restored).toEqual({ ...backup, exportedAt: restored.exportedAt });
});

test('item entry retains the draft through blocked storage and a full quota', async ({ page }, info) => {
  const keyboard = info.project.name === 'keyboard';
  const activate = async (control) => {
    if (keyboard) {
      await tabTo(page, control);
      await page.keyboard.press('Enter');
    } else await control.tap();
  };
  // Simulate browser storage restrictions while retaining a real IndexedDB for recovery.
  await page.addInitScript(() => {
    window.storageFault = sessionStorage.getItem('storage-recovered') ? null : 'blocked';
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      if (window.storageFault === 'blocked') throw new DOMException('Storage blocked', 'SecurityError');
      return open.apply(this, args);
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (window.storageFault === 'full') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('storage is blocked');
  await activate(page.getByRole('button', { name: '+ Add item', exact: true }));
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel('Item name');
  if (keyboard) {
    await expect(name).toBeFocused();
    await page.keyboard.type('Retry dress');
  } else await name.fill('Retry dress');
  const save = dialog.getByRole('button', { name: 'Add to closet' });
  await activate(save);
  await expect(dialog.getByRole('alert')).toContainText('storage is blocked');
  await page.evaluate(() => { window.storageFault = 'full'; });
  await activate(save);
  await expect(dialog.getByRole('alert')).toContainText('storage is full');
  await expect(dialog.getByRole('alert')).toBeInViewport();
  await expect(name).toHaveValue('Retry dress');
  await page.evaluate(() => { window.storageFault = null; sessionStorage.setItem('storage-recovered', '1'); });
  await activate(save);
  await expect(page.getByRole('heading', { name: 'Retry dress' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Retry dress' })).toBeVisible();
});
