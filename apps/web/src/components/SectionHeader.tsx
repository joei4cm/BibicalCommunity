import type { ReactNode } from "react";

export function SectionHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="section-head">
      <h1 className="page-title">{title}</h1>
      {children}
    </header>
  );
}
