import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // `next dev` prints every server action with its arguments; the settings page posts the mailbox
  // password through one (src/app/dev-log.test.ts).
  logging: { serverFunctions: false },
  // Loaded at runtime (inbox sync, CV upload); keep them out of the server bundle.
  serverExternalPackages: ["imapflow", "unpdf"],
  // `next dev` would otherwise write an AGENTS.md into the repo; CLAUDE.md is this repo's agent guide.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // The CV upload takes files up to 5 MB (MAX_CV_BYTES); the default for actions is 1 MB.
    serverActions: { bodySizeLimit: "6mb" },
  },
};

export default nextConfig;
