import type { URLItem } from "../../types/url";
import "./URLList.css";
import URLListItem from "./URLListItem";

interface Props {
  history: URLItem[];
  onDelete?: (shortURL: string) => Promise<void> | void;
  onEdit?: (shortURL: string, newOriginalURL: string) => Promise<boolean> | boolean;
  isAuthenticated?: boolean;
  accessToken?: string;
}

export default function URLList({
  history,
  onDelete,
  onEdit,
  isAuthenticated,
  accessToken,
}: Props) {
  return (
    <div className="url-list-container fade-in">
      <h3 className="list-title">List of shortened URLs</h3>
      <div className="url-list">
        {history.map((item) => (
          <URLListItem
            key={item.shortURL}
            item={item}
            onDelete={onDelete}
            onEdit={onEdit}
            isAuthenticated={isAuthenticated}
            accessToken={accessToken}
          />
        ))}
      </div>
    </div>
  );
}
