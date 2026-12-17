"use client";
import Link from "next/link";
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
            <Icon /><span>{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
