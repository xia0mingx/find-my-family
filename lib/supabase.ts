import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * True when the app has been pointed at a Supabase project. The UI checks this
 * so a fresh clone renders a setup message instead of failing at import time.
 */
export const isSupabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(
  url ?? "http://localhost:54321",
  anonKey ?? "public-anon-key-not-set",
  { auth: { persistSession: false } },
);
