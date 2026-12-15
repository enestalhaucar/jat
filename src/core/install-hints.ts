/** What to install when a tool is missing, per platform. Turkish: shown to the owner as it is. */

export type Tool = "node" | "pnpm" | "tectonic";

const TECTONIC_DOCS = "https://tectonic-typesetting.github.io/en-US/install.html";

export function installHint(tool: Tool, platform: NodeJS.Platform = process.platform): string {
  switch (tool) {
    case "node":
      return platform === "darwin"
        ? "Node 22.13 veya üstünü kur: brew install node (ya da https://nodejs.org)"
        : "Node 22.13 veya üstünü kur: https://nodejs.org";
    case "pnpm":
      return "pnpm kur: npm install -g pnpm@10";
    case "tectonic":
      return platform === "darwin"
        ? "tectonic (LaTeX derleyicisi) kur: brew install tectonic"
        : `tectonic (LaTeX derleyicisi) kur: ${TECTONIC_DOCS}`;
  }
}
