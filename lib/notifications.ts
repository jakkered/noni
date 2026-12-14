import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router, type ImperativeRouter as Router } from 'expo-router';
import { Platform } from 'react-native';

import type { AppMode } from './active-mode';
import { modeForDeepLink, parseDeepLink, routeForDeepLink } from './deep-link';
import { routeNotificationTap } from './notification-routing';
import { supabase } from './supabase';

/**
 * The Add link or Upload brief run the manager is watching on screen right
 * now. Its "ready" push is not shown over the screen already showing it.
 */
let watchedPost: string | null = null;
export function setWatchedPost(id: string | null): void {
  watchedPost = id;
}

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data;
      const about = data?.reference_post_id ?? data?.import_id;
      const quiet = watchedPost !== null && about === watchedPost;
      return {
        shouldShowBanner: !quiet,
        shouldShowList: !quiet,
        shouldPlaySound: !quiet,
        shouldSetBadge: false,
      };
    },
  });
}

function dataFromResponse(
  response: Notifications.NotificationResponse,
): Record<string, unknown> {
  const raw = response.notification.request.content.data;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

let handledColdStart = false;

/**
 * Wire tap-to-open for cold start and foreground taps. Call once profile/mode
 * are known; pass a getter so late taps use the current mode.
 */
export function attachNotificationRouting(
  getMode: () => AppMode,
  prepare?: (data: Record<string, unknown>) => Promise<AppMode | null>,
  setMode?: (mode: AppMode) => Promise<void>,
  nav: Router = router,
): () => void {
  // Push notifications don't exist on web; every Notifications call throws.
  if (Platform.OS === 'web') return () => {};

  const handle = async (response: Notifications.NotificationResponse) => {
    const data = dataFromResponse(response);
    const link = parseDeepLink(data.deep_link);
    let mode: AppMode | null = null;
    if (prepare) {
      try {
        mode = await prepare(data);
      } catch (e) {
        console.error('notification company switch failed', e);
        if (link) return;
      }
    }
    if (link) {
      const wanted = modeForDeepLink(link);
      if (wanted !== (mode ?? getMode()) && setMode) await setMode(wanted);
      // A tab is gone to, never stacked on itself (a second Home over Home drew blank).
      const href = routeForDeepLink(link);
      if (href.includes('/(tabs)')) nav.navigate(href as never);
      else nav.push(href as never);
      return;
    }
    routeNotificationTap(nav, data, mode ?? getMode());
  };

  if (!handledColdStart) {
    handledColdStart = true;
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) void handle(response);
    });
  }

  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    void handle(response);
  });
  return () => sub.remove();
}

/**
 * Foreground push for a company other than the active one: the OS banner
 * already shows; refresh counts so the bell and dot move. Never auto-switch.
 */
export function attachForegroundPushRefresh(
  getActiveCompanyId: () => string | null,
  onOtherCompany: () => void,
): () => void {
  if (Platform.OS === 'web') return () => {};
  const sub = Notifications.addNotificationReceivedListener((notification) => {
    const raw = notification.request.content.data;
    const companyId =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>).company_id
        : undefined;
    if (typeof companyId === 'string' && companyId !== getActiveCompanyId()) {
      onOtherCompany();
    }
  });
  return () => sub.remove();
}

/** Runs `onPush` for every push that lands while the app is open. */
export function attachForegroundPush(onPush: () => void): () => void {
  if (Platform.OS === 'web') return () => {};
  const sub = Notifications.addNotificationReceivedListener(() => onPush());
  return () => sub.remove();
}

function easProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string } }
    | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

let savedZone: string | null = null;

/** Saves the phone's IANA time zone on the profile, once per zone per app run. */
async function saveTimezone(userId: string): Promise<void> {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone || savedZone === `${userId}:${zone}`) return;
    const { error } = await supabase.from('profiles').update({ timezone: zone } as never).eq('id', userId);
    if (!error) savedZone = `${userId}:${zone}`;
  } catch {
    // A phone that cannot name its zone keeps the default.
  }
}

// No-ops on simulators, Android Expo Go (push removed in SDK 53+),
// and until an EAS projectId exists (npx eas init).
export async function registerPushToken(
  userId: string,
  options: { ask?: boolean } = {},
): Promise<void> {
  const ask = options.ask ?? true;
  // The phone's zone rides along, push or no push: reminders and the week's rings run on the person's own day.
  void saveTimezone(userId);
  try {
    if (!Device.isDevice) return;
    if (Platform.OS === 'android' && Constants.appOwnership === 'expo') return;

    const projectId = easProjectId();
    if (!projectId) return;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Default',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (status !== 'granted' && ask) {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return;

    const token = (await Notifications.getExpoPushTokenAsync({ projectId }))
      .data;

    const { error } = await supabase
      .from('profiles')
      .update({ expo_push_token: token })
      .eq('id', userId);
    if (error) throw error;
  } catch (error) {
    console.warn('push registration skipped:', error);
  }
}
