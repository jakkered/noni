// Scout in the app: everyone Noni found for the company, as a scroll of
// profile cards two to a row (match score, face, handle, followers, posts a
// week, why they fit in a few words; no videos), each with a corner x that takes the person off the list, and a
// filter sheet. A card opens the person in a pop up over the list: the first
// message filled in from the one template, and Send, which copies it and
// opens their messages on the platform they were found on. Nothing is sent
// for the manager: the platforms do not allow it.
import * as Clipboard from 'expo-clipboard';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  NO_FILTERS,
  SCOUT_SORTS,
  SIZE_BANDS,
  compact,
  dmUrl,
  faceSources,
  filterCount,
  lastPosted,
  messaged,
  passes,
  perWeek,
  profileUrl,
  rankOf,
  scoutMessage,
  sortScout,
  whoFrom,
  type ScoutCreator,
  type ScoutData,
  type ScoutFilters,
  type ScoutSender,
  type ScoutSort,
  type ScoutStatus,
} from '../../../../lib/scout';
import { color, radius, shadow } from '../../../../theme/v2';
import { SocialMark } from '../../../shared/SocialMark';
import { Button, FilterButton, Icon, InstagramMark, Label, Press, Seg, Sheet, TikTokMark } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { InviteCreators } from '../review/InviteCreators';

const SIDE = 20;
const GAP = 12;
const GREEN = '#1E9E5A';

function Glyph({ platform, size = 15 }: { platform: ScoutCreator['platform']; size?: number }) {
  return platform === 'tiktok' ? <TikTokMark size={size} color={color.ink} /> : <InstagramMark size={size} color={color.ink} />;
}

/** Their profile picture; when the platform gives none, the kept copy, then their newest video, then a letter. */
const Face = memo(function Face({ c, size }: { c: ScoutCreator; size: number }) {
  const tries = useMemo(() => faceSources(c), [c]);
  const [miss, setMiss] = useState(0);
  const src = tries[miss];
  if (!src) {
    const letter = (c.name || c.handle).replace(/[^a-z0-9]/i, '').slice(0, 1).toUpperCase() || '?';
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: size * 0.4, fontWeight: '700', color: color.blueDeep }}>{letter}</Text>
      </View>
    );
  }
  return <Image source={{ uri: src }} onError={() => setMiss((n) => n + 1)} resizeMode="cover" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color.grey1 }} />;
});

/** The one mark that says this person was already reached out to. */
function Messaged() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 20, paddingLeft: 5, paddingRight: 8, borderRadius: radius.pill, backgroundColor: '#E4F6EC' }}>
      <Icon name="check" size={13} weight={700} color={GREEN} />
      <Text allowFontScaling={false} style={{ fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: GREEN }}>Messaged</Text>
    </View>
  );
}

/** The type size at which a whole handle fits `room` points, between `min` and `max`. */
function handleSize(handle: string, room: number, max: number, min = 11): number {
  return Math.max(min, Math.min(max, Math.floor((room / ((handle.length + 1) * 0.58)) * 2) / 2));
}

/** What takes someone off the list: a match is skipped, someone already messaged is passed. */
function removedStatus(c: ScoutCreator): ScoutStatus {
  return c.status === 'match' ? 'skipped' : 'passed';
}

/** A card is the person: face, handle, their two numbers. Tapping it opens the pop up; the corner x takes them off the list. */
const Card = memo(function Card({ c, width, onOpen, onRemove }: { c: ScoutCreator; width: number; onOpen: (id: string) => void; onRemove: (c: ScoutCreator) => void }) {
  const rank = rankOf(c);
  const week = perWeek(c.posts_per_week);
  const tone = rank === null ? color.grey4 : rank >= 80 ? GREEN : rank >= 60 ? color.blueDeep : color.grey4;
  return (
    <Press accessibilityRole="button" accessibilityLabel={`@${c.handle}`} scaleTo={0.98} onPress={() => onOpen(c.id)} style={{ width, paddingTop: 50, paddingBottom: 16, paddingHorizontal: 12, borderRadius: 22, alignItems: 'center', backgroundColor: color.card, ...shadow.card }}>
      <Face c={c} size={72} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 10 }}>
        <Glyph platform={c.platform} size={13} />
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: handleSize(c.handle, width - 24 - 18, 16), lineHeight: 21, fontWeight: '700', letterSpacing: -0.2, color: color.ink }}>@{c.handle}</Text>
      </View>
      <Text numberOfLines={1} style={{ marginTop: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: color.grey4 }}>
        {[c.followers !== null ? compact(c.followers) : '', week ? `${week} a week` : ''].filter(Boolean).join('  ·  ') || ' '}
      </Text>
      {messaged(c) ? (
        <View style={{ marginTop: 8 }}>
          <Messaged />
        </View>
      ) : null}
      {c.why ? <Text numberOfLines={4} style={{ marginTop: 8, fontSize: 12.5, lineHeight: 17, fontWeight: '500', textAlign: 'center', color: color.grey4 }}>{c.why.replace(/\.$/, '')}</Text> : null}
      {rank !== null ? (
        <View style={{ position: 'absolute', top: 11, left: 14 }}>
          <Text allowFontScaling={false} style={{ fontSize: 17, lineHeight: 20, fontWeight: '700', letterSpacing: -0.2, color: tone }}>{rank}</Text>
          <Text allowFontScaling={false} style={{ fontSize: 10.5, lineHeight: 13, fontWeight: '600', color: color.grey4 }}>match score</Text>
        </View>
      ) : null}
      <Press accessibilityRole="button" accessibilityLabel={`Remove @${c.handle}`} onPress={() => onRemove(c)} hitSlop={10} style={{ position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: color.grey1 }}>
        <Icon name="close" size={15} color={color.grey4} />
      </Press>
    </Press>
  );
});

