/**
 * localDayRange moved to src/core/time.ts (P9a) so the pure limits in core/ do not import from io/.
 * This re-export keeps `@/io/db/repo/time` and the repo barrel working.
 */
export * from "@/core/time";
