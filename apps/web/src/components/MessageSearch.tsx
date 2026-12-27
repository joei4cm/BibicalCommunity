import { chatMatches } from "@logoshome/shared";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, IconSearch } from "./icons";

export function MessageSearch({
  items,
  close,
  jump,
}: {
  items: { id: string; text: string }[];
  close: () => void;
  jump: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((m) => chatMatches(q, [m.text])).reverse() : [];
  }, [items, query]);
  const index = offset < matches.length ? offset : 0;
  const target = matches[index]?.id;
  useEffect(() => {
    if (target) jump(target);
  }, [target, jump]);

  function move(step: number) {
    if (matches.length) setOffset((index + step + matches.length) % matches.length);
  }
  return (
    <div className="im-find" role="search">
      <IconSearch />
      <input
        type="search"
        autoFocus
        aria-label={t("chat.find")}
        placeholder={t("chat.findHint")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOffset(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") move(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      />
      <span role="status">
        {query.trim() && (matches.length ? index + 1 + "/" + matches.length : "0")}
      </span>
      <button
        type="button"
        disabled={!matches.length}
        aria-label={t("chat.prevMatch")}
        onClick={() => move(1)}
      >
        <Icon name="up" />
      </button>
      <button
        type="button"
        disabled={!matches.length}
        aria-label={t("chat.nextMatch")}
        onClick={() => move(-1)}
      >
        <Icon name="down" />
      </button>
      <button type="button" aria-label={t("landing.close")} onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  );
}
