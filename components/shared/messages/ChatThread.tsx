import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';

import {
  QUICK_REACTIONS,
  listAttachablePosts,
  loadMessageExtras,
  reactToMessage,
  sendReply,
  supportsReplies,
  type AttachablePosts,
  type MessageExtras,
  type PostState,
} from '../../../lib/admin-messages-extras';
import {
  loadChatThread,
  markChatThreadRead,
  sendChatMedia,
  sendChatMessage,
  subscribeChatThread,
  toChatPost,
  type ChatMessage,
  type ChatPost,
  type ChatTarget,
} from '../../../lib/chat-thread';
import { creatorAvatars } from '../../../lib/admin-review-queue';
import { confirmDeleteMessage, openReport, useBlocks } from '../../../lib/moderation';
import { useAuth } from '../../../lib/auth';
import type { PostSummary } from '../../../lib/post-event-labels';
import { usePostFrame } from '../../../lib/v2-media';
import { color, radius, text } from '../../../theme/v2';
import { Chip, Icon, Press, Seg, Sheet, Skeleton, Thumb, type IconName } from '../../v2';
import { toast } from '../../v2/Toast';
import { ChatScreen, type ChatHeader, type ChatRow } from './ChatScreen';

/** Behind Realtime: a slow poll so a missed event never strands the thread. */
const POLL_MS = 15_000;

let localSeq = 0;
/** Id for an optimistic row. */
function localId(): string {
  localSeq += 1;
  return `local:${Date.now()}:${localSeq}`;
}

export interface ChatThreadProps {
  companyId: string;
  meId: string;
  target: ChatTarget;
  header: ChatHeader;
  onBack: () => void;
  onHeaderPress?: () => void;
  onOpenPost?: (post: ChatPost) => void;
  /** Real state pill for post cards (campaign manager side). */
  describePost?: (post: ChatPost) => PostState;
  /** Attach this post to the first message sent (opened from a post). */
  initialPost?: { assignmentId: string; title: string } | null;
  placeholder?: string;
  showAuthors?: boolean;
  /** The thread is only read: no composer. */
  readOnly?: boolean;
  /** Creator threads on the manager side: the "A post" attach option. */
  allowPostAttach?: boolean;
  /** Manager chats: long press offers reply and reactions (copy is always there). */
  allowReactions?: boolean;
  emptyText?: string;
  /** A message of mine reached the server. */
  onSent?: () => void;
}

