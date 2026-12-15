import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // imapflow is loaded at runtime by the inbox sync action; keep it out of the server bundle.
  serverExternalPackages: ["imapflow"],
  // `next dev` would otherwise write an AGENTS.md into the repo; CLAUDE.md is this repo's agent guide.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
