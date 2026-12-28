export const apiUrl = import.meta.env.VITE_WARDROBE_API_URL || 'http://localhost:8000';
export const sessionKey = 'wardrobe.session.' + apiUrl;

export function loadSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey));
    return saved?.accessToken && saved.email && saved.userId ? saved : null;
  } catch {
    return null;
  }
}