/** Loads, subscribes, marks read and sends optimistically for any ChatTarget. */
export function ChatThread({ companyId, meId, target, header, onBack, onHeaderPress, onOpenPost, describePost, initialPost = null, placeholder, showAuthors, readOnly, allowPostAttach, allowReactions, emptyText, onSent }: ChatThreadProps) {
  const [messages, setMessages] = useState<ChatRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [extras, setExtras] = useState<Map<string, MessageExtras>>(() => new Map());
  const [pendingPost, setPendingPost] = useState(initialPost);
  const [attach, setAttach] = useState(false);
  const [picking, setPicking] = useState(false);
  const [actionFor, setActionFor] = useState<ChatMessage | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const local = useRef<ChatRow[]>([]);
  const lastOtherAt = useRef<string | null>(null);
  const seq = useRef(0);
  const targetKey = target.kind === 'creator' ? target.creatorId : target.chatId;
  /** Replies: manager chats that ask for them. Reactions: every chat, on any real message (not a post card's event line). */
  const rich = !!allowReactions && supportsReplies(target);
  const canReact = (m: ChatMessage) => m.id.startsWith('m:') && !m.pending && !m.failed;
  const blockedUsers = useBlocks((b) => b.users);
  const { profile } = useAuth();
  /** Managers remove anyone's message in their company; everyone removes their own. */
  const manages = !!profile && profile.role !== 'creator';
  // Nothing from a blocked person is shown.
  // Everyone who wrote in a group chat, by photo: read once per person from the company's roster.
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const authorKey = useMemo(() => (showAuthors ? [...new Set((messages ?? []).filter((m) => !m.mine && m.authorId).map((m) => m.authorId as string))].sort().join(',') : ''), [messages, showAuthors]);
  useEffect(() => {
    const ids = authorKey ? authorKey.split(',').filter((id) => !(id in photos)) : [];
    if (!ids.length) return;
    let live = true;
    void creatorAvatars(companyId, ids)
      .then((got) => {
        if (live) setPhotos((cur) => ({ ...cur, ...got }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorKey, companyId]);
  const shown = useMemo(() => (messages && blockedUsers.size > 0 ? messages.filter((m) => m.mine || !m.authorId || !blockedUsers.has(m.authorId)) : messages), [messages, blockedUsers]);

  const merge = useCallback((server: ChatMessage[]) => {
    const pending = local.current.filter((p) => p.pending || p.failed);
    setMessages([...server, ...pending]);
  }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const [rows, more] = await Promise.all([
        loadChatThread(companyId, meId, target),
        loadMessageExtras(target, meId, companyId).catch(() => null),
      ]);
      if (mine !== seq.current) return;
      merge(rows);
      if (more) setExtras(more);
      setLoadError(false);
      const latestOther = rows.reduce<string | null>((acc, m) => (!m.mine && (!acc || m.at > acc) ? m.at : acc), null);
      if (latestOther !== lastOtherAt.current) {
        lastOtherAt.current = latestOther;
        markChatThreadRead({ companyId, meId, target }).catch(() => undefined);
      }
    } catch {
      // With rows on screen the poll retries quietly; with none, show Retry.
      if (mine === seq.current) setLoadError(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, meId, target.kind, targetKey, merge, rich]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), POLL_MS);
      const unsubscribe = subscribeChatThread(target, () => void load());
      return () => {
        clearInterval(timer);
        unsubscribe();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, target.kind, targetKey]),
  );

  useEffect(() => {
    local.current = messages ?? [];
  }, [messages]);

  const send = async (body: string, retryId?: string, attached?: { assignmentId: string; post: ChatPost | null } | null) => {
    const id = retryId ?? localId();
    const post = attached ?? (pendingPost ? { assignmentId: pendingPost.assignmentId, post: null } : null);
    const reply = replyTo;
    const row: ChatRow = { id, authorId: meId, authorName: 'You', mine: true, text: body, at: new Date().toISOString(), media: null, post: post?.post ?? null, eventLabel: null, pending: true };
    setMessages((m) => [...(m ?? []).filter((x) => x.id !== id), row]);
    if (!attached) setPendingPost(null);
    setReplyTo(null);
    try {
      if (reply && target.kind === 'manager') {
        await sendReply({ companyId, chatId: target.chatId, meId, text: body, replyToChatMessageId: reply.id });
      } else {
        await sendChatMessage({ companyId, meId, target, text: body, assignmentId: post?.assignmentId });
      }
      setMessages((m) => (m ?? []).filter((x) => x.id !== id));
      onSent?.();
      await load();
    } catch {
      setMessages((m) => (m ?? []).map((x) => (x.id === id ? { ...x, pending: false, failed: true } : x)));
    }
  };

  const sendPost = (summary: PostSummary) => {
    setPicking(false);
    const post = toChatPost(summary, target.kind === 'creator' ? target.creatorId : undefined);
    void send('', undefined, { assignmentId: summary.assignmentId, post });
  };

  const pick = async (camera: boolean) => {
    setAttach(false);
    let result: ImagePicker.ImagePickerResult;
    try {
      if (camera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          toast.error('Allow camera access in Settings to attach from here.');
          return;
        }
        result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: 0.85 });
      } else {
        result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.85 });
      }
    } catch {
      toast.error('Could not open the picker. Try again.');
      return;
    }
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset) return;
    const video = asset.type === 'video';
    const id = localId();
    const secs = asset.duration ? Math.round(asset.duration / 1000) : 0;
    const row: ChatRow = {
      id,
      authorId: meId,
      authorName: 'You',
      mine: true,
      text: '',
      at: new Date().toISOString(),
      media: { kind: video ? 'video' : 'image', path: asset.uri, bucket: 'videos', len: video && secs ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : null },
      post: null,
      eventLabel: null,
      pending: true,
      localUri: asset.uri,
    };
    setMessages((m) => [...(m ?? []), row]);
    try {
      await sendChatMedia({ companyId, meId, target, localUri: asset.uri, mime: asset.mimeType ?? (video ? 'video/mp4' : 'image/jpeg'), video, durationMs: asset.duration, caption: '' });
      setMessages((m) => (m ?? []).filter((x) => x.id !== id));
      await load();
    } catch (e) {
      setMessages((m) => (m ?? []).filter((x) => x.id !== id));
      toast.error(e instanceof Error ? `Could not send: ${e.message}` : 'Could not send. Try again.', { label: 'Retry', onPress: () => void pick(camera) });
    }
  };

  const react = async (m: ChatMessage, emoji: string) => {
    setActionFor(null);
    // Optimistic: flip my reaction locally, then reconcile on the next load.
    setExtras((prev) => {
      const next = new Map(prev);
      const cur = next.get(m.id) ?? { replyTo: null, reactions: [] };
      const had = cur.reactions.find((r) => r.emoji === emoji);
      const reactions = had
        ? cur.reactions.flatMap((r) => (r.emoji !== emoji ? [r] : r.mine ? (r.count > 1 ? [{ ...r, count: r.count - 1, mine: false }] : []) : [{ ...r, count: r.count + 1, mine: true }]))
        : [...cur.reactions, { emoji, count: 1, mine: true }];
      next.set(m.id, { ...cur, reactions });
      return next;
    });
    try {
      await reactToMessage(target, m.id, meId, emoji);
    } catch {
      toast.error('Could not react. Try again.');
    }
    void load();
  };

  const copy = async (m: ChatMessage) => {
    setActionFor(null);
    try {
      await Clipboard.setStringAsync(m.text);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy');
    }
  };

  const snippet = (m: ChatMessage) => m.text.trim() || (m.media ? (m.media.kind === 'image' ? 'Photo' : m.media.kind === 'voice' ? 'Voice note' : 'Video') : m.post?.title ?? 'Message');

  return (
    <>
      <ChatScreen
        header={header}
        messages={shown}
        error={loadError}
        onReload={() => {
          setLoadError(false);
          void load();
        }}
        onBack={onBack}
        onHeaderPress={onHeaderPress}
        onSend={(body) => void send(body)}
        onRetry={(m) => void send(m.text, m.id, m.post ? { assignmentId: m.post.assignmentId, post: m.post } : null)}
        onOpenPost={onOpenPost}
        describePost={describePost}
        onAttach={() => setAttach(true)}
        pendingPost={pendingPost ? { title: pendingPost.title, onClear: () => setPendingPost(null) } : null}
        placeholder={replyTo ? 'Reply' : placeholder}
        showAuthors={showAuthors}
        authorPhotos={photos}
        readOnly={readOnly}
        extras={extras}
        onLongPressMessage={(m) => setActionFor(m)}
        onToggleReaction={(m, emoji) => (canReact(m) ? void react(m, emoji) : undefined)}
        replyingTo={replyTo ? { authorName: replyTo.mine ? 'yourself' : replyTo.authorName, snippet: snippet(replyTo), onClear: () => setReplyTo(null) } : null}
        emptyText={emptyText}
      />
      <Sheet open={attach} onClose={() => setAttach(false)} title="Attach">
        {allowPostAttach && target.kind === 'creator' ? (
          <AttachRow
            icon="movie"
            label="Post"
            onPress={() => {
              setAttach(false);
              setPicking(true);
            }}
          />
        ) : null}
        <AttachRow icon="photo_library" label="Photo or video" onPress={() => void pick(false)} />
        <AttachRow icon="photo_camera" label="Camera" onPress={() => void pick(true)} />
      </Sheet>
      {allowPostAttach && target.kind === 'creator' ? (
        <PostPicker open={picking} onClose={() => setPicking(false)} companyId={companyId} creatorId={target.creatorId} creatorName={header.name} onPick={sendPost} />
      ) : null}
      <Sheet open={actionFor !== null} onClose={() => setActionFor(null)}>
        {actionFor ? (
          <View>
            <Text numberOfLines={2} style={[text.meta, { marginBottom: 12 }]}>{`${actionFor.mine ? 'You' : actionFor.authorName}: ${snippet(actionFor)}`}</Text>
            {canReact(actionFor) ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
                {QUICK_REACTIONS.map((emoji) => {
                  const mine = extras.get(actionFor.id)?.reactions.find((r) => r.emoji === emoji)?.mine;
                  return (
                    <Press key={emoji} accessibilityRole="button" accessibilityLabel={`React ${emoji}`} onPress={() => void react(actionFor, emoji)} style={{ width: 48, height: 48, borderRadius: radius.pill, backgroundColor: mine ? color.blueTint : color.grey1, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontSize: 24 }}>{emoji}</Text>
                    </Press>
                  );
                })}
              </View>
            ) : null}
            {rich ? (
              <AttachRow
                icon="reply"
                label="Reply"
                onPress={() => {
                  setReplyTo(actionFor);
                  setActionFor(null);
                }}
              />
            ) : null}
            {actionFor.text.trim() ? <AttachRow icon="content_copy" label="Copy" onPress={() => void copy(actionFor)} /> : null}
            {!actionFor.mine && actionFor.id.startsWith('m:') ? (
              <AttachRow
                icon="flag"
                label="Report"
                onPress={() => {
                  const m = actionFor;
                  setActionFor(null);
                  openReport({
                    kind: target.kind === 'creator' ? 'message' : 'manager_message',
                    targetId: m.id.slice(2),
                    block: m.authorId ? { userId: m.authorId, label: m.authorName } : null,
                  });
                }}
              />
            ) : null}
            {actionFor.id.startsWith('m:') && !actionFor.pending && (actionFor.mine || manages) ? (
              <AttachRow
                icon="delete"
                label="Delete"
                onPress={() => {
                  const m = actionFor;
                  setActionFor(null);
                  confirmDeleteMessage(target.kind === 'creator' ? 'message' : 'manager_message', m.id.slice(2), () => {
                    setMessages((cur) => (cur ? cur.filter((x) => x.id !== m.id) : cur));
                    void load();
                  });
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

function AttachRow({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, height: 56 }}>
      <Icon name={icon} size={24} color={color.ink} />
      <Text style={[text.row, { flex: 1 }]}>{label}</Text>
      <Icon name="chevron_right" size={22} color={color.grey3} />
    </Press>
  );
}

const STATUS_LABEL: Record<string, { label: string; tone: 'blue' | 'amber' | 'green' | 'grey' }> = {
  assigned: { label: 'Not started', tone: 'grey' },
  recorded: { label: 'Recording', tone: 'blue' },
  submitted: { label: 'Waiting', tone: 'blue' },
  changes_requested: { label: 'Sent back', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  posted: { label: 'Live', tone: 'green' },
};

type Whose = 'theirs' | 'others';

/** "Post": this creator's posts in every state, or another creator's post to show them; picking one sends it as a card. */
function PostPicker({ open, onClose, companyId, creatorId, creatorName, onPick }: { open: boolean; onClose: () => void; companyId: string; creatorId: string; creatorName: string; onPick: (s: PostSummary) => void }) {
  const { height } = useWindowDimensions();
  const [posts, setPosts] = useState<AttachablePosts | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [whose, setWhose] = useState<Whose>('theirs');
  // Each opening starts on this creator's own posts.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setWhose('theirs');
  }

  useEffect(() => {
    if (!open) return;
    let live = true;
    listAttachablePosts(companyId, creatorId)
      .then((list) => {
        if (!live) return;
        setPosts(list);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, companyId, creatorId, attempt]);

  const list = posts ? posts[whose] : null;
  const first = creatorName.trim().split(/\s+/)[0] || 'Theirs';

  return (
    <Sheet open={open} onClose={onClose} title="Share a post">
      {/* A fixed height, so switching sides never makes the sheet jump. */}
      <View style={{ height: Math.round(height * 0.5) }}>
        <Seg<Whose> style={{ marginBottom: 8 }} value={whose} onChange={setWhose} options={[{ key: 'theirs', label: first }, { key: 'others', label: 'Other creators' }]} />
        {failed ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Text style={text.row}>Could not load</Text>
            <Press accessibilityRole="button" onPress={() => {
              setFailed(false);
              setPosts(null);
              setAttempt((n) => n + 1);
            }} style={{ paddingHorizontal: 16, height: 36, borderRadius: radius.pill, backgroundColor: color.blueTint, justifyContent: 'center' }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: color.blueDeep }}>Retry</Text>
            </Press>
          </View>
        ) : list === null ? (
          <View style={{ gap: 8, paddingTop: 8 }}>
            {[0, 1, 2].map((i) => <Skeleton key={i} h={60} />)}
          </View>
        ) : list.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={[text.row, { color: color.grey3 }]}>No posts yet</Text>
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {list.map((p, i) => <PickerRow key={p.assignmentId} post={p} showCreator={whose === 'others'} last={i === list.length - 1} onPress={() => onPick(p)} />)}
          </ScrollView>
        )}
      </View>
    </Sheet>
  );
}

function PickerRow({ post, showCreator, last, onPress }: { post: PostSummary; showCreator: boolean; last: boolean; onPress: () => void }) {
  const frame = usePostFrame({ mediaPath: post.mediaPath, mediaFormat: post.format });
  const s = STATUS_LABEL[post.status] ?? STATUS_LABEL.assigned;
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={`Share ${post.title}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: color.grey1 }}>
      <Thumb w={40} radius={8} post={{ frame, type: post.typeLabel, title: post.title, format: post.format === 'photo_carousel' ? 'Slideshow' : 'Reel' }} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text numberOfLines={1} style={text.row}>{post.title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Chip small tone={s.tone} label={s.label} />
          {showCreator ? <Text numberOfLines={1} style={[text.meta, { flexShrink: 1 }]}>{post.creatorName}</Text> : null}
        </View>
      </View>
      <Icon name="send" size={20} color={color.blue} />
    </Press>
  );
}
