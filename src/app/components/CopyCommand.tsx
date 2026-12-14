"use client";

import { useState } from "react";

export function CopyCommand({ command, disabledReason }: { command: string; disabledReason?: string }) {
  const [copied, setCopied] = useState(false);
  const disabled = disabledReason !== undefined;

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <div className="flex items-start gap-3">
        <code
          className={`block flex-1 rounded-md border px-3 py-2 text-sm break-words ${
            disabled ? "border-neutral-200 bg-neutral-100 text-neutral-400" : "border-neutral-300 bg-neutral-50 text-neutral-900"
          }`}
        >
          {command}
        </code>
        <button
          type="button"
          onClick={copy}
          disabled={disabled}
          className="shrink-0 rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {copied ? "Kopyalandı" : "Kopyala"}
        </button>
      </div>
      {disabled ? <p className="mt-2 text-sm text-red-700">{disabledReason}</p> : null}
    </div>
  );
}
