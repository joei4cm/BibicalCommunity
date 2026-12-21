/** Stroke icon set for chat / calls chrome (no emoji glyphs).
 * Colors follow `currentColor` so day / blush / sepia / night / highContrast all work.
 */
import type { ReactNode } from "react";

type IconProps = {
  className?: string;
  title?: string;
};

function Svg({
  className,
  title,
  children,
  filled = false,
}: IconProps & { children: ReactNode; filled?: boolean }) {
  return (
    <svg
      className={`ui-icon${filled ? " ui-icon--filled" : ""}${className ? ` ${className}` : ""}`}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

const stroke = {
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** Classic corner handset — place / outbound call. */
export function IconPhone(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        {...stroke}
        d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"
      />
    </Svg>
  );
}

/** Incoming accept — same handset; button color carries the meaning. */
export function IconPhoneAccept(props: IconProps) {
  return <IconPhone {...props} />;
}

/** End call — classic downward receiver (filled; readable on the red button). */
export function IconPhoneHangup(props: IconProps) {
  return (
    <Svg {...props} filled>
      {/* Scale + nudge so the filled receiver sits optically centered in the round button */}
      <g transform="translate(12 12.4) scale(1.12) translate(-12 -11.5)">
        <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08A.996.996 0 0 1 0 12.37c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.68-1.36-2.66-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
      </g>
    </Svg>
  );
}

export function IconVideo(props: IconProps) {
  return (
    <Svg {...props}>
      <rect {...stroke} x="2.5" y="6.5" width="13.5" height="11" rx="2" />
      <path {...stroke} d="m16 10.2 4.4-2.75a.6.6 0 0 1 .9.52v8.06a.6.6 0 0 1-.9.52L16 13.8" />
    </Svg>
  );
}

export function IconVideoOff(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="M10.66 6.5H16a2 2 0 0 1 2 2v.34" />
      <path {...stroke} d="M16 10.2v3.6l4.4 2.75a.6.6 0 0 0 .9-.52V7.97a.6.6 0 0 0-.9-.52L16 10.2z" />
      <path {...stroke} d="M2.5 8.5v7a2 2 0 0 0 2 2H14" />
      <path {...stroke} d="m3 4 17 14" />
    </Svg>
  );
}

/** Soft smile for emoji picker trigger. */
export function IconEmoji(props: IconProps) {
  return (
    <Svg {...props}>
      <circle {...stroke} cx="12" cy="12" r="8.5" />
      <path {...stroke} d="M8.5 14s1.4 2 3.5 2 3.5-2 3.5-2" />
      <circle cx="9" cy="10" r="1" fill="currentColor" />
      <circle cx="15" cy="10" r="1" fill="currentColor" />
    </Svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="M12 5.5v13M5.5 12h13" />
    </Svg>
  );
}

export function IconPaperclip(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        {...stroke}
        d="m16.5 7-7.6 7.6a2.1 2.1 0 0 0 3 3l7.5-7.5a3.7 3.7 0 0 0-5.2-5.2l-7.6 7.6a5.2 5.2 0 0 0 7.4 7.4l6.4-6.4"
      />
    </Svg>
  );
}

export function IconMore(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="6" cy="12" r="1.35" fill="currentColor" />
      <circle cx="12" cy="12" r="1.35" fill="currentColor" />
      <circle cx="18" cy="12" r="1.35" fill="currentColor" />
    </Svg>
  );
}

export function IconChevronLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="m15 6-6 6 6 6" />
    </Svg>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function IconSend(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="m22 2-7 20-4-9-9-4Z" />
      <path {...stroke} d="M22 2 11 13" />
    </Svg>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle {...stroke} cx="11" cy="11" r="6.25" />
      <path {...stroke} d="m16.5 16.5 4 4" />
    </Svg>
  );
}

/** Single check — message sent (WhatsApp / Telegram style). */
export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="m5 12.5 4.2 4.2L19 7" strokeWidth={2} />
    </Svg>
  );
}

/** Double check — peer has read (when they share read receipts). */
export function IconCheckRead(props: IconProps) {
  return (
    <Svg {...props}>
      <path {...stroke} d="m2.5 12.5 4.2 4.2L15.5 7" strokeWidth={2} />
      <path {...stroke} d="m8.5 12.5 4.2 4.2L21.5 7" strokeWidth={2} />
    </Svg>
  );
}

const paths = {
  compare: "M3 4h7v16H3z M14 4h7v16h-7z",
  add: "M5 12h14 M12 5v14",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  enlarge: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  ready: "M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0ZM7 12l3 3 7-7",
  archive: "M3 4h18v5H3z M5 9v11h14V9m-10 4h6",
  pause: "M8 5v14m8-14v14",
  play: "M6 4v16l13-8z",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3m-4 5v2",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  reply: "M9 5 2 12l7 7v-4c6 0 10 0 13 5-1-8-5-11-13-11z",
  pin: "m15 3 6 6m-2-2-6 7v4l-7-7h4l7-6M9 15l-6 6",
  up: "m6 15 6-6 6 6",
  star: "m12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z",
  compose: "M12 4H5Q3 4 3 6v13q0 2 2 2h13q2 0 2-2v-7M9 15l1-4 9-9 3 3-9 9Z",
  book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
  plan: "M4 5h16v16H4z M8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4",
  chat: "M21 11a9 8 0 0 1-12 7.6L3 21l1.6-5.5A9 8 0 1 1 21 11ZM8 11h.1M12 11h.1M16 11h.1",
  channel: "M3 10h4l12-6v16L7 14H3ZM7 10v4l2 6h4l-2-4M22 9v6",
  people: "M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 20c0-8 16-8 16 0M18 5q5 3 0 6m1 4q3 1 3 4",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c0-9 16-9 16 0",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
  down: "M6 9l6 6 6-6",
  arrow: "M3 12h17m-7-7 7 7-7 7",
  copy: "M9 8h12v13H9zM5 16H3V3h12v2",
  mic: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v4m-3 0h6",
  micOff:
    "M3 3l18 18M9 10v2a3 3 0 0 0 5 2M9 5a3 3 0 0 1 6 1v4M5 11a7 7 0 0 0 11 6m2-3 1-3m-7 7v4m-3 0h6",
  flip: "M3 10a9 9 0 0 1 15-4l2 2m0-5v5h-5M21 14a9 9 0 0 1-15 4l-2-2m0 5v-5h5M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  close: "M5 5l14 14M19 5 5 19",
  eye: "M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  eyeOff: "M3 3l18 18M9 5.2Q16 3 22 12l-3 4M6 7l-4 5q6 9 14 6",
  leaf: "M3 22 15 10M6 19C-3 4 16 7 21 2c0 12-1 19-15 17Z",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <Svg>
      <path {...stroke} d={paths[name]} />
    </Svg>
  );
}
