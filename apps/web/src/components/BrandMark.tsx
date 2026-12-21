import mark from "./galilee.json";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true" fill="currentColor">
      <path fill="var(--gold, #bc8439)" d={mark.star} />
      <path d={mark.sail} />
      <path opacity=".7" d={mark.jib} />
      <path d={mark.book} />
    </svg>
  );
}
