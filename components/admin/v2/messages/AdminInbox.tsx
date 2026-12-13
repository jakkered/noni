import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Animated, { FadeIn } from 'react-native-reanimated';

import { profileIsPlatformAdmin } from '../../../../lib/active-mode';
import { useAuth } from '../../../../lib/auth';
import { useBlocks } from '../../../../lib/moderation';
import { companyLogoUrl } from '../../../../lib/companies-api';
import { loadInbox, type Inbox } from '../../../../lib/inbox-api';
import { getOrCreateDm } from '../../../../lib/manager-messages-api';
import { channelTitle, tidyName } from '../../../../lib/names';
import { ensureNoniWelcome, loadNoniInbox, NONI_CHAT, noniChatPhoto, type NoniInboxRow } from '../../../../lib/noni-chat-api';
import { subscribePresence } from '../../../../lib/presence';
import { creatorById, useV2Data } from '../../../../lib/v2-posts';
import { motion, text } from '../../../../theme/v2';
import { InboxScreen, type InboxData } from '../../../shared/messages';
import { TAG_ADMIN, TAG_CREATOR, TAG_MANAGER, TAG_NONI, type InboxDm } from '../../../shared/messages/model';
import { Button } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { InviteCreatorsSheet } from '../review/InviteCreatorsSheet';
import { NewChannelSheet } from './ChannelSheets';
import { NewMessageSheet, type NewMessagePerson } from './NewMessageSheet';

const POLL_MS = 20_000;
const NONI_PHOTO = noniChatPhoto();
const NONI_ROW = 'noni';

