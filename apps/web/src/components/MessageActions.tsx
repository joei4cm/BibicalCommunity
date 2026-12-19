import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Icon } from "./icons";

export function MessageActions({
  position,
  favorite,
  close,
  reply,
  copy,
  toggleFavorite,
}: {
  position: { x: number; y: number };
  favorite: boolean;
  close: () => void;
  reply: () => void;
  copy: () => void;
  toggleFavorite: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.style.left = Math.max(8, Math.min(position.x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top = Math.max(8, Math.min(position.y, innerHeight - el.offsetHeight - 8)) + "px";
    return () => el.close();
  }, [position]);
  return createPortal(
    <dialog
      ref={ref}
      className="im-actions"
      aria-label={t("chat.actions")}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <button
        onClick={() => {
          close();
          reply();
        }}
      >
        <Icon name="reply" />
        {t("chat.reply")}
      </button>
      <button
        onClick={() => {
          close();
          copy();
        }}
      >
        <Icon name="copy" />
        {t("reader.copy")}
      </button>
      <button
        onClick={() => {
          close();
          toggleFavorite();
        }}
      >
        <Icon name="star" />
        {t(favorite ? "chat.unfavorite" : "chat.favorite")}
      </button>
    </dialog>,
    document.body,
  );
}
