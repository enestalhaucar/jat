"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { isListPath, listHref, parseListHref } from "@/core/dashboard/lists";

/**
 * Remembers, for this browser tab, the filters each list was last shown with, so the menu leads back
 * to the list as it was left. "Temizle" shows the list without filters and so clears the memory.
 */

const PREFIX = "jat-list:";
const CHANGED = "jat-list-changed";

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}

function read(path: string): string {
  try {
    return parseListHref(sessionStorage.getItem(PREFIX + path))?.href ?? path;
  } catch {
    return path; // storage switched off in the browser
  }
}

/** Where a menu item leads: its list as it was last shown, else the plain page. */
export function useListHref(path: string): string {
  return useSyncExternalStore(
    subscribe,
    () => (isListPath(path) ? read(path) : path),
    () => path,
  );
}

export function useRememberList(): void {
  const pathname = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    if (!isListPath(pathname)) return;
    try {
      sessionStorage.setItem(PREFIX + pathname, listHref(pathname, new URLSearchParams(params)));
    } catch {
      return;
    }
    window.dispatchEvent(new Event(CHANGED));
  }, [pathname, params]);
}
