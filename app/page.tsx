"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export default function HomePage() {
  const router = useRouter();
  const [name, setName] = useState("My family");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createCircle(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const { data, error: insertError } = await supabase
      .from("circles")
      .insert({ name: name.trim() || "My family" })
      .select("id")
      .single();

    if (insertError || !data) {
      setError(insertError?.message ?? "Could not create the circle.");
      setBusy(false);
      return;
    }
    router.push(`/circle/${data.id}`);
  }

  if (!isSupabaseConfigured) {
    return (
      <main className="shell">
        <div className="panel centered">
          <h1>Find My Family</h1>
          <p className="error">Supabase is not configured.</p>
          <p className="muted">
            Copy <code>.env.local.example</code> to <code>.env.local</code>, fill
            in your project URL and anon key, run{" "}
            <code>supabase/schema.sql</code> in the SQL editor, then restart{" "}
            <code>npm run dev</code>.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="panel centered">
        <h1>Find My Family</h1>
        <p className="muted">
          Make a circle, then send the link to the people you want on the map.
          Anyone with the link can join and be seen — treat it like a key.
        </p>
        <form onSubmit={createCircle} className="stack">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Circle name"
            maxLength={60}
            aria-label="Circle name"
          />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Creating…" : "Create a circle"}
          </button>
        </form>
        {error ? <p className="error">{error}</p> : null}
        <p className="fineprint">
          Locations are shared only while the page is open, and history is
          deleted after 7 days.
        </p>
      </div>
    </main>
  );
}
