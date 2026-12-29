import type { SanitizedWorkspaceSnapshot } from '../domain/rbac.ts';

let memoryToken: string | null = null;

export function getAuthToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const saved = window.sessionStorage.getItem('tg_mw_session');
    if (saved) {
      memoryToken = saved;
      return saved;
    }
  } catch {
    // ignore storage access restrictions
  }
  return null;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) window.sessionStorage.setItem('tg_mw_session', token);
    else window.sessionStorage.removeItem('tg_mw_session');
  } catch {
    // ignore
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['x-idempotency-key'] = options.idempotencyKey;

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function downloadAuthenticatedFile(url: string, filename: string): Promise<void> {
  const token = getAuthToken();
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      if (j?.error) errText = String(j.error);
    } catch {
      // ignore
    }
    throw new Error(errText);
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
}

export async function fetchWorkspace(): Promise<SanitizedWorkspaceSnapshot> {
  return apiFetch<SanitizedWorkspaceSnapshot>('/api/workspace');
}
