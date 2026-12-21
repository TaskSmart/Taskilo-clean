import { Button } from "@rakazo/ui-web";
import type { LucideIcon } from "lucide-react";

/** Rows that open another Coach page, one per destination. */
export function CoachLinks({
  links,
}: {
  links: readonly { label: string; icon: LucideIcon; onClick: () => void }[];
}) {
  return (
    <nav className="grid rounded-xl border border-border p-1">
      {links.map(({ label, icon: Icon, onClick }) => (
        <Button key={label} variant="ghost" className="justify-start" onClick={onClick}>
          <Icon data-icon="inline-start" />
          {label}
        </Button>
      ))}
    </nav>
  );
}
