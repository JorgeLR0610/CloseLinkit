import { useState } from "react";
import type { SyntheticEvent } from "react";
import "./HeroSection.css";
import toast from "react-hot-toast";
import { isValidURL, validateCustomCode } from "../../utils/validation";

interface Props {
  onShorten: (url: string, customCode?: string) => Promise<boolean>;
  isAuthenticated?: boolean;
}

export default function HeroSection({ onShorten, isAuthenticated = false }: Props) {
  const [url, setURL] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: SyntheticEvent) => {
    e.preventDefault();

    if (!isValidURL(url)) {
      setError("The provided URL is invalid or malformed");
      return;
    }

    const trimmedCustomCode = isAuthenticated ? customCode.trim() : "";
    if (trimmedCustomCode) {
      const customCodeError = validateCustomCode(trimmedCustomCode);
      if (customCodeError) {
        setError(customCodeError);
        return;
      }
    }

    setError(null);

    const isSuccess = trimmedCustomCode
      ? await onShorten(url, trimmedCustomCode)
      : await onShorten(url);

    if (isSuccess) {
      setURL("");
      setCustomCode("");
      toast.success("Short URL created!");
    }
  };

  return (
    <section className="hero fade-in">
      <h1 className="hero-title">URL shortening service</h1>
      <p className="hero-subtitle">Fast, secure, and incredibly easy to use.</p>

      <form className="hero-form-wrapper" onSubmit={handleSubmit}>
        <div className="hero-form glass-panel">
          <input
            type="text"
            required
            placeholder="Paste your link here"
            className="hero-input"
            value={url}
            onChange={(e) => {
              setURL(e.target.value);
              if (error) setError(null);
            }}
          />

          <button type="submit" className="hero-btn">
            Shorten URL
          </button>
        </div>

        {isAuthenticated && (
          <div className="hero-custom-code glass-panel fade-in">
            <label htmlFor="custom-alias-input" className="custom-code-prefix">
              Custom alias (optional) /
            </label>
            <input
              id="custom-alias-input"
              type="text"
              maxLength={32}
              placeholder="my-custom-link"
              className="custom-code-input"
              aria-label="Custom alias (optional)"
              value={customCode}
              onChange={(e) => {
                setCustomCode(e.target.value);
                if (error) setError(null);
              }}
            />
          </div>
        )}
      </form>
      {error && (
        <p className="hero-error fade-in" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
