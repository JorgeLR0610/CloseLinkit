import * as ipaddr from "ipaddr.js";

const CUSTOM_CODE_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}[a-zA-Z0-9]$/;

export const RESERVED_SHORT_CODES = new Set([
  "api",
  "docs",
  "login",
  "signup",
  "register",
  "logout",
  "auth",
  "oauth",
  "assets",
  "static",
  "urls",
  "shorten",
  "stats",
  "admin",
  "dashboard",
  "settings",
  "profile",
  "health",
  "healthz",
  "metrics",
  "well-known",
]);

export function isValidHost(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname === "" ||
    !hostname.includes(".") ||
    hostname.endsWith(".")
  ) {
    return false;
  }

  try {
    const ip = ipaddr.parse(hostname);
    if (ip.range() === "loopback" || ip.range() === "linkLocal" || ip.range() === "private") {
      return false;
    }
  } catch {
    return true;
  }

  return true;
}

export function isValidURL(url: string): boolean {
  const trimmedURL = url.trim();

  try {
    const parsedURL = new URL(trimmedURL);

    return (
      (parsedURL.protocol === "https:" || parsedURL.protocol === "http:") &&
      isValidHost(parsedURL.hostname)
    );
  } catch {
    return false;
  }
}

export function validateCustomCode(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) {
    return null;
  }

  if (!CUSTOM_CODE_REGEX.test(trimmed)) {
    return "Custom alias must be 3-32 characters using letters, numbers, hyphens, or underscores, starting and ending with a letter or number";
  }

  if (RESERVED_SHORT_CODES.has(trimmed.toLowerCase())) {
    return "This custom alias is reserved";
  }

  return null;
}
