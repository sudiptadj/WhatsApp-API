export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem('mk.access_token');
}

export function setStoredToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) {
    sessionStorage.setItem('mk.access_token', token);
  } else {
    sessionStorage.removeItem('mk.access_token');
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let errJson: { message?: string | string[]; error?: string } = {};
    try {
      errJson = rawText ? (JSON.parse(rawText) as typeof errJson) : {};
    } catch {
      // Non-JSON 500 usually means Next.js rewrite could not reach NestJS on :4000
    }
    const msg = Array.isArray(errJson.message)
      ? errJson.message.join(', ')
      : errJson.message ||
        errJson.error ||
        (res.status >= 500 && !errJson.message
          ? 'Backend API (port 4000) or PostgreSQL (port 5432) is not running.'
          : `Request failed (${res.status})`);
    throw new ApiError(msg, res.status);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, '0')).join(':');
}
