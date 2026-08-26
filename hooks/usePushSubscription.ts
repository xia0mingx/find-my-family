"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * Web Push enrolment for one member.
 *
 * Push is the enhancement, not the alert channel — the in-app feed is what is
 * guaranteed to work. Every branch here degrades to a plain reason string the
 * UI can show, because there are many ways for this to be unavailable:
 *
 *  - no VAPID key configured (the project has not set up push at all)
 *  - no service worker / PushManager (private windows, older browsers)
 *  - iOS Safari, which only allows push once the site is installed to the home
 *    screen as a PWA
 *  - the member simply declining the permission prompt
 */

export type PushState =
  | "unconfigured"
  | "unsupported"
  | "needs-install"
  | "denied"
  | "off"
  | "on"
  | "working";

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

/**
 * VAPID keys are base64url; PushManager wants raw bytes. The buffer is
 * allocated explicitly so the type is Uint8Array<ArrayBuffer> — applicationServerKey
 * rejects the SharedArrayBuffer-inclusive default.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const raw = window.atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function supportsPush(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * iOS grants push only to home-screen installs. Detect that case specifically
 * so the UI can say "add to home screen" rather than "unsupported".
 */
function isIosBrowserWithoutInstall(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  if (!isIos) return false;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !standalone;
}

export function usePushSubscription(opts: {
  circleId: string;
  memberId: string | null;
}) {
  const { circleId, memberId } = opts;
  const [state, setState] = useState<PushState>("off");
  const [error, setError] = useState<string | null>(null);

  // Reflect the existing subscription, if the member already enrolled on this
  // device. Runs in an async callback, so no setState in the effect body.
  useEffect(() => {
    if (!memberId) return;

    let active = true;
    void (async () => {
      if (!VAPID_PUBLIC_KEY) {
        if (active) setState("unconfigured");
        return;
      }
      if (!supportsPush()) {
        if (active) {
          setState(isIosBrowserWithoutInstall() ? "needs-install" : "unsupported");
        }
        return;
      }
      if (Notification.permission === "denied") {
        if (active) setState("denied");
        return;
      }
      try {
        const registration = await navigator.serviceWorker.getRegistration("/sw.js");
        const existing = await registration?.pushManager.getSubscription();
        if (active) setState(existing ? "on" : "off");
      } catch {
        if (active) setState("off");
      }
    })();

    return () => {
      active = false;
    };
  }, [memberId]);

  const enable = useCallback(async () => {
    if (!memberId || !VAPID_PUBLIC_KEY) return;
    setState("working");
    setError(null);

    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        }));

      const json = subscription.toJSON();
      if (!json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("The browser returned an unusable subscription.");
      }

      const { error: upsertError } = await supabase
        .from("push_subscriptions")
        .upsert({
          endpoint: subscription.endpoint,
          circle_id: circleId,
          member_id: memberId,
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        });
      if (upsertError) throw new Error(upsertError.message);

      setState("on");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enable alerts.");
      setState("off");
    }
  }, [circleId, memberId]);

  const disable = useCallback(async () => {
    const previous = state;
    setState("working");
    setError(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/sw.js");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        // Browser first, row second. If the row outlives the browser
        // subscription, /api/push prunes it on the next 404/410; the other
        // order can leave a live subscription the server no longer knows
        // about, with the UI still claiming alerts are on.
        await subscription.unsubscribe();
        await supabase
          .from("push_subscriptions")
          .delete()
          .eq("endpoint", subscription.endpoint);
      }
      setState("off");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not turn alerts off.");
      // Restore whatever state we were entered from — hardcoding "on" would
      // claim alerts are enabled even when they never were.
      setState(previous);
    }
  }, [state]);

  return { state, error, enable, disable };
}
