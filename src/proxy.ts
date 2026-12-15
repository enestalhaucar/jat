import { NextResponse, type NextRequest } from "next/server";
import { dashboardPort, isAllowedHost } from "@/core/host";

/** Framed by the application page (CV preview); everything else is never framed. */
const FRAMED_BY_DASHBOARD = "/api/files";

/**
 * The owner's browser also opens untrusted job pages. One of them could load the dashboard in an
 * invisible frame under its own button and have the owner approve a queue item by clicking it.
 *
 * Referrer-Policy is `same-origin`, not `no-referrer`: the latter makes the browser send
 * `Origin: null` with form posts, which Next refuses as a cross-site server action.
 */
function securityHeaders(pathname: string): Record<string, string> {
  const own = pathname === FRAMED_BY_DASHBOARD;
  return {
    "X-Frame-Options": own ? "SAMEORIGIN" : "DENY",
    "Content-Security-Policy": `frame-ancestors ${own ? "'self'" : "'none'"}`,
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

// Next 16 renamed the middleware file convention to "proxy" (middleware.ts is deprecated).
export function proxy(request: NextRequest) {
  const headers = securityHeaders(request.nextUrl.pathname);
  if (!isAllowedHost(request.headers.get("host"), dashboardPort())) {
    return new NextResponse("Forbidden", { status: 403, headers: { ...headers, "content-type": "text/plain" } });
  }
  return NextResponse.next({ headers });
}
