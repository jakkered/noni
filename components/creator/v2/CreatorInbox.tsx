import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { useAuth } from '../../../lib/auth';
import { useBlocks } from '../../../lib/moderation';
import { space } from '../../../theme/v2';
import { HomeHeader } from './HomeHeader';
import { companyLogoUrl } from '../../../lib/companies-api';
import { useCompany } from '../../../lib/company-context';
import { loadCreatorInbox, type CreatorInbox as CreatorInboxData } from '../../../lib/creator-inbox-api';
import { getOrCreateDm, sendManagerMessage } from '../../../lib/manager-messages-api';
import { loadNoniInbox, NONI_CHAT, noniChatPhoto, type NoniInboxRow } from '../../../lib/noni-chat-api';
import { NewMessageSheet, type NewMessagePerson } from '../../admin/v2/messages/NewMessageSheet';
import { OfficeHoursSheet, type OfficeHoursManager } from './OfficeHoursSheet';
import { inCreatorFilter } from '../../shared';
import { InboxScreen, type InboxData, type InboxDm } from '../../shared/messages';
import { Screen } from '../../v2';
import { toast } from '../../v2/Toast';
import { LoadError } from './LoadError';

import { channelTitle, tidyName } from '../../../lib/names';
import { TAG_CREATOR, TAG_MANAGER, TAG_NONI } from '../../shared/messages/model';

const POLL_MS = 20_000;
const NONI_PHOTO = noniChatPhoto();

