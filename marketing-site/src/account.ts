import { useEffect, useState } from 'react';
import { SB_KEY, SB_URL } from './config';

/**
 * Whether the person browsing the public website already has a real Document
 * Centre account open in this browser.
 *
 * The shop keeps its Supabase session in localStorage on this same origin, but a
 * visitor who has only been browsing is an *anonymous* Supabase user — so a
 * stored token on its own is not proof of an account. The stored session carries
 * `user.is_anonymous`, and `/auth/v1/user` is used to confirm it.
 */
export type AccountState = 'checking' | 'guest' | 'member';

interface StoredSession {
  access_token?: unknown;
  user?: { is_anonymous?: boolean } | null;
}

function storedSession(): StoredSession | null {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('sb-') || !key.endsWith('-auth-token')) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredSession;
      if (typeof parsed?.access_token === 'string' && parsed.access_token.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Storage blocked or the entry is malformed: treat the visitor as signed out.
  }
  return null;
}

/**
 * Immediate answer from the stored session. A guest session is recognised by its
 * anonymous flag; anything else is treated as a signed-in account and confirmed
 * against the sign-in service afterwards.
 */
export function accountStateFromSession(session: StoredSession | null): AccountState {
  if (!session || typeof session.access_token !== 'string' || session.access_token.length === 0) {
    return 'guest';
  }
  return session.user?.is_anonymous === true ? 'guest' : 'member';
}

/**
 * Confirms the stored session with the sign-in service. Only an explicit
 * anonymous answer downgrades the visitor; an unreachable service leaves the
 * stored answer in place so a real account is never hidden by a network blip.
 */
export async function confirmAccountState(session: StoredSession | null): Promise<AccountState> {
  const stored = accountStateFromSession(session);
  if (stored !== 'member' || typeof session?.access_token !== 'string') return stored;

  try {
    const response = await fetch(`${SB_URL}/auth/v1/user`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${session.access_token}` },
    });
    if (!response.ok) return 'member';
    const user = (await response.json()) as { is_anonymous?: boolean };
    return user?.is_anonymous === true ? 'guest' : 'member';
  } catch {
    return 'member';
  }
}

export function useAccountState(): AccountState {
  const [state, setState] = useState<AccountState>(() => accountStateFromSession(storedSession()));

  useEffect(() => {
    let cancelled = false;

    const refresh = () => {
      const session = storedSession();
      setState(accountStateFromSession(session));
      void confirmAccountState(session).then((next) => {
        if (!cancelled) setState(next);
      });
    };

    refresh();

    // A sign-in or sign-out in another tab of the same browser updates the
    // stored session, so follow it without asking the visitor to reload.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('sb-')) refresh();
    };
    window.addEventListener('storage', onStorage);

    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return state;
}
