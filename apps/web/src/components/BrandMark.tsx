export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 44" aria-hidden="true" fill="none">
      <path stroke="var(--gold, #ae762f)" strokeWidth="2.5" d="M24 2v17M17 8h14" />
      <path fill="currentColor" d="M4 14q11 0 19 8v17Q14 31 4 31zm40 0q-11 0-19 8v17q9-8 19-8z" />
      <path stroke="currentColor" strokeWidth="2" d="M1 18v17q10 0 20 6m26-23v17q-10 0-20 6" />
    </svg>
  );
}
