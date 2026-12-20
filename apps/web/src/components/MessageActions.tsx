import { useLayoutEffect, useRef } from "react";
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
  onPin,
  pinned,
}: {
  position: { x: number; y: number; above?: number };
  favorite: boolean;
  close: () => void;
  reply?: () => void;
  copy: () => void;
  toggleFavorite: () => void;
  onPin?: () => void;
  pinned?: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.style.left = Math.max(8, Math.min(position.x, innerWidth - el.offsetWidth - 8)) + "px";
    const top = window.visualViewport?.offsetTop ?? 0;
    const limit = top + (window.visualViewport?.height ?? innerHeight) - el.offsetHeight - 8;
    const above = (position.above ?? 0) - el.offsetHeight - 6;
    const y = position.y > limit && above >= top + 8 ? above : position.y;
    el.style.top = Math.max(top + 8, Math.min(y, limit)) + "px";
    return () => el.close();
  }, [position]);
  return createPortal(
    <dialog
      ref={ref}
      className="im-actions"
      aria-label={t("chat.actions")}
      onCancel={close}
      // A long press opens this dialog under a finger still on the screen.
      // Ignore the click synthesized on release until the next actual press.
      onPointerDownCapture={() => {
        pressed.current = true;
      }}
      onClickCapture={(e) => {
        if (e.detail && !pressed.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {onPin && (
        <button
          data-testid="message-pin"
          onClick={() => {
            close();
            onPin();
          }}
        >
          <Icon name="pin" />
          {t(pinned ? "board.unpin" : "board.pin")}
        </button>
      )}
      {reply && (
        <button
          onClick={() => {
            close();
            reply();
          }}
        >
          <Icon name="reply" />
          {t("chat.reply")}
        </button>
      )}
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
