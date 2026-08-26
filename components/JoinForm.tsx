"use client";

import { useState } from "react";

export default function JoinForm({
  circleName,
  onJoin,
}: {
  circleName: string;
  onJoin: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await onJoin(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join.");
      setBusy(false);
    }
  }

  return (
    <div className="panel centered">
      <h1>{circleName}</h1>
      <p className="muted">
        Enter the name your family will see on the map. Your browser shares your
        location only while this page is open, and you can pause it at any time.
      </p>
      <form onSubmit={submit} className="stack">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          maxLength={40}
          autoFocus
          aria-label="Your name"
        />
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          {busy ? "Joining…" : "Join this circle"}
        </button>
      </form>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}
