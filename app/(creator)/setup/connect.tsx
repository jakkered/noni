// Connect the creator's TikTok and Instagram, and change them until the accounts
// are sent for review (?change=tiktok opens straight on the change). A change
// unlinks the old account first, so the link page can only end on the new one. One card each: a Connect button until linked,
// then the linked profile (photo, name, @name). Linking runs on Upload-Post's
// page; the app watches while it is open and closes it the moment the account
// shows linked, then the card says "TikTok connected!" with a little confetti.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { DoneScreen } from '../../../components/creator/v2/campaign/DoneScreen';
import { AccountPhoto } from '../../../components/creator/v2/setup/AccountPhoto';
import { Button, Icon, Press, Screen, Sheet, Skeleton, tap } from '../../../components/v2';
import { toast } from '../../../components/v2/Toast';
import { disconnectSocialAccounts, getSocialConnectStatus, getSocialConnectUrl, unlinkSocialAccount, type SocialConnectStatus } from '../../../lib/admin-api';
import { useAuth } from '../../../lib/auth';
import { refreshSetupState } from '../../../lib/setup';
import { formatHandle, parseSocialAccount, type SocialAccountInfo } from '../../../lib/social-accounts';
import { briefs, color, radius, shadow, space, text } from '../../../theme/v2';

type Platform = 'tiktok' | 'instagram';

const PLATFORMS: { key: Platform; label: string }[] = [
  { key: 'tiktok', label: 'TikTok' },
  { key: 'instagram', label: 'Instagram' },
];

const RETURN_URL = 'noni://social-connected';
// While Upload-Post's page is open: look every 1.5 s, for up to 5 minutes.
const WATCH_MS = 1500;
const WATCH_MAX = 200;
// After the page closes, Upload-Post can take a beat to report the link.
const AFTER_CLOSE = 5;

const CONFETTI = briefs.confetti.map((c) => (c === '#FFFFFF' ? color.blue : c));

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function accountsOf(status: SocialConnectStatus | null): Record<Platform, SocialAccountInfo> {
  const raw = status?.social_accounts ?? {};
  return { instagram: parseSocialAccount(raw.instagram), tiktok: parseSocialAccount(raw.tiktok) };
}

/** A small burst out of the check, once. */
function Spark({ i }: { i: number }) {
  const t = useSharedValue(0);
  const angle = (i / 10) * Math.PI * 2;
  useEffect(() => {
    t.set(withDelay(60, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) })));
  }, [t]);
  const a = useAnimatedStyle(() => ({
    opacity: t.get() === 0 ? 0 : 1 - t.get(),
    transform: [{ translateX: Math.cos(angle) * 34 * t.get() }, { translateY: Math.sin(angle) * 34 * t.get() }, { rotate: `${i * 40 * t.get()}deg` }],
  }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 14, top: 14, width: i % 2 ? 6 : 8, height: i % 2 ? 6 : 8, borderRadius: i % 3 ? 2 : 999, backgroundColor: CONFETTI[i % 5] }, a]} />;
}

export function PlatformCard({ platform, label, info, loading, busy, cheer, onConnect }: { platform: Platform; label: string; info: SocialAccountInfo; loading: boolean; busy: boolean; cheer: boolean; onConnect: () => void }) {
  const done = info.connected;
  const name = info.displayName ?? info.atName ?? info.handle;
  const sub = cheer ? `${label} connected!` : info.atName && info.atName !== name ? formatHandle(info.atName) : label;
  const body = (
    <>
      <AccountPhoto platform={platform} avatar={info.connected ? (info.avatar ?? null) : null} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 18, lineHeight: 23, fontWeight: '800', letterSpacing: -0.3, color: color.ink }}>
          {done && name ? name : label}
        </Text>
        {done ? (
          <Text numberOfLines={1} style={{ marginTop: 2, fontSize: 15, fontWeight: cheer ? '700' : '500', color: cheer ? color.green : color.grey4 }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {loading ? (
        <Skeleton w={96} h={36} r={18} style={{ marginBottom: 0, backgroundColor: color.grey1, boxShadow: 'none' }} />
      ) : done && !cheer ? (
        // The wrong account is fixed from here, so the card says so.
        <Text style={{ fontSize: 16, fontWeight: '700', color: info.expired ? color.amber : color.blueDeep }}>{busy ? 'Opening' : info.expired ? 'Reconnect' : 'Change'}</Text>
      ) : done ? (
        <View style={{ width: 36, height: 36 }}>
          {cheer ? Array.from({ length: 10 }, (_, i) => <Spark key={i} i={i} />) : null}
          <Animated.View entering={FadeIn.duration(220)} style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: color.green, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={22} weight={700} color={color.white} />
          </Animated.View>
        </View>
      ) : (
        <Button pill label={busy ? 'Connecting' : 'Connect'} onPress={onConnect} />
      )}
    </>
  );
  const card = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, height: 88, paddingHorizontal: 16, marginBottom: space.cardGap, borderRadius: 24, backgroundColor: color.card, ...shadow.card };
  // Linked: the whole card changes the account.
  return done && !loading ? (
    <Press onPress={onConnect} accessibilityRole="button" accessibilityLabel={`${label}, ${name ?? 'connected'}. Change account`} style={card}>
      {body}
    </Press>
  ) : (
    <View style={card}>{body}</View>
  );
}

