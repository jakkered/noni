/**
 * Errors the app hits on a phone are filed in client_errors (migration 278),
 * so a crash can be read without a crash log from the phone. A release build
 * closes the app on an uncaught error: the row is sent first, then the app is
 * left to close as it would have.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

import { supabase } from './supabase';

/** How long a closing app waits for its error row to be sent. */
const SEND_WAIT_MS = 2000;

export async function logClientError(error: unknown, opts: { fatal?: boolean; route?: string | null } = {}): Promise<void> {
  if (__DEV__) return;
  try {
    const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error));
    await supabase.from('client_errors').insert({
      fatal: !!opts.fatal,
      message: (e.message || e.name || 'Unknown error').slice(0, 2000),
      stack: e.stack ? e.stack.slice(0, 12000) : null,
      route: opts.route ? opts.route.slice(0, 300) : null,
      platform: Platform.OS,
      build: Constants.nativeBuildVersion ?? null,
      runtime_version: typeof Updates.runtimeVersion === 'string' ? Updates.runtimeVersion : null,
      update_id: Updates.updateId ?? null,
    });
  } catch {
    // An error while filing an error is dropped.
  }
}

let installed = false;

/** Files every uncaught error. Called once, as the app starts. */
export function installErrorLog(): void {
  if (installed || __DEV__) return;
  installed = true;
  const before = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (!isFatal) {
      void logClientError(error);
      before(error, isFatal);
      return;
    }
    let passed = false;
    const pass = () => {
      if (passed) return;
      passed = true;
      before(error, isFatal);
    };
    setTimeout(pass, SEND_WAIT_MS);
    void logClientError(error, { fatal: true }).then(pass);
  });
}