function Pick({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Press accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={{ height: 40, paddingHorizontal: 16, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: on ? color.blue : color.grey1 }}>
      <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: on ? '700' : '600', color: on ? color.white : color.ink }}>{label}</Text>
    </Press>
  );
}

/** The person, the message, and Send: a pop up over the list, never a new screen. */
function Person({
  c,
  draft,
  onClose,
  onMove,
  onSaveDm,
}: {
  c: ScoutCreator;
  /** The template filled in for them. */
  draft: string;
  onClose: () => void;
  onMove: (status: ScoutStatus) => Promise<void>;
  onSaveDm: (dm: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  // A message the manager changed for this person is kept. One Noni wrote before the template (those carry a {link}) is not.
  const kept = c.dm && !c.dm.includes('{link}') ? c.dm : '';
  const start = kept || draft;
  const [dm, setDm] = useState(start);
  const [sent, setSent] = useState(false);
  // On the phone the box is as tall as its words by itself. A browser's is not, so there its lines are counted.
  const perLine = Math.max(20, Math.floor((Math.min(screen, 560) - 32 - 40 - 32) / 7.9));
  const webBoxH = Platform.OS === 'web' ? 30 + 21 * dm.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0) : undefined;
  const dirty = dm.trim() !== start.trim();
  const rank = rankOf(c);
  const numbers = [
    { value: c.followers !== null ? compact(c.followers) : '', label: 'Followers' },
    { value: perWeek(c.posts_per_week), label: 'A week' },
    { value: c.engagement_rate !== null ? `${c.engagement_rate}%` : '', label: 'Engaged' },
    { value: lastPosted(c.last_post_at), label: 'Last post' },
  ].filter((x) => x.value);

  const openProfile = () => void Linking.openURL(profileUrl(c.platform, c.handle)).catch(() => toast.error('Could not open'));
  const close = () => {
    if (dirty) onSaveDm(dm);
    onClose();
  };
  const send = async () => {
    if (dirty) onSaveDm(dm);
    const copied = await Clipboard.setStringAsync(dm.trim()).then(() => true, () => false);
    if (!copied) {
      toast.error('Could not copy the message');
      return;
    }
    // Opening their messages is not sending: they only move once marked sent.
    setSent(true);
    // A beat with "Copied to clipboard" in sight before the other app takes the screen.
    setTimeout(() => void Linking.openURL(dmUrl(c.platform, c.handle)).catch(() => toast.error('Could not open')), 700);
  };
  const move = (status: ScoutStatus) => {
    void onMove(status).then(onClose, (e: unknown) => toast.error(e instanceof Error ? e.message : 'Could not save'));
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }}>
        <Pressable accessibilityLabel="Close" onPress={close} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color.scrim }} />
        <View style={{ flexShrink: 1, width: '100%', maxWidth: 528, alignSelf: 'center', padding: 20, borderRadius: 28, backgroundColor: color.card, ...shadow.float }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {/* Their face and handle are the way to their account: the handle is blue with the leaves-the-app arrow. */}
            <Press accessibilityRole="link" accessibilityLabel={`Open @${c.handle} on ${c.platform === 'tiktok' ? 'TikTok' : 'Instagram'}`} onPress={openProfile} scaleTo={0.98} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Face c={c} size={64} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Glyph platform={c.platform} size={16} />
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: handleSize(c.handle, Math.min(screen, 560) - 32 - 40 - 64 - 14 - 22 - 6 - 18 - 12 - 36, 19), lineHeight: 25, fontWeight: '700', letterSpacing: -0.3, color: color.blueDeep }}>@{c.handle}</Text>
                  <Icon name="open_in_new" size={16} color={color.blueDeep} />
                </View>
                {c.name && c.name !== c.handle ? <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>{c.name}</Text> : null}
              </View>
            </Press>
            <Press accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={8} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' }}>
              <Icon name="close" size={20} color={color.grey4} />
            </Press>
          </View>

          {rank !== null || messaged(c) ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
              {rank !== null ? (
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5, height: 28, paddingHorizontal: 11, borderRadius: radius.pill, backgroundColor: rank >= 80 ? color.greenTint : rank >= 60 ? color.blueTint : color.grey1 }}>
                  <Text allowFontScaling={false} style={{ fontSize: 15, lineHeight: 28, fontWeight: '700', color: rank >= 80 ? GREEN : rank >= 60 ? color.blueDeep : color.grey4 }}>{rank}</Text>
                  <Text allowFontScaling={false} style={{ fontSize: 13, lineHeight: 28, fontWeight: '600', color: rank >= 80 ? GREEN : rank >= 60 ? color.blueDeep : color.grey4 }}>match score</Text>
                </View>
              ) : null}
              {messaged(c) ? <Messaged /> : null}
            </View>
          ) : null}

          {numbers.length ? (
            <View style={{ flexDirection: 'row', marginTop: 14, paddingVertical: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: color.grey2 }}>
              {numbers.map((x, i) => (
                <View key={x.label} style={{ flex: 1, paddingLeft: i ? 12 : 0, borderLeftWidth: i ? 1 : 0, borderColor: color.grey2 }}>
                  <Text allowFontScaling={false} style={{ fontSize: 19, lineHeight: 24, fontWeight: '700', letterSpacing: -0.3, color: color.ink }}>{x.value}</Text>
                  <Text allowFontScaling={false} numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: color.grey4 }}>{x.label}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* The message is ready as the card opens: nothing about the sender is asked for here. */}
          <TextInput
            accessibilityLabel="Message"
            value={dm}
            onChangeText={setDm}
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            style={{ flexShrink: 1, minHeight: 120, height: webBoxH, marginTop: 16, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, borderRadius: 20, backgroundColor: color.grey1, fontSize: 15, lineHeight: 21, fontWeight: '600', color: color.ink }}
          />

          {sent ? (
            <View accessibilityLiveRegion="polite" style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Icon name="check" size={18} weight={700} color={GREEN} />
              <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: GREEN }}>Copied to clipboard</Text>
            </View>
          ) : null}

          {/* What there is to do, in the middle of the bottom edge. */}
          <View style={{ marginTop: 16, minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            {sent && c.status === 'match' ? (
              <Button label="Mark sent" icon="check" onPress={() => move('contacted')} />
            ) : (
              <>
                <Press accessibilityRole="button" accessibilityLabel="Remove" onPress={() => move(removedStatus(c))} hitSlop={10} style={{ position: 'absolute', left: 2 }}>
                  <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.grey3 }}>Remove</Text>
                </Press>
                <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: color.ink }}>Send</Text>
                <Press accessibilityRole="button" accessibilityLabel={c.platform === 'tiktok' ? 'Send on TikTok' : 'Send on Instagram'} onPress={() => void send()}>
                  <SocialMark k={c.platform} size={56} round />
                </Press>
              </>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface ScoutScreenProps {
  open: boolean;
  onClose: () => void;
  /** Null while loading. */
  data: ScoutData | null;
  failed?: boolean;
  onRetry?: () => void;
  sender: ScoutSender;
  onMove: (id: string, status: ScoutStatus) => Promise<void>;
  onSaveDm: (id: string, dm: string) => void;
  /** Not used by the screen any more: nothing about the sender is asked here. Kept for callers. */
  onSender?: (phone: string, title: string) => Promise<void>;
  /** Whose invite link and emails the Invite button sends. */
  companyId?: string;
  /** Dev preview only: a creator to open on load. */
  initialOpen?: string | null;
}

