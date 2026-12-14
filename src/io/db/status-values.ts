/**
 * The enumerated values moved to src/core/status-values.ts (P5b) so the pure status machine in
 * core/ does not import from io/. This re-export keeps the repository code and the CHECK drift
 * test (schema.test.ts) importing from the old path.
 */
export * from "@/core/status-values";
