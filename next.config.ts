import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // `next dev` prints every server action with its arguments; the settings page posts the mailbox
  // password through one (src/app/dev-log.test.ts).
  logging: { serverFunctions: false },
  // imapflow is loaded at runtime by the inbox sync action; keep it out of the server bundle.
  serverExternalPackages: ["imapflow"],
  // `next dev` would otherwise write an AGENTS.md into the repo; CLAUDE.md is this repo's agent guide.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
