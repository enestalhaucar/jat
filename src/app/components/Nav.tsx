"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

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

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ana gezinme" className="flex flex-col gap-0.5 p-3">
      {NAV_ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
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
      })}
    </nav>
  );
}
