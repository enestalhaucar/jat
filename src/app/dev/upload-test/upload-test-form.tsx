"use client";

import { useState } from "react";

type Picked = { name: string; size: number; type: string; headHex: string };

export function UploadTestForm() {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [submitted, setSubmitted] = useState<Picked | null>(null);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return setPicked(null);
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const headHex = Array.from(head, (b) => b.toString(16).padStart(2, "0")).join(" ");
    setPicked({ name: file.name, size: file.size, type: file.type, headHex });
  }

  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(picked);
      }}
    >
      <label className="block">
        <span className="block font-medium">Resume / CV (PDF)</span>
        <input
          id="resume"
          name="resume"
          type="file"
          accept="application/pdf"
          onChange={onChange}
          className="mt-1 block"
          data-testid="resume-input"
        />
      </label>
      <p data-testid="picked">
        Seçilen: {picked ? `${picked.name} · ${picked.size} bayt · ${picked.type || "?"} · ilk baytlar ${picked.headHex}` : "yok"}
      </p>
      <button type="submit" className="rounded bg-neutral-900 px-4 py-2 text-white">
        Gönder
      </button>
      <p data-testid="submitted">
        Gönderilen: {submitted ? `${submitted.name} (${submitted.size} bayt)` : "yok"}
      </p>
    </form>
  );
}