export default function ConnectAccountsScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { change } = useLocalSearchParams<{ change?: string }>();

  const [status, setStatus] = useState<SocialConnectStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Platform | null>(null);
  const [cheer, setCheer] = useState<Platform | null>(null);
  // An account was linked on this visit: Done ends on the celebration, not straight back.
  const [linkedHere, setLinkedHere] = useState(false);
  const [finale, setFinale] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [changing, setChanging] = useState<Platform | null>(change === 'tiktok' || change === 'instagram' ? change : null);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  const alive = useRef(true);
  // The connect running now; a newer tap or leaving the screen ends the older one.
  const run = useRef(0);
  const approved = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current += 1;
    };
  }, []);

  const load = useCallback(async (): Promise<SocialConnectStatus | null> => {
    const next = await getSocialConnectStatus().catch(() => null);
    if (!alive.current) return next;
    if (next !== null) setStatus(next);
    setLoading(false);
    return next;
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Back in the app from anywhere (the Instagram app, Settings): read again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load();
    });
    return () => sub.remove();
  }, [load]);

  const accounts = accountsOf(status);
  const allConnected = accounts.tiktok.connected && accounts.instagram.connected;

  // Both linked: setup is told. Nobody's accounts are approved here: they go through warm up and review.
  useEffect(() => {
    if (!allConnected || approved.current || profile === null) return;
    approved.current = true;
    const companyId = profile.active_company_id;
    void refreshSetupState(companyId, profile.id).catch(() => undefined);
  }, [allConnected, profile]);

  const celebrate = (platform: Platform) => {
    tap();
    setLinkedHere(true);
    setCheer(platform);
    setTimeout(() => {
      if (alive.current) setCheer((c) => (c === platform ? null : c));
    }, 2400);
  };

  const connect = async (platform: Platform) => {
    const mine = ++run.current;
    const current = () => alive.current && run.current === mine;
    // A page still open from an earlier tap is closed first, so a stuck button always starts over.
    WebBrowser.dismissAuthSession();
    setBusy(platform);
    try {
      // Read again when the screen has not heard yet, so a linked account is never mistaken for an empty one.
      const known = status ?? (await load());
      if (!known) throw new Error('Could not open that. Try again.');
      if (accountsOf(known)[platform].connected) {
        const left = await unlinkSocialAccount(platform);
        approved.current = false;
        if (alive.current) setStatus(left);
        if (profile !== null) void refreshSetupState(profile.active_company_id, profile.id).catch(() => undefined);
        if (!current()) return;
      }
      const url = await getSocialConnectUrl(platform);
      if (!current()) return;
      let closed = false;
      let linked = false;
      // Both open in a clean browser. A TikTok login kept in Safari linked the old account again on every change (Fabri, 2026-12-14); site data left there left Instagram's page blank (Jake, 2026-12-11).
      const session = WebBrowser.openAuthSessionAsync(url, RETURN_URL, { preferEphemeralSession: true }).finally(() => {
        closed = true;
      });
      // While the page is open: the moment the account shows linked, close it for them.
      for (let i = 0; i < WATCH_MAX && !closed && current(); i += 1) {
        await wait(WATCH_MS);
        if (closed || !current()) break;
        const next = await load();
        if (accountsOf(next)[platform].connected) {
          linked = true;
          WebBrowser.dismissAuthSession();
          break;
        }
      }
      const result = await session.catch(() => null);
      for (let i = 0; i < AFTER_CLOSE && !linked && current(); i += 1) {
        const next = await load();
        if (accountsOf(next)[platform].connected) linked = true;
        else await wait(WATCH_MS);
      }
      if (!current()) return;
      if (linked) celebrate(platform);
      // Instagram links only a professional account: say how, once they tried and it did not take.
      else if (platform === 'instagram' && result?.type !== 'cancel') setProOpen(true);
    } catch (e) {
      if (current()) toast.error(e instanceof Error && e.message ? e.message : 'Could not open that. Try again.');
    } finally {
      if (current()) setBusy(null);
    }
  };

  const disconnect = async () => {
    if (unlinking) return;
    setUnlinking(true);
    try {
      await disconnectSocialAccounts();
      if (!alive.current) return;
      setUnlinkOpen(false);
      toast.success('Accounts unlinked');
      approved.current = false;
      setStatus({ profile: null, social_accounts: {} });
      if (profile !== null) void refreshSetupState(profile.active_company_id, profile.id).catch(() => undefined);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Could not unlink. Try again.');
    } finally {
      if (alive.current) setUnlinking(false);
    }
  };

  // Both linked on this visit: leaving (Done or back) plays the celebration first.
  const leave = () => (allConnected && linkedHere ? setFinale(true) : router.back());

  if (finale) {
    return <DoneScreen title="Your accounts are connected!" label="Next" onDone={() => router.back()} />;
  }

  const anyConnected = accounts.tiktok.connected || accounts.instagram.connected;
  const changingLabel = changing === 'tiktok' ? 'TikTok' : 'Instagram';
  const changingInfo = changing ? accounts[changing] : null;
  const changingName = changingInfo?.atName ? formatHandle(changingInfo.atName) : `This ${changingLabel}`;

  return (
    <>
      <Screen back={leave} footer={allConnected ? <Button label="Done" onPress={leave} /> : undefined}>
        <View style={{ flex: 1, paddingHorizontal: space.screen }}>
          <Text style={[text.title, { marginTop: 8, marginBottom: 24 }]}>{allConnected ? 'Your accounts' : 'Connect your accounts'}</Text>
          {PLATFORMS.map((p) => (
            <PlatformCard
              key={p.key}
              platform={p.key}
              label={p.label}
              info={accounts[p.key]}
              loading={loading}
              busy={busy === p.key}
              cheer={cheer === p.key}
              onConnect={() => (accounts[p.key].connected ? setChanging(p.key) : void connect(p.key))}
            />
          ))}
          <View style={{ flex: 1 }} />
          {anyConnected ? (
            <Press accessibilityRole="button" accessibilityLabel="Unlink accounts" onPress={() => setUnlinkOpen(true)} hitSlop={8} style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }}>
              <Text style={[text.meta, { fontSize: 14, fontWeight: '600', color: color.grey4 }]}>Unlink accounts</Text>
            </Press>
          ) : null}
        </View>
      </Screen>

      <Sheet
        open={changing !== null}
        onClose={() => setChanging(null)}
        title={`Change ${changingLabel}`}
        footer={
          <Button
            label={`Change ${changingLabel}`}
            onPress={() => {
              const p = changing;
              setChanging(null);
              if (p) void connect(p);
            }}
          />
        }
      >
        <Text style={[text.body, { color: color.grey4 }]}>{`${changingName} is unlinked, then you log in to the right one.`}</Text>
      </Sheet>

      <Sheet
        open={proOpen}
        onClose={() => setProOpen(false)}
        title="Switch to a professional account"
        footer={
          <Button
            label="Try again"
            onPress={() => {
              setProOpen(false);
              void connect('instagram');
            }}
          />
        }
      >
        <Text style={[text.body, { color: color.grey4 }]}>In Instagram: Settings, Account type and tools, Switch to professional account, Creator.</Text>
      </Sheet>

      <Sheet
        open={unlinkOpen}
        onClose={unlinking ? () => undefined : () => setUnlinkOpen(false)}
        title="Unlink your accounts?"
        footer={
          <>
            <Button variant="quiet" label="Keep linked" disabled={unlinking} onPress={() => setUnlinkOpen(false)} />
            <Button variant="ink" label={unlinking ? 'Unlinking' : 'Unlink'} disabled={unlinking} onPress={() => void disconnect()} />
          </>
        }
      >
        <Text style={[text.body, { color: color.grey4 }]}>Posts stop publishing until you connect again.</Text>
      </Sheet>
    </>
  );
}
