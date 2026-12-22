// The last step of a campaign's setup: the connected accounts with a screen
// recording of each feed, sent to the campaign manager. The account names come
// from the connection (Upload-Post), so the creator types nothing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';

import { SubmitView, type FollowCheck, type SubmitAccount } from '../../../components/creator/v2/campaign/SubmitView';
import { toast } from '../../../components/v2/Toast';
import { clearAccountSubmission, startAccountSubmission } from '../../../lib/account-submission';
import { getSocialConnectStatus, type SocialConnectStatus } from '../../../lib/admin-api';
import { useAuth } from '../../../lib/auth';
import { getCreatorAccount, uploadVerificationAsset, type CreatorAccount } from '../../../lib/creator-accounts-api';
import { loadFollowing } from '../../../lib/follow-count';
import { fileSize } from '../../../lib/storage-upload';
import { lastSubmitData } from '../../../lib/setup';
import { formatHandle, parseSocialAccount } from '../../../lib/social-accounts';

type Key = SubmitAccount['key'];

const ASK: Record<Key, { name: string; ask: string; minSeconds: number }> = {
  tiktok: { name: 'TikTok', ask: '30 to 60 seconds scrolling your For You page', minSeconds: 30 },
  instagram: { name: 'Instagram', ask: '30 to 60 seconds scrolling your Explore tab', minSeconds: 30 },
};
const KEYS: Key[] = ['tiktok', 'instagram'];
/** Storage takes 50 MB a file; the small copy reaches this at about three minutes. */
const MAX_RECORDING_BYTES = 49 * 1024 * 1024;

