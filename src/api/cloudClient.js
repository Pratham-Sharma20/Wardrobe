/**
 * Phase 2 Cloud Sync API client for the FastAPI + MongoDB backend.
 * Keeps local IndexedDB as the source of truth until migration is verified.
 */
export function createCloudClient({ baseUrl, token, fetchImpl = globalThis.fetch }) {
  const normalizedBase = (baseUrl || '').replace(/\/+$/, '');

  async function request(path, options = {}, textResponse = false) {
    if (!normalizedBase) {
      throw new Error('Cloud API URL is required.');
    }

    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetchImpl(`${normalizedBase}${path}`, {
      ...options,
      headers,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const detail = typeof body.detail === 'string' ? body.detail : 'The cloud request could not be completed.';
      const error = new Error(detail);
      error.status = res.status;
      throw error;
    }

    return textResponse ? res.text() : res.json();
  }

  return {
    listRecords: (kind, after, signal) => request('/api/sync/records?' + new URLSearchParams({ kind, after }), { signal, cache: 'no-store' }),
    writeRecord: (change, signal) => request('/api/sync/records', { method: 'PUT', body: JSON.stringify(change), signal }),
    putPhoto: (digest, data, signal) => request('/api/sync/photos/' + digest, {
      method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: data, signal,
    }),
    getPhoto: (digest, signal) => request('/api/sync/photos/' + digest, { signal, cache: 'no-store' }, true),
    health: () => fetchImpl(`${normalizedBase}/health`).then((r) => r.json()),
    register: (email, password) =>
      request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    login: (email, password) =>
      request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    getBackup: () => request('/api/backup', { cache: 'no-store' }),
    saveBackup: (snapshot) => request('/api/backup', { method: 'PUT', body: JSON.stringify(snapshot) }),
    migrateBackup: (backupPayload) => {
      if (!token) throw new Error('Authentication token is required.');
      return request('/api/migrate', {
        method: 'POST',
        body: JSON.stringify(backupPayload),
      });
    },
    listItems: () => {
      if (!token) throw new Error('Authentication token is required.');
      return request('/api/items');
    },
    deleteAccount: () => {
      if (!token) throw new Error('Authentication token is required.');
      return request('/api/account', { method: 'DELETE' });
    },
    analyzeItemPhoto: (photoDataUrl) =>
      request('/api/ai/analyze-item', {
        method: 'POST',
        body: JSON.stringify({ photoDataUrl }),
      }),
    pairOutfitsAi: ({ items, occasion = 'any', season = 'any', weather = 'any', limit = 5 }) =>
      request('/api/ai/pair-outfits', {
        method: 'POST',
        body: JSON.stringify({ items, occasion, season, weather, limit }),
      }),
    generateOutfitImage: ({ items, title, stylingNotes = '' }) =>
      request('/api/ai/generate-outfit-image', {
        method: 'POST',
        body: JSON.stringify({ items, title, stylingNotes }),
      }),
  };
}