export function ScoutScreen({ open, onClose, data, failed = false, onRetry, sender, onMove, onSaveDm, companyId, initialOpen = null }: ScoutScreenProps) {
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  const listW = Math.min(screen, 560);
  const cardW = Math.floor((listW - SIDE * 2 - GAP) / 2);
  const [sort, setSort] = useState<ScoutSort>('best');
  const [filters, setFilters] = useState<ScoutFilters>(NO_FILTERS);
  const [filt, setFilt] = useState(false);
  const [invite, setInvite] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initialOpen);

  const list = useMemo(() => sortScout((data?.creators ?? []).filter((c) => (c.status === 'match' || messaged(c)) && passes(c, filters)), sort), [data, filters, sort]);
  const person = openId ? ((data?.creators ?? []).find((c) => c.id === openId) ?? null) : null;
  const active = filterCount(filters) + (sort !== 'best' ? 1 : 0);
  const toggle = <K extends 'platform' | 'size' | 'gender'>(group: K, value: ScoutFilters[K][number]) =>
    setFilters((f) => {
      const cur = f[group] as string[];
      return { ...f, [group]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] } as ScoutFilters;
    });
  // Off the list at once; the toast puts them back.
  const remove = useCallback(
    (c: ScoutCreator) => {
      onMove(c.id, removedStatus(c)).then(
        () => toast.show('Removed', { action: { label: 'Undo', onPress: () => void onMove(c.id, 'match').catch(() => toast.error('Could not undo')) } }),
        (e: unknown) => toast.error(e instanceof Error ? e.message : 'Could not remove'),
      );
    },
    [onMove],
  );
  const renderItem = useCallback(({ item }: { item: ScoutCreator }) => <Card c={item} width={cardW} onOpen={setOpenId} onRemove={remove} />, [cardW, remove]);
  const draft = person && data ? scoutMessage({ creator: person, sender, pitch: data.pitch, who: whoFrom((person.run_id ? data.briefs[person.run_id] : '') || data.brief) }) : '';

  return (
    <Modal visible={open} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top + 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: SIDE, paddingBottom: 12 }}>
          <Press accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={8} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center', ...shadow.card }}>
            <Icon name="close" size={22} color={color.ink} />
          </Press>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, color: color.ink }}>Scout</Text>
          </View>
          {data ? <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>{list.length.toLocaleString('en-US')}</Text> : null}
          {companyId ? (
            <Press accessibilityRole="button" accessibilityLabel="Invite creators" onPress={() => setInvite(true)} hitSlop={6} style={{ height: 38, paddingLeft: 12, paddingRight: 15, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: color.blue }}>
              <Icon name="send" size={17} color={color.white} />
              <Text allowFontScaling={false} style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.white }}>Invite</Text>
            </Press>
          ) : null}
          <FilterButton active={active} onPress={() => setFilt(true)} />
        </View>
        <FlatList
          data={list}
          keyExtractor={(c) => c.id}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          numColumns={2}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews
          style={{ width: listW, alignSelf: 'center' }}
          columnWrapperStyle={{ gap: GAP, paddingHorizontal: SIDE }}
          contentContainerStyle={{ gap: GAP, paddingTop: 4, paddingBottom: insets.bottom + 28 }}
          ListEmptyComponent={
            <View style={{ paddingVertical: 60, alignItems: 'center', gap: 14 }}>
              <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>{failed ? 'Could not load' : !data ? 'Loading' : active ? 'No one matches' : 'No one yet'}</Text>
              {failed && onRetry ? <Button pill variant="secondary" label="Try again" onPress={onRetry} /> : null}
            </View>
          }
        />
      </View>

      <Sheet
        open={filt}
        onClose={() => setFilt(false)}
        title="Filter"
        footer={
          <>
            {active ? (
              <Button
                variant="secondary"
                label="Reset"
                onPress={() => {
                  setFilters(NO_FILTERS);
                  setSort('best');
                }}
              />
            ) : null}
            <Button label={`Show ${list.length.toLocaleString('en-US')}`} onPress={() => setFilt(false)} />
          </>
        }
      >
        <Label style={{ marginBottom: 8 }}>Sort</Label>
        <Seg options={SCOUT_SORTS} value={sort} onChange={setSort} style={{ marginBottom: 18 }} />
        <Label style={{ marginBottom: 8 }}>Platform</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          <Pick label="TikTok" on={filters.platform.includes('tiktok')} onPress={() => toggle('platform', 'tiktok')} />
          <Pick label="Instagram" on={filters.platform.includes('instagram')} onPress={() => toggle('platform', 'instagram')} />
        </View>
        <Label style={{ marginBottom: 8 }}>Followers</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          {SIZE_BANDS.map((b) => (
            <Pick key={b.key} label={b.label} on={filters.size.includes(b.key)} onPress={() => toggle('size', b.key)} />
          ))}
        </View>
        <Label style={{ marginBottom: 8 }}>Who</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
          <Pick label="Women" on={filters.gender.includes('female')} onPress={() => toggle('gender', 'female')} />
          <Pick label="Men" on={filters.gender.includes('male')} onPress={() => toggle('gender', 'male')} />
          <Pick label="Posted this week" on={filters.week} onPress={() => setFilters((f) => ({ ...f, week: !f.week }))} />
        </View>
      </Sheet>

      {companyId ? <InviteCreators open={invite} onClose={() => setInvite(false)} companyId={companyId} companyName={data?.pitch.company} /> : null}

      {person ? (
        <Person
          key={`${person.id}-${sender.phone}-${sender.title}`}
          c={person}
          draft={draft}
          onClose={() => setOpenId(null)}
          onMove={(status) => onMove(person.id, status)}
          onSaveDm={(dm) => onSaveDm(person.id, dm)}
        />
      ) : null}
    </Modal>
  );
}
