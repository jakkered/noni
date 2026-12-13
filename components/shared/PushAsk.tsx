// Home asks for push notifications once the account is finished. Noni's own sheet comes first: the phone's
// prompt can be shown only once, so it is spent on a yes. Someone who said no to the phone before is sent
// to its Settings. "Not now" is asked again after a week.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { useFocusEffect } from 'expo-router';

import { registerPushToken } from '../../lib/notifications';
import { useTour } from '../../lib/tour';
import { color, radius } from '../../theme/v2';
import { Button, Icon, Sheet } from '../v2';
import { toast } from '../v2/Toast';

/** How long "Not now" holds before Home asks again. */
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
/** A beat for Home's own frames to land before the sheet rises. */
const SETTLE_MS = 500;

const key = (userId: string) => `push-ask:${userId}`;

async function snoozed(userId: string): Promise<boolean> {
  try {
    const at = Number(await AsyncStorage.getItem(key(userId)));
    return Number.isFinite(at) && at > 0 && Date.now() - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

export interface PushAskProps {
  userId: string;
  /** Something else covers Home (welcome pages, a celebration): wait for it. */
  hold?: boolean;
  /** False once it is known the sheet is not coming, or it has closed: what waits behind it can start. */
  onBusy?: (busy: boolean) => void;
}

export function PushAsk({ userId, hold = false, onBusy }: PushAskProps) {
  const [open, setOpen] = useState(false);
  // The phone will not show its prompt again: the button opens Settings.
  const [viaSettings, setViaSettings] = useState(false);
  const busy = useRef(onBusy);
  useEffect(() => {
    busy.current = onBusy;
  }, [onBusy]);

  useFocusEffect(
    useCallback(() => {
      if (hold) return;
      if (Platform.OS === 'web') {
        busy.current?.(false);
        return;
      }
      let live = true;
      const timer = setTimeout(() => {
        void (async () => {
          try {
            const perm = await Notifications.getPermissionsAsync();
            if (perm.granted || (await snoozed(userId)) || useTour.getState().tour !== null) {
              if (live) busy.current?.(false);
              return;
            }
            if (!live) return;
            setViaSettings(!perm.canAskAgain);
            setOpen(true);
            busy.current?.(true);
          } catch {
            if (live) busy.current?.(false);
          }
        })();
      }, SETTLE_MS);
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }, [hold, userId]),
  );

  // Back from the phone's Settings with notifications on: the token is saved.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void registerPushToken(userId, { ask: false });
    });
    return () => sub.remove();
  }, [userId]);

  const close = (remember: boolean) => {
    setOpen(false);
    busy.current?.(false);
    if (remember) void AsyncStorage.setItem(key(userId), String(Date.now())).catch(() => undefined);
  };

  const turnOn = async () => {
    if (viaSettings) {
      close(true);
      void Linking.openSettings().catch(() => undefined);
      return;
    }
    setOpen(false);
    try {
      const { granted } = await Notifications.requestPermissionsAsync();
      if (granted) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        toast.success('Notifications on');
        await registerPushToken(userId, { ask: false });
      } else {
        await AsyncStorage.setItem(key(userId), String(Date.now())).catch(() => undefined);
      }
    } catch {
      toast.error('Could not turn on notifications. Try again.');
    } finally {
      busy.current?.(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => close(true)}
      fixed
      footer={
        <>
          <Button label="Not now" variant="quiet" onPress={() => close(true)} />
          <Button label={viaSettings ? 'Open Settings' : 'Turn on'} onPress={() => void turnOn()} />
        </>
      }
    >
      <View style={{ alignItems: 'center', paddingTop: 4 }}>
        <View style={{ width: 72, height: 72, borderRadius: radius.pill, backgroundColor: color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="notifications" size={36} weight={700} color={color.blue} />
        </View>
        <Text style={{ marginTop: 16, textAlign: 'center', fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.5, color: color.ink }}>Turn on notifications</Text>
        {/* Owner's line (2026-12-13): the one screen allowed a reason line under its title. */}
        <Text style={{ marginTop: 8, textAlign: 'center', fontSize: 16, lineHeight: 22, color: color.grey4 }}>Get notified when posts are approved, go live, and earn.</Text>
      </View>
    </Sheet>
  );
}
