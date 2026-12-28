import { supabase } from "@/integrations/supabase/client";

export interface ChangePasswordResult {
  /** The password was not changed. */
  error: Error | null;
  /** The password changed, but other devices could not be signed out. */
  othersSignedOut: boolean;
}

/**
 * Change the signed-in user's password and end every other session for the
 * account, so a stolen or forgotten sign-in elsewhere stops working. The
 * current browser stays signed in.
 */
export async function changePasswordAndSignOutOthers(password: string): Promise<ChangePasswordResult> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error, othersSignedOut: false };
  try {
    const { error: revokeError } = await supabase.auth.signOut({ scope: "others" });
    return { error: null, othersSignedOut: !revokeError };
  } catch {
    return { error: null, othersSignedOut: false };
  }
}
