"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { IconBook, IconChat, IconDash, IconGear, IconWork } from "@/components/icons";

const ICONS = { chat: IconChat, work: IconWork, dashboard: IconDash, knowledge: IconBook, admin: IconGear };
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };

export function NavLinks({ links }: { links: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="main">
      {links.map((l) => {
        const Icon = ICONS[l.icon];
        return (
          <Link key={l.href} href={l.href} aria-current={path.startsWith(l.href) ? "page" : undefined}>
            <Icon /><span>{l.label}</span><Pending />
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * While a page is on its way, the main area shows a skeleton instead of the old page (Phase 4).
 * Done with the link's own pending state, so the first load of a page is not slowed by a streamed fallback.
 */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="nav-pending" aria-hidden /> : null;
}