export default function SubmitScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  // What the path just read for this campaign: the page opens drawn, then reads again behind it.
  const [known] = useState(() => (profile ? lastSubmitData(profile.active_company_id, profile.id) : null));
  const [account, setAccount] = useState<CreatorAccount | null>(known?.account ?? null);
  const [social, setSocial] = useState<SocialConnectStatus | null>(known?.social ?? null);
  const [loading, setLoading] = useState(known === null);
  const [sent, setSent] = useState(false);
  // Sent is only ever shown once the recordings and the request have reached the server.
  const [sending, setSending] = useState(false);
  // A recording goes up the moment it is picked, each on its own, so Send has nothing left to wait for.
  // `picked` holds where each landed; `working` the ones still on their way.
  const [picked, setPicked] = useState<Partial<Record<Key, { path: string }>>>({});
  const [working, setWorking] = useState<Partial<Record<Key, number>>>({});
  const turn = useRef<Record<Key, number>>({ tiktok: 0, instagram: 0 });

  const load = useCallback(async () => {
    if (!profile) return;
    // A failed read keeps what is already on screen.
    const [row, status] = await Promise.all([getCreatorAccount(profile.active_company_id, profile.id).catch(() => undefined), getSocialConnectStatus().catch(() => null)]);
    if (row !== undefined) setAccount(row);
    if (status) setSocial(status);
    setLoading(false);
  }, [profile]);

  // Back from connecting: the accounts are read again.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // How many accounts each new account follows, read off its public profile: when the handle is known, each time
  // the app comes back to the front (they were just in TikTok following people), and when the line is tapped.
  const [follows, setFollows] = useState<Partial<Record<Key, FollowCheck>>>({});
  const handles = useRef<Partial<Record<Key, string>>>({});
  const checkFollows = useCallback(async (key: Key) => {
    const handle = handles.current[key];
    if (!handle) return;
    setFollows((f) => ({ ...f, [key]: { state: 'checking' } }));
    const count = await loadFollowing(key, handle);
    // The handle changed while this was out: its answer is for another account.
    if (handles.current[key] !== handle) return;
    setFollows((f) => ({ ...f, [key]: count === null ? { state: 'unread' } : { state: 'read', count } }));
  }, []);
  const tiktokHandle = parseSocialAccount(social?.social_accounts?.tiktok);
  const instagramHandle = parseSocialAccount(social?.social_accounts?.instagram);
  const ttName = tiktokHandle.connected ? ((tiktokHandle.atName ?? tiktokHandle.handle)?.replace(/^@/, '') ?? '') : '';
  const igName = instagramHandle.connected ? ((instagramHandle.atName ?? instagramHandle.handle)?.replace(/^@/, '') ?? '') : '';
  // Another account was linked: a recording picked for the old one shows the wrong feed.
  const lastNames = useRef<Partial<Record<Key, string>>>({});
  useEffect(() => {
    for (const [key, name] of [['tiktok', ttName], ['instagram', igName]] as const) {
      if (!name) continue;
      const before = lastNames.current[key];
      lastNames.current[key] = name;
      if (before && before !== name) setPicked((p) => ({ ...p, [key]: undefined }));
    }
  }, [ttName, igName]);
  useEffect(() => {
    handles.current = { tiktok: ttName || undefined, instagram: igName || undefined };
    if (ttName) void checkFollows('tiktok');
    if (igName) void checkFollows('instagram');
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (ttName) void checkFollows('tiktok');
      if (igName) void checkFollows('instagram');
    });
    return () => sub.remove();
  }, [ttName, igName, checkFollows]);

  const stored = (key: Key) => (key === 'tiktok' ? account?.tiktok_recording_path : account?.instagram_recording_path) ?? null;
  const info = (key: Key) => parseSocialAccount(social?.social_accounts?.[key]);
  const accounts: SubmitAccount[] = KEYS.map((key) => {
    const i = info(key);
    // The same name and @name the connect screen shows.
    const title = i.displayName ?? i.atName ?? i.handle;
    return { key, name: ASK[key].name, ask: ASK[key].ask, connected: i.connected, title, atName: i.atName && i.atName !== title ? formatHandle(i.atName) : null, avatar: i.avatar ?? null, recording: picked[key] ? 'picked' : stored(key) ? 'uploaded' : 'none', follow: follows[key] ?? null };
  });

  const pick = async (key: Key) => {
    if (!profile) return;
    // The newest pick for an account wins: an older one still on its way is dropped when it lands.
    const mine = (turn.current[key] += 1);
    const current = () => turn.current[key] === mine;
    const stop = () => {
      if (current()) setWorking((w) => ({ ...w, [key]: undefined }));
    };
    setWorking((w) => ({ ...w, [key]: mine }));
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        // A screen recording straight off the phone is far past what storage takes (a 33 second one did not send).
        // The picker hands over a small copy, so nobody trims or shrinks anything. Measured on a real 33 second
        // iPhone screen recording: 63 MB as recorded, 23 MB at 720p, 10 MB at this size (316 by 640, enough to see
        // what is in a feed). Storage's 50 MB is then about three minutes of recording.
        videoExportPreset: ImagePicker.VideoExportPreset.H264_640x480,
      });
    } catch (e) {
      stop();
      toast.error(e instanceof Error && e.message ? `Could not open your videos. ${e.message}` : 'Could not open your videos. Try again.');
      return;
    }
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return stop();
    const seconds = (asset.duration ?? 0) / 1000;
    if (seconds > 0 && seconds < ASK[key].minSeconds - 1) {
      stop();
      toast.error(`That recording is too short. ${ASK[key].name} needs at least ${ASK[key].minSeconds} seconds.`);
      return;
    }
    // The size is read off the file itself when the picker does not give one, so nothing over the limit is ever sent.
    let bytes = asset.fileSize ?? 0;
    if (bytes <= 0) {
      try {
        bytes = fileSize(asset.uri);
      } catch {
        bytes = 0;
      }
    }
    if (bytes > MAX_RECORDING_BYTES) {
      stop();
      toast.error('That recording is over 3 minutes. Pick a shorter one.');
      return;
    }
    try {
      const path = await uploadVerificationAsset({
        companyId: profile.active_company_id,
        creatorId: profile.id,
        kind: `${key}-recording`,
        localUri: asset.uri,
        contentType: asset.mimeType ?? 'video/mp4',
      });
      // A recording is only ever shown as added once it is on the server.
      if (current()) setPicked((prev) => ({ ...prev, [key]: { path } }));
    } catch (e) {
      if (current()) toast.error(e instanceof Error && e.message ? `That did not upload. ${e.message}` : 'That did not upload. Try again.');
    } finally {
      stop();
    }
  };

  const submit = async () => {
    if (!profile || sending) return;
    const source = (key: Key) => picked[key] ?? { path: stored(key) ?? '' };
    setSending(true);
    const error = await startAccountSubmission({
      companyId: profile.active_company_id,
      creatorId: profile.id,
      // A connection that gave no name keeps the one sent before, if any.
      tiktokHandle: (info('tiktok').atName ?? info('tiktok').handle)?.replace(/^@/, '') ?? account?.tiktok_handle ?? '',
      instagramHandle: (info('instagram').atName ?? info('instagram').handle)?.replace(/^@/, '') ?? account?.instagram_handle ?? '',
      instagramScreenshotPath: account?.instagram_screenshot_path ?? null,
      tiktokScreenshotPath: account?.tiktok_screenshot_path ?? null,
      instagramRecording: source('instagram'),
      tiktokRecording: source('tiktok'),
    });
    setSending(false);
    if (error) {
      toast.error(`That did not send. ${error}`);
      // Said here, so Home does not say it again.
      clearAccountSubmission();
      return;
    }
    setPicked({});
    setSent(true);
  };

  const status = account?.status === 'pending' || account?.status === 'approved' ? account.status : account?.reason ? 'needs_changes' : null;

  return (
    <SubmitView
      loading={loading}
      accounts={accounts}
      status={status}
      reason={account?.reason}
      sent={sent}
      sending={sending}
      working={KEYS.filter((k) => working[k] !== undefined)}
      onConnect={() => router.push('/(creator)/setup/connect')}
      onChange={(key) => router.push({ pathname: '/(creator)/setup/connect', params: { change: key } })}
      onPick={(key) => void pick(key)}
      onCheckFollows={(key) => void checkFollows(key)}
      onSubmit={() => void submit()}
      onDone={() => router.back()}
    />
  );
}
