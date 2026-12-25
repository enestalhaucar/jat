"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useListHref, useRememberList } from "@/app/components/list-memory";

export const NAV_ITEMS = [
  { href: "/", label: "Genel bakış" },
  { href: "/applications", label: "Başvurular" },
  { href: "/inbox", label: "Gelen kutusu" },
  { href: "/queue", label: "Kuyruk" },
  { href: "/blocked", label: "Takılanlar" },
  { href: "/skipped", label: "Atlananlar" },
  { href: "/blacklist", label: "Kara liste" },
  { href: "/settings", label: "Ayarlar" },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({ item, active }: { item: (typeof NAV_ITEMS)[number]; active: boolean }) {
  return (
    <Link
      href={useListHref(item.href)}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "rounded-md bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-700"
          : "rounded-md px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-100"
      }
    >
      {item.label}
    </Link>
  );
}

export function Nav() {
  const pathname = usePathname();
  useRememberList();
  return (
    <nav aria-label="Ana gezinme" className="flex flex-col gap-0.5 p-3">
      {NAV_ITEMS.map((item) => (
        <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} />
      ))}
    </nav>
  );
}
