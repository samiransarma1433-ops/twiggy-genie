export interface McpUserContext {
  token: string;
  userId: string;
  diet: string;
  allergens: string[];
  city: string;
  budget: number;
}

const REQUEST_TIMEOUT_MS = 60_000;

function getApiBaseUrl(): string {
  const raw = process.env.TWIGGY_API_URL?.trim() || "http://localhost:5000";
  return raw.replace(/\/+$/, "");
}

function buildUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function resolveBearerToken(
  authHeader?: string
): Promise<string | null> {
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  // Verify token against the Commerce API so MCP shares one auth source
  const res = await fetch(buildUrl("/api/cart"), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  await res.body?.cancel().catch(() => {});

  if (res.status === 401 || res.status === 403) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Auth check failed against Commerce API (${res.status})`);
  }
  return token;
}

export async function callApi<T>(
  token: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(buildUrl(path), {
    ...init,
    headers,
    signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const data = await parseBody(res);

  if (!res.ok) {
    const obj =
      data && typeof data === "object"
        ? (data as { message?: string; error?: string })
        : null;
    const message =
      obj?.message ??
      obj?.error ??
      (typeof data === "string" && data.trim() && !data.trimStart().startsWith("<")
        ? data.slice(0, 200)
        : `API request failed (${res.status})`);
    throw new Error(message);
  }

  return data as T;
}