import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Clears auth only in this browser.
 *
 * Shared staff accounts (client + PKL) must not tear down other people's
 * sessions when someone signs out on their machine. Default Supabase
 * `signOut()` is global and would revoke every active session for the user.
 */
export async function signOutThisBrowser(
  supabase: SupabaseClient,
): Promise<void> {
  await supabase.auth.signOut({ scope: "local" });
}
