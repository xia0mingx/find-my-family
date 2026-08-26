"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import CircleMap from "@/components/CircleMap";
import JoinForm from "@/components/JoinForm";
import MemberList from "@/components/MemberList";
import { useCircle } from "@/hooks/useCircle";
import { useLocationReporter } from "@/hooks/useLocationReporter";
import { clearIdentity, colorForName, loadIdentity, saveIdentity } from "@/lib/identity";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export default function CircleView({ circleId }: { circleId: string }) {
  const [circleName, setCircleName] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [meId, setMeId] = useState<string | null>(null);
  const [identityChecked, setIdentityChecked] = useState(false);
  const [focusedMemberId, setFocusedMemberId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const { members, error: circleError, reload } = useCircle(circleId);
  const me = members.find((m) => m.id === meId) ?? null;
  const paused = me?.sharing_paused ?? false;

  const reporter = useLocationReporter({ circleId, memberId: meId, paused });

  // Resolve the circle itself, and the stored identity for it.
  useEffect(() => {
    // Render already short-circuits on an unconfigured project, so there is
    // nothing to resolve here.
    if (!isSupabaseConfigured) return;
    let active = true;

    void (async () => {
      const { data } = await supabase
        .from("circles")
        .select("name")
        .eq("id", circleId)
        .maybeSingle();
      if (!active) return;
      if (!data) {
        setMissing(true);
        setIdentityChecked(true);
        return;
      }
      setCircleName(data.name);

      const stored = loadIdentity(circleId);
      if (stored) {
        // Confirm the row still exists — the circle may have been reset.
        const { data: row } = await supabase
          .from("members")
          .select("id")
          .eq("id", stored.memberId)
          .maybeSingle();
        if (!active) return;
        if (row) setMeId(stored.memberId);
        else clearIdentity(circleId);
      }
      setIdentityChecked(true);
    })();

    return () => {
      active = false;
    };
  }, [circleId]);

  const join = useCallback(
    async (name: string) => {
      const { data, error } = await supabase
        .from("members")
        .insert({ circle_id: circleId, name, color: colorForName(name) })
        .select("id")
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not join.");
      saveIdentity(circleId, { memberId: data.id, name });
      setMeId(data.id);
      await reload();
    },
    [circleId, reload],
  );

  const togglePause = useCallback(async () => {
    if (!meId) return;
    // Pausing is visible to the whole circle by design — it flips a shared
    // flag rather than quietly dropping out of the map.
    await supabase
      .from("members")
      .update({ sharing_paused: !paused })
      .eq("id", meId);
    await reload();
  }, [meId, paused, reload]);

  const copyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }, []);

  if (!isSupabaseConfigured) {
    return (
      <main className="shell">
        <div className="panel centered">
          <h1>Supabase is not configured</h1>
          <p className="muted">
            Fill in <code>.env.local</code> and restart the dev server.
          </p>
        </div>
      </main>
    );
  }

  if (missing) {
    return (
      <main className="shell">
        <div className="panel centered">
          <h1>Circle not found</h1>
          <p className="muted">This link is wrong, or the circle was deleted.</p>
          <Link className="primary" href="/">
            Start a new circle
          </Link>
        </div>
      </main>
    );
  }

  if (!identityChecked || circleName === null) {
    return (
      <main className="shell">
        <div className="panel centered">
          <p className="muted">Loading circle…</p>
        </div>
      </main>
    );
  }

  if (!meId) {
    return (
      <main className="shell">
        <JoinForm circleName={circleName} onJoin={join} />
      </main>
    );
  }

  return (
    <main className="app">
      <aside className="sidebar">
        <header className="sidebar-head">
          <h1>{circleName}</h1>
          <button type="button" className="link" onClick={copyLink}>
            {copied ? "Link copied" : "Copy invite link"}
          </button>
        </header>

        <section className="status">
          <div className={`dot ${reporter.status}`} aria-hidden />
          <div>
            <strong>{statusLabel(reporter.status)}</strong>
            {reporter.message ? (
              <p className="muted small">{reporter.message}</p>
            ) : null}
          </div>
        </section>

        <button
          type="button"
          className={paused ? "primary" : "secondary"}
          onClick={togglePause}
        >
          {paused ? "Resume sharing" : "Pause my sharing"}
        </button>
        <p className="fineprint">
          {paused
            ? "Your family can see that you paused, and your last known spot."
            : "Everyone in this circle can see where you are."}
        </p>

        <h2>Family</h2>
        <MemberList
          members={members}
          meId={meId}
          focusedMemberId={focusedMemberId}
          onFocus={setFocusedMemberId}
        />

        {circleError ? <p className="error small">{circleError}</p> : null}
      </aside>

      <div className="map-area">
        <CircleMap members={members} focusedMemberId={focusedMemberId} />
      </div>
    </main>
  );
}

function statusLabel(status: ReturnType<typeof useLocationReporter>["status"]) {
  switch (status) {
    case "reporting":
      return "Sharing your location";
    case "prompting":
      return "Waiting for location permission";
    case "paused":
      return "Sharing paused";
    case "denied":
      return "Location blocked";
    case "unsupported":
      return "Location unavailable";
    case "error":
      return "Location problem";
    default:
      return "Not sharing yet";
  }
}
