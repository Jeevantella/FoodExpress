export function getPortal() {
  const override = import.meta.env.VITE_PORTAL?.trim().toLowerCase();
  if (override === 'hub' || override === 'customer') return override;

  return window.location.port === '5174' ? 'hub' : 'customer';
}

export function getHubPortalUrl(path = '/') {
  const base = 'http://localhost:5174';
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
