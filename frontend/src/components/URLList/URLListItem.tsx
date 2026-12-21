import { useState } from "react";
import type { SyntheticEvent } from "react";
import { FaCalendarDays, FaHandPointer } from "react-icons/fa6";
import CopyButton from "../CopyButton/CopyButton";
import StatsButton from "../StatsButton/StatsButton";
import type { URLStats, URLItem } from "../../types/url";
import { isValidURL } from "../../utils/validation";

interface Props {
  item: URLItem;
  onDelete?: (shortURL: string) => Promise<void> | void;
  onEdit?: (shortURL: string, newOriginalURL: string) => Promise<boolean> | boolean;
  isAuthenticated?: boolean;
  accessToken?: string;
}

export default function URLListItem({
  item,
  onDelete,
  onEdit,
  isAuthenticated = false,
  accessToken,
}: Props) {
  const [displayedStats, setDisplayedStats] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editedURL, setEditedURL] = useState(item.originalURL);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [stats, setStats] = useState<URLStats | null>(() => {
    if (item.clickCount !== undefined && item.createdAt) {
      return {
        originalURL: item.originalURL,
        clickCount: item.clickCount,
        createdAt: new Date(item.createdAt),
      };
    }
    return null;
  });

  const formattedDate = stats?.createdAt
    ? new Date(stats.createdAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";

  const handleDelete = async () => {
    if (!onDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await onDelete(item.shortURL);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenEdit = () => {
    if (isEditing) {
      setIsEditing(false);
      setEditError(null);
      return;
    }
    setEditedURL(item.originalURL);
    setEditError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditedURL(item.originalURL);
    setEditError(null);
  };

  const handleSaveEdit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!onEdit || isSaving) return;

    const trimmedURL = editedURL.trim();
    if (!isValidURL(trimmedURL)) {
      setEditError("The provided URL is invalid or malformed");
      return;
    }

    setEditError(null);
    setIsSaving(true);
    try {
      const ok = await onEdit(item.shortURL, trimmedURL);
      if (ok) {
        setIsEditing(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="url-item glass-panel">
      <div className="url-item-main">
        <span className="original-url" title={item.originalURL}>
          {item.originalURL}
        </span>

        <div className="short-url-group">
          <span className="short-url">
            <a href={item.shortURL} target="_blank" rel="noopener noreferrer">
              {item.shortURL}
            </a>
          </span>

          <CopyButton textToCopy={item.shortURL} className="util-btns-small" />

          {isAuthenticated && (
            <StatsButton
              shortURL={item.shortURL}
              className={`util-btns-small ${displayedStats ? "active" : ""}`}
              displayedStats={displayedStats}
              setDisplayedStats={setDisplayedStats}
              setStats={setStats}
              stats={stats}
              accessToken={accessToken}
            />
          )}

          {onEdit && (
            <button
              type="button"
              onClick={handleOpenEdit}
              className={`util-btns-small ${isEditing ? "active" : ""}`}
              aria-label="Edit URL"
            >
              Edit
            </button>
          )}

          {onDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={isDeleting}
              className="util-btns-small btn-delete"
              aria-label={isDeleting ? "Deleting URL" : "Delete URL"}
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </button>
          )}
        </div>
      </div>

      {onEdit && isEditing && (
        <form
          className="url-item-edit fade-in"
          onSubmit={handleSaveEdit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              handleCancelEdit();
            }
          }}
        >
          <div className="url-edit-row">
            <input
              type="text"
              className="url-edit-input"
              aria-label="Destination URL"
              placeholder="https://example.com"
              value={editedURL}
              disabled={isSaving}
              onChange={(e) => {
                setEditedURL(e.target.value);
                if (editError) setEditError(null);
              }}
            />
            <button
              type="submit"
              disabled={isSaving}
              className="util-btns-small btn-save"
              aria-label={isSaving ? "Saving URL" : "Save URL"}
            >
              {isSaving ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleCancelEdit}
              className="util-btns-small"
            >
              Cancel
            </button>
          </div>
          {editError && (
            <p className="url-edit-error" role="alert">
              {editError}
            </p>
          )}
        </form>
      )}

      {isAuthenticated && displayedStats && stats && (
        <div className="url-item-stats fade-in">
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon">
                <FaHandPointer />
              </div>
              <div className="stat-info">
                <span className="stat-label">Total Clicks</span>
                <span className="stat-value">{stats.clickCount}</span>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon">
                <FaCalendarDays />
              </div>
              <div className="stat-info">
                <span className="stat-label">Created On</span>
                <span className="stat-value">{formattedDate}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
