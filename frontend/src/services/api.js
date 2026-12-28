const API_BASE = '/api';

export function getStoredToken(scope = 'customer') {
  const key =
    scope === 'admin'
      ? 'fx_admin_token'
      : scope === 'hub'
      ? 'fx_hub_token'
      : 'fx_customer_token';
  return localStorage.getItem(key);
}

export async function apiRequest(path, { method = 'GET', body, scope = 'customer', token: explicitToken } = {}) {
  const token = explicitToken ?? getStoredToken(scope);
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