/** Creator inbox: campaign channels with each campaign's main chat first; then the campaign managers (the thread with the team, a private chat with each manager, and Request office hours); then direct messages with other creators on the campaign. */
export function CreatorInbox() {
  const router = useRouter();
  const { profile } = useAuth();
  const { creatorCompanies, creatorFilter, enterCompany } = useCompany();
  const meId = profile?.id ?? null;
  const ids = creatorCompanies.map((c) => c.companyId).join(',');

  const [inbox, setInbox] = useState<{ companyId: string; name: string; logo: string | null; inbox: CreatorInboxData }[] | null>(null);
  const [noni, setNoni] = useState<NoniInboxRow | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const seq = useRef(0);
  const shown = useRef(false);
  const retry = useRef<() => void>(() => undefined);

  /** manual: a pull to refresh or Retry, which says when it fails; polls stay quiet. */
  const load = useCallback(async (manual = false) => {
    if (!meId) return;
    const mine = ++seq.current;
    try {
      const [next, jake] = await Promise.all([
        Promise.all(creatorCompanies.map(async (c) => ({ companyId: c.companyId, name: c.name, logo: companyLogoUrl(c.logoPath), inbox: await loadCreatorInbox(c.companyId, meId) }))),
        loadNoniInbox(meId).catch(() => null),
      ]);
      if (mine === seq.current) {
        setInbox(next);
        if (jake) setNoni(jake);
        setFailed(false);
        shown.current = true;
      }
    } catch {
      if (mine !== seq.current) return;
      if (!shown.current) setFailed(true);
      else if (manual) toast.error('Could not refresh messages', { label: 'Retry', onPress: () => retry.current() });
    } finally {
      setRefreshing(false);
      setRetrying(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, meId]);

  useEffect(() => {
    retry.current = () => void load(true);
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), POLL_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  const blockedUsers = useBlocks((b) => b.users);
  const data = useMemo<InboxData | null>(() => {
    if (!inbox) return null;
    // A blocked person's thread leaves the list (managerId holds the other person's id).
    const open = (d: { managerId: string }) => !blockedUsers.has(d.managerId);
    const shown = inbox.filter((x) => inCreatorFilter(creatorFilter, x.companyId));
    // Ids carry the company so a tap can point the app at it first.
    const dms: InboxDm[] = shown.flatMap(({ companyId, name, logo, inbox: box }) => [
      // The team thread wears the company's logo.
      { id: `team:${companyId}`, kind: 'team' as const, name: `${name} team`, photo: logo, tone: 'blue' as const, online: false, last: box.team.preview, lastAt: box.team.lastMessageAt, unread: box.team.unread },
      ...box.dms.filter(open).map((d): InboxDm => ({ id: `dm:${companyId}:${d.chatId}`, kind: 'team', tag: TAG_MANAGER, name: tidyName(d.name), photo: null, tone: 'pink', online: false, last: d.preview, lastAt: d.lastMessageAt, unread: d.unread })),
      // Other creators on the campaign: the Direct messages section.
      ...box.peers.filter(open).map((d): InboxDm => ({ id: `dm:${companyId}:${d.chatId}`, kind: 'creator', tag: TAG_CREATOR, name: tidyName(d.name), photo: null, tone: 'blue', online: false, last: d.preview, lastAt: d.lastMessageAt, unread: d.unread })),
    ]);
    // The thread with Jake belongs to no campaign: it is always there, under every one and before the first.
    dms.push({ id: 'noni', kind: 'creator', tag: TAG_NONI, pinned: true, name: NONI_CHAT.name, photo: NONI_PHOTO, tone: 'blue', online: false, last: noni?.preview ?? '', lastAt: noni?.lastMessageAt ?? null, unread: noni?.unread ?? 0 });
    return {
      review: null,
      dms: dms.sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '')),
      // A campaign's main chat is the campaign itself: its name and its logo.
      channels: shown.flatMap(({ companyId, name, logo, inbox: box }) =>
        box.channels.map((c) => ({ id: `${companyId}:${c.chatId}`, name: c.isGeneral ? name : c.isAnnouncements ? 'Announcements' : channelTitle(c.name), main: c.isGeneral, announcements: c.isAnnouncements, photo: logo, last: c.preview, lastAt: c.lastMessageAt, unread: c.unread })),
      ),
    };
  }, [inbox, creatorFilter, noni, blockedUsers]);

  // Who a new direct message can go to, and who office hours can be asked of: the campaigns in sight.
  const inSight = useMemo(() => (inbox ?? []).filter((x) => inCreatorFilter(creatorFilter, x.companyId)), [inbox, creatorFilter]);
  const people = useMemo<(NewMessagePerson & { companyId: string })[]>(
    () => inSight.flatMap((x) => x.inbox.creators.map((c) => ({ id: c.id, name: c.name, meta: inSight.length > 1 ? x.name : null, kind: 'creator' as const, photo: null, tone: 'blue' as const, companyId: x.companyId }))),
    [inSight],
  );
  const managers = useMemo<OfficeHoursManager[]>(() => inSight.flatMap((x) => x.inbox.dms.map((d) => ({ id: d.managerId, name: d.name, companyId: x.companyId, chatId: d.chatId }))), [inSight]);

  const openPeer = async (p: NewMessagePerson) => {
    const to = people.find((x) => x.id === p.id);
    if (!to || !meId) return;
    try {
      await enterCompany(to.companyId);
      const chatId = await getOrCreateDm(to.companyId, meId, to.id);
      setNewOpen(false);
      router.push({ pathname: '/(creator)/channel/[chatId]', params: { chatId } });
    } catch {
      toast.error(`Could not open a chat with ${to.name.split(' ')[0]}. Try again.`);
    }
  };

  const requestHours = async (to: OfficeHoursManager, body: string) => {
    if (!meId) return;
    try {
      await enterCompany(to.companyId);
      await sendManagerMessage({ companyId: to.companyId, chatId: to.chatId, authorId: meId, body });
      setHoursOpen(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      toast.success(`Sent to ${to.name.split(' ')[0]}`);
      void load();
    } catch {
      toast.error('Could not send. Try again.');
    }
  };

  if (failed && !inbox) {
    return (
      <Screen tabRoot>
        <View style={{ paddingHorizontal: space.screen }}>
          <HomeHeader />
          <View style={{ height: 12 }} />
          <LoadError
            title="Could not load messages"
            retrying={retrying}
            onRetry={() => {
              setRetrying(true);
              void load(true);
            }}
          />
        </View>
      </Screen>
    );
  }

  return (
    <>
    <InboxScreen
      data={data}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load(true);
      }}
      onOpenDm={async (d) => {
        if (d.id === 'noni') {
          router.push('/(creator)/noni-chat');
          return;
        }
        const [kind, companyId, chatId] = d.id.split(':');
        await enterCompany(companyId);
        if (kind === 'team') router.push('/(creator)/chat');
        else router.push({ pathname: '/(creator)/channel/[chatId]', params: { chatId } });
      }}
      onOpenChannel={async (c) => {
        const [companyId, chatId] = c.id.split(':');
        await enterCompany(companyId);
        router.push({ pathname: '/(creator)/channel/[chatId]', params: { chatId } });
      }}
      untitled
      teamFirst
      teamLabel="Campaign managers"
      creatorLabel="Direct messages"
      teamAction={managers.length ? { label: 'Request office hours', icon: 'calendar_month', onPress: () => setHoursOpen(true) } : undefined}
      creatorAction={people.length ? { label: 'New message', icon: 'edit', onPress: () => setNewOpen(true) } : undefined}
      top={
        <View style={{ paddingBottom: 12 }}>
          <HomeHeader />
        </View>
      }
    />
    <NewMessageSheet open={newOpen} onClose={() => setNewOpen(false)} people={people} onPick={(person) => void openPeer(person)} />
    <OfficeHoursSheet open={hoursOpen} onClose={() => setHoursOpen(false)} managers={managers} onSend={requestHours} />
    </>
  );
}
