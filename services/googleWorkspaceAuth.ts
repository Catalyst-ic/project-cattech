/// <reference types="vite/client" />
import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import { WORKSPACE_SCOPES } from '../utils/workspaceUtils';

// Load firebase-applet-config.json dynamically without breaking builds before OAuth provisioning finishes.
const configModules = import.meta.glob('/firebase-applet-config.json', { eager: true }) as Record<
  string,
  { default?: FirebaseOptions } & FirebaseOptions
>;

function resolveFirebaseConfig(): FirebaseOptions | null {
  const mod = configModules['/firebase-applet-config.json'];
  if (!mod) return null;
  const candidate = (mod.default ?? mod) as Partial<FirebaseOptions>;
  if (!candidate || typeof candidate.apiKey !== 'string' || !candidate.apiKey.trim()) {
    return null;
  }
  if (typeof candidate.authDomain !== 'string' || !candidate.authDomain.trim()) {
    return null;
  }
  if (typeof candidate.projectId !== 'string' || !candidate.projectId.trim()) {
    return null;
  }
  return candidate as FirebaseOptions;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedProvider: GoogleAuthProvider | null = null;
// Access tokens stay strictly in memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;
let isSigningIn = false;

function getFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const config = resolveFirebaseConfig();
  if (!config) return null;
  cachedApp = getApps().length > 0 ? getApp() : initializeApp(config);
  cachedAuth = getAuth(cachedApp);
  return cachedAuth;
}

function getGoogleProvider(options?: {
  forceConsent?: boolean;
  selectAccount?: boolean;
}): GoogleAuthProvider {
  const forceConsent = Boolean(options?.forceConsent);
  const selectAccount = options?.selectAccount ?? true;
  if (!forceConsent && selectAccount && cachedProvider) return cachedProvider;
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  if (forceConsent) {
    provider.setCustomParameters({ prompt: 'select_account consent' });
    return provider;
  }
  if (selectAccount) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  cachedProvider = provider;
  return cachedProvider;
}

export function isWorkspaceAuthConfigured(): boolean {
  return resolveFirebaseConfig() !== null;
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  const auth = getFirebaseAuth();
  if (!auth) {
    cachedAccessToken = null;
    onAuthFailure?.();
    return () => {};
  }
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        // Firebase persists session identity, not the OAuth access token.
        // Require explicit reconnect in Settings when no in-memory token is present.
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function connectWorkspace(options?: {
  forceConsent?: boolean;
  selectAccount?: boolean;
}): Promise<{ user: User; accessToken: string }> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Google Workspace sign-in is not configured yet for this app.');
  }
  isSigningIn = true;
  // Clear any stale in-memory token synchronously before opening the OAuth popup.
  cachedAccessToken = null;
  try {
    const provider = getGoogleProvider({
      forceConsent: options?.forceConsent,
      selectAccount: options?.selectAccount ?? true,
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No Google access token was returned. Please try signing in again.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function switchWorkspaceAccount(): Promise<{ user: User; accessToken: string }> {
  try {
    return await connectWorkspace({ forceConsent: true, selectAccount: true });
  } catch (err) {
    // If switching failed (e.g. blocked test user or cancelled), ensure prior session is cleared cleanly.
    await disconnectWorkspace();
    throw err;
  }
}

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedAccessToken = null;
}

export async function disconnectWorkspace(): Promise<void> {
  cachedAccessToken = null;
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await auth.signOut();
  } catch (err) {
    console.warn('[WorkspaceAuth] signOut warning:', err);
  }
}
