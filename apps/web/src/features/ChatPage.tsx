import { SectionHeader } from "../components/SectionHeader";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChatPanel } from "./ChatPanel";
import { ContactsPanel } from "./ContactsPanel";
import { CalendarPanel } from "./CalendarPanel";
import { InboxPanel } from "./InboxPanel";
import { useCommsBadges } from "../hooks/useCommsBadges";
import { formatBadgeCount, notifyCommsBadgesChanged } from "../lib/comms-badges";

type CommsTab = "chat" | "contacts" | "calendar" | "inbox";

function parseTab(raw: string | null): CommsTab {
  if (raw === "contacts" || raw === "calendar" || raw === "inbox" || raw === "chat") return raw;
  return "chat";
}

export function ChatPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = useMemo(() => parseTab(searchParams.get("tab")), [searchParams]);
  const [threadOpen, setThreadOpen] = useState(false);
  const { badges } = useCommsBadges();

  const setTab = useCallback(
    (next: CommsTab) => {
      setThreadOpen(false);
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete("peer");
          p.delete("conversation");
          if (next === "chat") p.delete("tab");
          else p.set("tab", next);
          return p;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const openChatWith = useCallback(
    (userId: string) => {
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.delete("tab");
          p.delete("conversation");
          p.set("peer", userId);
          return p;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const immersive = tab === "chat" && threadOpen;

  const tabBadges: Record<CommsTab, string> = {
    chat: formatBadgeCount(badges.chatUnread),
    contacts: formatBadgeCount(badges.friendRequestsPending),
    calendar: formatBadgeCount(badges.calendarPending),
    inbox: formatBadgeCount(badges.inboxUnread),
  };

  const renderHeader = (action?: ReactNode) => (
    <>
      <SectionHeader title={t("nav.chat")}>{action}</SectionHeader>
      <div
        className="comms-tabs plans-tabs"
        role="tablist"
        aria-label={t("nav.chat")}
        data-testid="comms-tabs"
      >
        {(
          [
            ["chat", "comms.chat"],
            ["contacts", "comms.contacts"],
            ["calendar", "comms.calendar"],
            ["inbox", "comms.inbox"],
          ] as const
        ).map(([id, key]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`plans-tab${tab === id ? " is-active" : ""}`}
            data-testid={`comms-tab-${id}`}
            onClick={() => setTab(id)}
          >
            <span>{t(key)}</span>
            {tabBadges[id] ? (
              <span className="nav-badge" data-testid={`comms-badge-${id}`}>
                {tabBadges[id]}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </>
  );

  return (
    <section
      className={`chat-page app-folio${immersive ? " is-im-thread" : ""}`}
      data-testid="chat-page"
    >
      {(tab === "calendar" || tab === "inbox") && renderHeader()}
      {tab === "chat" && (
        <ChatPanel
          renderHeader={renderHeader}
          onThreadOpenChange={setThreadOpen}
          onBadgesMaybeChanged={notifyCommsBadgesChanged}
        />
      )}
      {tab === "contacts" && (
        <ContactsPanel
          renderHeader={renderHeader}
          onOpenChat={openChatWith}
          onBadgesMaybeChanged={notifyCommsBadgesChanged}
        />
      )}
      {tab === "calendar" && <CalendarPanel onBadgesMaybeChanged={notifyCommsBadgesChanged} />}
      {tab === "inbox" && (
        <InboxPanel
          onOpenContacts={() => setTab("contacts")}
          onBadgesMaybeChanged={notifyCommsBadgesChanged}
        />
      )}
    </section>
  );
}
