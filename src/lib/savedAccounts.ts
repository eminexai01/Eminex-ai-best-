import type { LanguageCode, PublicUser, SubscriptionTier, UserRole } from '../shared/types.ts';

export const SAVED_ACCOUNTS_KEY = 'eminex_saved_accounts_v1';
const MAX_SAVED_ACCOUNTS = 8;

/**
 * Non-sensitive account metadata stored on this device so users can see
 * their saved accounts, pick an email in one tap, and avoid creating duplicates.
 * Passwords and auth tokens are NEVER stored here — browser/OS password managers
 * handle credential storage securely via the Credential Management API.
 */
export interface SavedDeviceAccount {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  subscriptionTier: SubscriptionTier;
  avatarUrl?: string;
  country?: string;
  language?: LanguageCode;
  verifiedPhone?: string;
  lastUsedAt: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function loadSavedAccounts(): SavedDeviceAccount[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedDeviceAccount =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.email === 'string' &&
          typeof item.name === 'string' &&
          typeof item.lastUsedAt === 'string'
      )
      .sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt))
      .slice(0, MAX_SAVED_ACCOUNTS);
  } catch {
    return [];
  }
}

function persistSavedAccounts(accounts: SavedDeviceAccount[]): SavedDeviceAccount[] {
  const cleaned = accounts.slice(0, MAX_SAVED_ACCOUNTS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(cleaned));
    } catch {
      // Ignore storage quota or private-browsing failures
    }
  }
  return cleaned;
}

export function upsertSavedAccount(user: PublicUser): SavedDeviceAccount[] {
  const email = normalizeEmail(user.email);
  const existing = loadSavedAccounts();
  const entry: SavedDeviceAccount = {
    id: user.id,
    email,
    name: user.name.trim() || email,
    role: user.role,
    subscriptionTier: user.subscriptionTier,
    avatarUrl: user.avatarUrl || undefined,
    country: user.preferences?.country || undefined,
    language: user.preferences?.language || undefined,
    verifiedPhone: user.verifiedPhone || undefined,
    lastUsedAt: new Date().toISOString(),
  };
  const filtered = existing.filter(
    (item) => item.id !== entry.id && normalizeEmail(item.email) !== email
  );
  return persistSavedAccounts([entry, ...filtered]);
}

export function removeSavedAccount(idOrEmail: string): SavedDeviceAccount[] {
  const target = idOrEmail.trim().toLowerCase();
  const next = loadSavedAccounts().filter(
    (item) => item.id.toLowerCase() !== target && normalizeEmail(item.email) !== target
  );
  return persistSavedAccounts(next);
}

export function clearSavedAccounts(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SAVED_ACCOUNTS_KEY);
  } catch {
    // ignore
  }
}

/**
 * Ask the browser/OS password manager to save or update the user's credential.
 * Uses the standard Credential Management API; silently no-ops if unsupported.
 */
export async function saveCredentialsToBrowser(
  email: string,
  password: string,
  displayName?: string
): Promise<boolean> {
  try {
    const win = window as unknown as {
      PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential;
    };
    if (
      typeof navigator !== 'undefined' &&
      navigator.credentials?.store &&
      typeof win.PasswordCredential === 'function'
    ) {
      const credential = new win.PasswordCredential({
        id: normalizeEmail(email),
        password,
        name: displayName || email,
      });
      await navigator.credentials.store(credential);
      return true;
    }
  } catch {
    // Browser declined or iframe restricted Credential Management API
  }
  return false;
}

/**
 * Attempt to retrieve a saved password credential from the browser/OS password manager.
 */
export async function requestSavedBrowserCredential(): Promise<{
  email: string;
  password: string;
} | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.credentials?.get) return null;
    const cred = (await navigator.credentials.get({
      password: true,
      mediation: 'optional',
    } as CredentialRequestOptions)) as { id?: string; password?: string } | null;
    if (cred?.id && cred?.password) {
      return { email: normalizeEmail(cred.id), password: cred.password };
    }
  } catch {
    // Unsupported or declined
  }
  return null;
}

export function formatSavedAccountDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Recently';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return 'Recently';
  }
}
