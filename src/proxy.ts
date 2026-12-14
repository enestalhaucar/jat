import { NextResponse, type NextRequest } from "next/server";
import { dashboardPort, isAllowedHost } from "@/core/host";

// Next 16 renamed the middleware file convention to "proxy" (middleware.ts is deprecated).
export function proxy(request: NextRequest) {
  if (!isAllowedHost(request.headers.get("host"), dashboardPort())) {
    return new NextResponse("Forbidden", { status: 403, headers: { "content-type": "text/plain" } });
  }
  return NextResponse.next();
}
