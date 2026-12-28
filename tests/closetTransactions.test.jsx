import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import App from '../src/App.jsx';
import { createWardrobeStorage } from '../src/storage/indexedDb.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openCloset() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const storage = createWardrobeStorage();
  await storage.importBackup({
    items: [{ id: 'dress', name: 'Blue dress', category: 'one-piece', color: 'blue' }],
  });
  render(<App />);
  await screen.findByText('Blue dress');
  return storage;
}

it('previews a replacement and only writes after confirmation', async () => {
  const storage = await openCloset();
  const file = { text: async () => JSON.stringify({ items: [{ id: 'hat', name: 'Sun hat' }] }) };
  const chooseBackup = () => fireEvent.change(screen.getByLabelText(/import wardrobe backup/i), {
    target: { files: [file] },
  });
  chooseBackup();
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('Replace 1 items and 0 outfit records');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect((await storage.loadAllData()).items[0].name).toBe('Blue dress');
  chooseBackup();
  fireEvent.click(await screen.findByRole('button', { name: 'Restore backup' }));
  expect(await screen.findByText('Sun hat')).toBeInTheDocument();
  expect(screen.queryByText('Blue dress')).toBeNull();
  expect((await storage.loadAllData()).items[0].name).toBe('Sun hat');
});

it('reports a failed outfit write and publishes a wear only after a successful retry', async () => {
  const storage = await openCloset();
  const before = await storage.loadAllData();
  fireEvent.click(screen.getByRole('button', { name: 'Outfit Studio' }));
  const wear = screen.getByRole('button', { name: 'Wear today' });
  const original = IDBObjectStore.prototype.put;
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (row) {
    if (this.name === 'outfits') throw new DOMException('Injected quota failure', 'QuotaExceededError');
    return original.call(this, row);
  });
  fireEvent.click(wear);
  expect(await screen.findByRole('alert')).toHaveTextContent('Local browser storage is full');
  expect(screen.queryByText(/logged today's wear/i)).toBeNull();
  expect(await storage.loadAllData()).toEqual(before);
  fault.mockRestore();
  fireEvent.click(wear);
  fireEvent.click(wear);
  expect(await screen.findByText(/logged today's wear/i)).toBeInTheDocument();
  expect((await storage.loadAllData()).outfits[0].wearCount).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'Undo wear' }));
  expect(await screen.findByText('Undid last logged wear.')).toBeInTheDocument();
  expect(await storage.loadAllData()).toEqual(before);
});
