import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "JAT",
  description: "İş başvuru takibi",
};

// The dashboard shell (top bar, navigation) lives in src/app/(dash)/layout.tsx.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body className="min-h-screen bg-neutral-50 text-[15px] text-neutral-900 antialiased">{children}</body>
    </html>
  );
}
