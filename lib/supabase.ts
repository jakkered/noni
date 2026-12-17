import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { fetch as expoFetch } from 'expo/fetch';
import { AppState, Platform } from 'react-native';

import { withTimeout } from './fetch-timeout';
import { withSession, type Recovered } from './session-fetch';
import type { Database } from './types';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// EXPO_PUBLIC_ values are inlined at bundle time, so a release build made
// without them cannot recover at runtime. Throwing here would run before the
// first frame and kill the app with no message, so the missing names are
// reported instead and the root layout renders them.
export const missingSupabaseEnv = [
  supabaseUrl ? null : 'EXPO_PUBLIC_SUPABASE_URL',
  supabaseAnonKey ? null : 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
].filter((name): name is string => name !== null);

/** What auth-js keeps to itself: where the session is stored, and the failed refresh it holds on to for a minute. */
type AuthInside = { storageKey: string; lastRefreshFailure: unknown };

/** The session back after a refresh that failed: the held failure is dropped and the refresh really tried again. */
async function recoverSession(): Promise<Recovered> {
  const inside = supabase.auth as unknown as AuthInside;
  if (!(await AsyncStorage.getItem(inside.storageKey))) return 'out';
  inside.lastRefreshFailure = null;
  const { data } = await supabase.auth.getSession();
  if (data.session) return { token: data.session.access_token };
  // A refresh the server turned down for good signs the person out.
  return (await AsyncStorage.getItem(inside.storageKey)) ? 'failed' : 'out';
}

export const supabase = createClient<Database>(
  supabaseUrl ?? 'https://unconfigured.supabase.co',
  supabaseAnonKey ?? 'unconfigured',
  {
    global: {
      // Expo Go / RN fetch can reject HTTPS with "Network request failed";
      // expo/fetch uses a WinterCG-compliant stack that works on device.
      // On web (verification builds only) expo/fetch is unavailable — use the browser's.
      // A request that never answers fails after a time limit, so no screen
      // is left loading forever.
      fetch: withSession(
        withTimeout((Platform.OS === 'web' ? fetch.bind(globalThis) : expoFetch) as typeof fetch),
        supabaseAnonKey ?? 'unconfigured',
        recoverSession,
      ),
    },
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      // signInWithGoogle exchanges a PKCE code via exchangeCodeForSession.
      // Without this, supabase-js defaults to the implicit flow and GoTrue
      // returns tokens in the URL fragment, so the web callback page never
      // sees a ?code param and fails with "Missing auth code."
      flowType: 'pkce',
    },
  },
);

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void supabase.auth.startAutoRefresh();
    } else {
      void supabase.auth.stopAutoRefresh();
    }
  });
}

/**
 * A live channel under a name of its own. Two of one name are one channel to
 * supabase-js, and leaving takes a moment: a screen that closed and opened
 * again in that moment got the old one back, already joined, and threw
 * "cannot add postgres_changes callbacks after subscribe()". Not for presence
 * or broadcast, where the shared name is the point.
 */
export function ownChannel(name: string) {
  return supabase.channel(`${name}-${Math.random().toString(36).slice(2)}`);
}
