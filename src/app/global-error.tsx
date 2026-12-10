"use client";

import { useEffect } from "react";
import { reportError } from "@/components/ErrorReporter";

/** Shown only if the whole page frame fails; it brings its own page and plain styles. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { reportError({ message: error.message, stack: error.stack, digest: error.digest }); }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#0f1115", color: "#f2f2f2", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, padding: 16 }}>
        <main style={{ maxWidth: 460, background: "#1a1d24", borderRadius: 16, padding: 24, boxShadow: "0 12px 40px rgba(0,0,0,.4)" }}>
          <h1 style={{ marginTop: 0, fontSize: 22 }}>Something went wrong</h1>
          <p style={{ color: "#b8bcc6" }}>The problem has been reported to the Housy team. Try again, and contact support if it keeps happening.</p>
          <button type="button" onClick={reset} style={{ minHeight: 44, padding: "0 18px", borderRadius: 10, border: 0, background: "#e0a526", color: "#111", fontWeight: 600, cursor: "pointer" }}>Try again</button>
        </main>
      </body>
    </html>
  );
}