/** Campaign manager inbox: review card, channels with the main campaign chat first, then every creator's private chat and team DMs. */
export function AdminInbox() {
  const router = useRouter();
  const { profile, activeCompany } = useAuth();
  const companyId = profile?.active_company_id ?? null;
  const campaign = activeCompany?.name ?? 'Campaign';
  const logo = companyLogoUrl(activeCompany?.logoPath);
  const meId = profile?.id ?? null;
  const creators = useV2Data((s) => s.creators);
  const loadData = useV2Data((s) => s.load);

  // Keyed by company so a switch starts from skeletons, never the last company's threads.
  const [loaded, setLoaded] = useState<{ companyId: string; inbox: Inbox | null; failed: boolean } | null>(null);
  const inbox = loaded && loaded.companyId === companyId ? loaded.inbox : null;
  const failed = loaded !== null && loaded.companyId === companyId && loaded.failed;
  const [online, setOnline] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [channelOpen, setChannelOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const seq = useRef(0);
  // The thread with Jake belongs to the person, not the company. Noni's own accounts have none (they answer it).
  const showNoni = !!profile && (__DEV__ || !profileIsPlatformAdmin(profile));
  const [noni, setNoni] = useState<NoniInboxRow | null>(null);
  // Jake's hello is written the first time, once.
  const welcomed = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (showNoni) welcomed.current = ensureNoniWelcome().catch(() => undefined);
  }, [showNoni, meId]);

  const load = useCallback(async (manual = false) => {
    if (!companyId || !meId) return;
    const mine = ++seq.current;
    try {
      const [next, jake] = await Promise.all([loadInbox(companyId, meId), showNoni ? welcomed.current.then(() => loadNoniInbox(meId)).catch(() => null) : null]);
      if (mine !== seq.current) return;
      if (jake) setNoni(jake);
      setLoaded({ companyId, inbox: next, failed: false });
    } catch {
      if (mine !== seq.current) return;
      // With an inbox on screen the poll retries quietly; with none, show Retry.
      setLoaded((prev) => ({ companyId, inbox: prev && prev.companyId === companyId ? prev.inbox : null, failed: true }));
      if (manual) toast.error('Could not refresh messages. Check your connection.');
    } finally {
      if (mine === seq.current) setRefreshing(false);
    }
  }, [companyId, meId, showNoni]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), POLL_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  useEffect(() => {
    if (!companyId) return;
    void loadData(companyId);
    return subscribePresence(companyId, setOnline);
  }, [companyId, loadData]);

  // One row a creator. A creator has two threads with the team (the one every manager shares and a private one
  // with me): the row is whichever was written in last, and carries what is unread in both.
  const blockedUsers = useBlocks((b) => b.users);
  const rows = useMemo(() => {
    if (!inbox) return [];
    const out: Inbox['dms'] = [];
    const at = new Map<string, number>();
    for (const d of inbox.dms) {
      // A blocked person's thread leaves the list.
      if (blockedUsers.has(d.personId)) continue;
      if (d.kind === 'member') {
        out.push(d);
        continue;
      }
      const i = at.get(d.personId);
      if (i === undefined) {
        at.set(d.personId, out.length);
        out.push(d);
        continue;
      }
      const a = out[i];
      // The one with something unread opens; with neither or both, the one written in last, then the shared thread.
      const pick = (x: typeof d) => [Number(x.unread > 0), x.lastMessageAt ?? '', Number(x.kind === 'creator')] as const;
      const [pa, pd] = [pick(a), pick(d)];
      const keepD = pd[0] !== pa[0] ? pd[0] > pa[0] : pd[1] !== pa[1] ? pd[1] > pa[1] : pd[2] > pa[2];
      const top = keepD ? d : a;
      out[i] = { ...top, unread: a.unread + d.unread };
    }
    return out;
  }, [inbox, blockedUsers]);

  const data = useMemo<InboxData | null>(() => {
    if (!inbox) return null;
    return {
      review: inbox.queue.length ? { count: inbox.queue.length, names: [...new Set(inbox.queue.map((q) => q.creatorShort))] } : null,
      dms: [
        ...rows.map((d): InboxDm => {
          const c = d.kind === 'member' ? undefined : creatorById(creators, d.personId);
          return {
            id: d.id,
            name: tidyName(d.name),
            photo: c?.photo ?? null,
            tone: c?.tone ?? (d.kind === 'member' ? 'pink' : 'blue'),
            online: d.kind !== 'member' && online.has(d.personId),
            last: d.preview,
            lastAt: d.lastMessageAt,
            unread: d.unread,
            kind: d.kind === 'member' ? 'team' : 'creator',
            tag: d.kind !== 'member' ? TAG_CREATOR : d.role === 'Admin' ? TAG_ADMIN : TAG_MANAGER,
          };
        }),
        // Jake's chat is always there, whether or not anything has been said in it.
        ...(showNoni ? [{ id: NONI_ROW, name: NONI_CHAT.name, photo: NONI_PHOTO, tone: 'blue' as const, online: false, last: noni?.preview ?? '', lastAt: noni?.lastMessageAt ?? null, unread: noni?.unread ?? 0, kind: 'team' as const, tag: TAG_NONI, pinned: true }] : []),
      ],
      // Every channel wears the campaign's logo, no "#": the main chat under the campaign's name, then Announcements, then any the team added.
      channels: inbox.channels.map((c) => ({ id: c.chatId, name: c.isGeneral ? campaign : c.isAnnouncements ? 'Announcements' : channelTitle(c.name), main: !!c.isGeneral, announcements: !!c.isAnnouncements, photo: logo, last: c.preview, lastAt: c.lastMessageAt, unread: c.unread })),
    };
  }, [inbox, rows, creators, online, campaign, logo, noni, showNoni]);

  const people = useMemo<NewMessagePerson[]>(() => {
    if (!inbox) return [];
    const creatorRows = rows
      .filter((d) => d.kind !== 'member')
      .map((d) => ({ id: d.personId, name: tidyName(d.name), meta: null, kind: 'creator' as const, photo: creatorById(creators, d.personId)?.photo ?? null, tone: creatorById(creators, d.personId)?.tone ?? ('blue' as const) }));
    const team = inbox.team.filter((t) => t.id !== meId).map((t) => ({ id: t.id, name: tidyName(t.name), meta: t.roleLabel, kind: 'team' as const, photo: null, tone: 'pink' as const }));
    return [...creatorRows, ...team];
  }, [inbox, rows, creators, meId]);

  const openDm = (id: string) => {
    if (id === NONI_ROW) {
      router.push('/(admin)/noni-chat');
      return;
    }
    const row = rows.find((d) => d.id === id);
    if (!row) return;
    if (row.kind === 'creator') router.push({ pathname: '/(admin)/chat/[creatorId]', params: { creatorId: row.targetId } });
    else router.push({ pathname: '/(admin)/messages/[chatId]', params: { chatId: row.targetId } });
  };

  const pickPerson = async (p: NewMessagePerson) => {
    if (p.kind === 'creator') {
      setNewOpen(false);
      router.push({ pathname: '/(admin)/chat/[creatorId]', params: { creatorId: p.id } });
      return;
    }
    if (!companyId || !meId || opening) return;
    setOpening(true);
    try {
      const chatId = await getOrCreateDm(companyId, meId, p.id);
      setNewOpen(false);
      router.push({ pathname: '/(admin)/messages/[chatId]', params: { chatId } });
    } catch {
      toast.error(`Could not open a chat with ${p.name.split(' ')[0]}. Try again.`, { label: 'Retry', onPress: () => void pickPerson(p) });
    } finally {
      setOpening(false);
    }
  };

  // iOS shows one modal at a time: the next sheet opens once this one has finished closing.
  const after = (open: () => void) => {
    setNewOpen(false);
    setTimeout(open, motion.sheet + 80);
  };

  const noCreators = inbox !== null && inbox.approvedCreatorCount === 0 && inbox.dms.every((d) => d.kind === 'member');

  const firstRun = (
    <Animated.View entering={FadeIn.duration(260)} style={{ alignItems: 'center', gap: 14, paddingTop: 8, paddingBottom: 20 }}>
      <Text style={text.card}>{noCreators ? 'No creators yet' : 'No messages yet'}</Text>
      {noCreators ? <Button pill icon="add" label="Invite creators" onPress={() => setInviteOpen(true)} /> : <Button pill icon="edit" label="New message" onPress={() => setNewOpen(true)} />}
    </Animated.View>
  );

  return (
    <>
      <InboxScreen
        data={failed && !inbox ? null : data}
        error={failed && !inbox}
        onRetry={() => {
          setLoaded(null);
          void load(true);
        }}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void load(true);
        }}
        onOpenReview={() => router.navigate('/(admin)/(tabs)')}
        onOpenDm={(d) => openDm(d.id)}
        onOpenChannel={(c) => router.push({ pathname: '/(admin)/messages/[chatId]', params: { chatId: c.id } })}
        onNew={() => setNewOpen(true)}
        onNewChannel={() => setChannelOpen(true)}
        firstRun={firstRun}
      />
      <NewMessageSheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        people={people}
        onPick={(p) => void pickPerson(p)}
        onInvite={() => after(() => setInviteOpen(true))}
        onNewChannel={() => after(() => setChannelOpen(true))}
      />
      {companyId && meId ? (
        <NewChannelSheet
          open={channelOpen}
          onClose={() => setChannelOpen(false)}
          companyId={companyId}
          meId={meId}
          team={inbox?.team ?? []}
          approvedCreatorCount={inbox?.approvedCreatorCount ?? 0}
          onCreated={(chatId, slug) => {
            setChannelOpen(false);
            toast.success(`${channelTitle(slug)} is ready`);
            void load();
            router.push({ pathname: '/(admin)/messages/[chatId]', params: { chatId } });
          }}
        />
      ) : null}
      <InviteCreatorsSheet open={inviteOpen} companyId={companyId ?? undefined} onClose={() => setInviteOpen(false)} onSent={() => void load()} />
    </>
  );
}
