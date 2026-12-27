/**
 * Phase 2 Cloud Sync API client for the FastAPI + MongoDB backend.
 * Keeps local IndexedDB as the source of truth until migration is verified.
 */
export function createCloudClient({ baseUrl, token, fetchImpl = globalThis.fetch }) {
  const normalizedBase = (baseUrl || '').replace(/\/+$/, '');

  async function request(path, options = {}) {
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
      const detail = await res.text().catch(() => '');
      throw new Error(`Cloud API error (${res.status}): ${detail || res.statusText}`);
    }

    return res.json();
  }

  return {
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
  };
}
