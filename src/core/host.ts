/**
 * DNS-rebinding guard. The built-in browser opens untrusted job pages; a page on a
 * rebinding domain could reach the local dashboard. Only exact local Host headers pass.
 */
export function isAllowedHost(host: string | null | undefined, port: string | number): boolean {
  if (!host) return false;
  const value = host.trim().toLowerCase();
  const p = String(port);
  return value === `127.0.0.1:${p}` || value === `localhost:${p}`;
}

/** Port the dashboard listens on; `next dev` / `next start` read the same PORT variable. */
export function dashboardPort(env: Record<string, string | undefined> = process.env): string {
  const port = env.PORT?.trim();
  return port && /^\d+$/.test(port) ? port : "4317";
}
