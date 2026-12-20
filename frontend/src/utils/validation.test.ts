import { describe, it, expect } from "vitest";
import { isValidURL, validateCustomCode } from "./validation";

describe("validation utilities", () => {
  describe("isValidURL", () => {
    it.each(["http://example.com", "https://example.com/path?q=1"])(
      'accepts valid URL "%s"',
      (url) => {
        expect(isValidURL(url)).toBe(true);
      },
    );

    it.each([
      "not-a-url",
      "ftp://example.com",
      "http://localhost:8080",
      "http://127.0.0.1/test",
      "http://10.0.0.1/internal",
      "http://169.254.169.254/latest/meta-data",
      "https://example.",
    ])('rejects invalid URL "%s"', (url) => {
      expect(isValidURL(url)).toBe(false);
    });
  });

  describe("validateCustomCode", () => {
    it("returns null for empty or whitespace-only values", () => {
      expect(validateCustomCode("")).toBeNull();
      expect(validateCustomCode("   ")).toBeNull();
    });

    it.each(["abc", "my-custom_alias-1", "A123456789012345678901234567890Z"])(
      'accepts valid custom alias "%s"',
      (code) => {
        expect(validateCustomCode(code)).toBeNull();
      },
    );

    it.each([
      "ab",
      "abcdefghijklmnopqrstuvwxyz0123456",
      "-abc",
      "abc-",
      "_abc",
      "abc_",
      "bad/code",
      "bad.code",
      "bad code",
    ])('rejects malformed custom alias "%s"', (code) => {
      expect(validateCustomCode(code)).toMatch(/3-32 characters/i);
    });

    it.each(["login", "LOGIN", "Signup", "api", "docs", "assets", "admin"])(
      'rejects reserved alias "%s"',
      (code) => {
        expect(validateCustomCode(code)).toMatch(/reserved/i);
      },
    );
  });
});
