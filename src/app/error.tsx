"use client";

import { useEffect } from "react";
import { reportError } from "@/components/ErrorReporter";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { reportError({ message: error.message, stack: error.stack, digest: error.digest }); }, [error]);
  return (
    <div className="card stack" style={{ maxWidth: 520, marginInline: "auto" }}>
      <h1>Something went wrong</h1>
      <p className="muted">The problem has been reported to the Housy team. Try again, and contact support if it keeps happening.</p>
      <button className="btn" type="button" onClick={reset}>Try again</button>
    </div>
  );
}
