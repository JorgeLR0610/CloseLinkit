import type {
  GetURLStatsAPIResponse,
  URLStats,
  ShortenURLAPIResponse,
  ShortenURLResponse,
  ClaimURLsAPIResponse,
  ClaimURLsResponse,
  UpdateURLAPIResponse,
  URLItem,
} from "../types/url";
import request from "./apiClient";

export async function shortenURL(
  originalURL: string,
  accessToken?: string,
  customCode?: string,
): Promise<ShortenURLResponse> {
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  const trimmedCode = customCode?.trim();
  const payload: { url: string; custom_code?: string } = {
    url: originalURL,
  };
  if (trimmedCode) {
    payload.custom_code = trimmedCode;
  }

  const data = await request<ShortenURLAPIResponse>("/api/v1/shorten", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  return {
    shortURL: data.short_url,
    expiresAt: data.expires_at,
  };
}

export async function getURLStats(shortURL: string, accessToken?: string): Promise<URLStats> {
  const shortCode = shortURL.split("/").pop();

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  const data = await request<GetURLStatsAPIResponse>(`/api/v1/${shortCode}/stats`, {
    method: "GET",
    headers,
  });

  return {
    originalURL: data.original_url,
    clickCount: data.click_count,
    createdAt: new Date(data.created_at),
  };
}

export async function claimURLs(
  shortCodes: string[],
  accessToken: string,
): Promise<ClaimURLsResponse> {
  const data = await request<ClaimURLsAPIResponse>("/api/v1/urls/claim", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      short_codes: shortCodes,
    }),
  });

  return {
    claimedCount: data.claimed_count,
    shortCodes: data.short_codes,
  };
}

export async function claimStoredURLs(accessToken: string): Promise<ClaimURLsResponse | null> {
  const stored = localStorage.getItem("history");
  if (!stored) return null;

  let parsed: URLItem[];
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const now = Date.now();
  const validItems = parsed.filter(
    (item) => !item.expiresAt || new Date(item.expiresAt).getTime() > now,
  );

  if (validItems.length === 0) {
    localStorage.removeItem("history");
    return null;
  }

  const shortCodes = validItems
    .map((item) => item.shortURL.split("/").pop() || "")
    .filter((code) => code.length > 0);

  if (shortCodes.length === 0) {
    localStorage.removeItem("history");
    return null;
  }

  try {
    const res = await claimURLs(shortCodes, accessToken);
    localStorage.removeItem("history");
    return res;
  } catch (error) {
    console.error("Failed to claim stored URLs:", error);
    return null;
  }
}

export async function deleteURL(shortCode: string, accessToken: string): Promise<void> {
  const code = shortCode.split("/").pop() || shortCode;
  await request<void>(`/api/v1/urls/${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

export async function updateURL(
  shortCode: string,
  originalURL: string,
  accessToken: string,
): Promise<UpdateURLAPIResponse> {
  const code = shortCode.split("/").pop() || shortCode;
  return request<UpdateURLAPIResponse>(`/api/v1/urls/${encodeURIComponent(code)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      url: originalURL,
    }),
  });
}
