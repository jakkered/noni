// Post detail, laid out like a post in a feed: the creator and the post's
// title in the header, the post's frame filling the page, and underneath the
// views, where they came from, and one white card of counts. Nothing animates
// in: the numbers are there when the page is. Tapping the frame or the
// platform line pops a small card with TikTok and Instagram, each opening the
// post there.
import { useState, type ReactNode } from 'react';
import { Linking, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import type { PlatformStats, ViewStatus } from '../../../../lib/analytics-api';
import { combinedStatus, postLinks, viewCount } from '../../../../lib/post-views';
import { fmt, postDate } from '../../../../lib/v2-format';
import { creatorFor, platformStats, useV2Data, type V2Post } from '../../../../lib/v2-posts';
import { color, editor, shadow, text } from '../../../../theme/v2';
import { Avatar, Icon, InstagramFill, InstagramMark, Press, Screen, Skeleton, TikTokMark, type IconName } from '../../../v2';
import { usePresence } from '../newbrief/usePresence';
import { LoadError, StateCard } from './LoadError';
import { useV2Failed } from './useV2Refresh';
import { PLATFORM } from '../analytics/PlatformSplit';
import { PostFrame } from './PostFrame';

const COUNTS: readonly { key: keyof PlatformStats; label: string; icon: IconName; tint: string }[] = [
  { key: 'likes', label: 'Likes', icon: 'favorite', tint: color.pink },
  { key: 'comments', label: 'Comments', icon: 'chat_bubble', tint: color.blue },
  { key: 'shares', label: 'Shares', icon: 'send', tint: color.green },
  { key: 'saves', label: 'Saves', icon: 'bookmark', tint: color.amber },
];

export type PostLinks = { tiktok: string | null; instagram: string | null };

function reading(views: number, status?: ViewStatus): string {
  if (!status && !views) return 'N/A';
  return viewCount(views, status);
}

function openUrl(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

function Views({ post }: { post: V2Post }) {
  const status = combinedStatus(post.viewStatus);
  if (status === 'unavailable') return <Text style={text.card}>Views unavailable</Text>;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.views, { flexShrink: 1 }]}>{post.views.toLocaleString('en-US')}</Text>
      <Text style={{ fontSize: 16, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>{status === 'stale' ? 'last known views' : 'views'}</Text>
    </View>
  );
}

/** One platform's views as a pill that opens the post there, the same pill the analytics tab uses. */
function Side({ k, value, url }: { k: 'tt' | 'ig'; value: string; url: string | null }) {
  return (
    <Press accessibilityRole="link" accessibilityLabel={`Open on ${PLATFORM[k].label}, ${value} views`} accessibilityState={{ disabled: !url }} disabled={!url} onPress={() => url && openUrl(url)} hitSlop={6} style={[styles.side, { opacity: url ? 1 : 0.4 }]}>
      {k === 'tt' ? <TikTokMark size={17} brand /> : <InstagramMark size={15} color={PLATFORM.ig.color} />}
      <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: '700', color: color.ink, fontVariant: ['tabular-nums'] }}>{value}</Text>
      <Icon name="open_in_new" size={14} color={color.grey4} />
    </Press>
  );
}

/** Where the views came from: TikTok against Instagram on one bar, each end opening the post on that platform. */
function Split({ post, links }: { post: V2Post; links: PostLinks }) {
  const tiktok = post.tiktok.views;
  const instagram = post.instagram.views;
  const total = Object.values(post.viewStatus ?? {}).some((s) => s === 'unavailable') ? 0 : tiktok + instagram;
  const share = total > 0 ? tiktok / total : 0.5;
  return (
    <View style={styles.split}>
      <Side k="tt" value={reading(tiktok, post.viewStatus?.tiktok)} url={links.tiktok} />
      <View style={{ flex: 1, flexDirection: 'row', gap: 3, height: 6 }}>
        <View style={{ flex: Math.max(0.03, share), borderRadius: 999, backgroundColor: total > 0 ? PLATFORM.tt.color : color.grey2 }} />
        <View style={{ flex: Math.max(0.03, 1 - share), borderRadius: 999, backgroundColor: total > 0 ? PLATFORM.ig.color : color.grey2 }} />
      </View>
      <Side k="ig" value={reading(instagram, post.viewStatus?.instagram)} url={links.instagram} />
    </View>
  );
}

function Count({ v, label, icon, tint }: { v: string; label: string; icon: IconName; tint: string }) {
  return (
    <View accessible accessibilityLabel={`${v} ${label}`} style={styles.tile}>
      <Icon name={icon} size={20} color={tint} />
      <Text style={styles.count}>{v}</Text>
      <Text numberOfLines={1} style={styles.unit}>
        {label}
      </Text>
    </View>
  );
}

/** One platform in the pop up: its mark, name and views. Dimmed and inert with no link. */
function PlatformRow({ platform, value, url, onOpen }: { platform: 'tt' | 'ig'; value: string; url: string | null; onOpen: (url: string) => void }) {
  return (
    <Press accessibilityRole="link" accessibilityState={{ disabled: !url }} disabled={!url} onPress={() => url && onOpen(url)} style={[styles.platRow, { opacity: url ? 1 : 0.4 }]}>
      {platform === 'tt' ? (
        <View style={[styles.platDisc, { backgroundColor: color.ink }]}>
          <TikTokMark size={20} color={color.white} />
        </View>
      ) : (
        <InstagramFill style={styles.platDisc}>
          <View style={{ zIndex: 1 }}>
            <InstagramMark size={20} color={color.white} />
          </View>
        </InstagramFill>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 16, lineHeight: 21, fontWeight: '700', color: color.ink }}>{platform === 'tt' ? 'TikTok' : 'Instagram'}</Text>
        <Text style={{ fontSize: 13, lineHeight: 17, fontWeight: '500', color: color.grey4 }}>{value}</Text>
      </View>
      <Icon name="open_in_new" size={20} color={color.grey4} />
    </Press>
  );
}

function OpenModal({ open, p, links, onClose }: { open: boolean; p: V2Post; links: PostLinks; onClose: () => void }) {
  const { mounted, progress } = usePresence(open, 240, 180);
  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const card = useAnimatedStyle(() => ({ opacity: progress.get(), transform: [{ scale: 0.9 + 0.1 * progress.get() }] }));
  if (!mounted) return null;
  const go = (url: string) => {
    onClose();
    openUrl(url);
  };
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, scrim]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: color.ink, opacity: 0.5 }]} />
      </Animated.View>
      <View pointerEvents={open ? 'box-none' : 'none'} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Animated.View style={[styles.modalCard, card]}>
          <PlatformRow platform="tt" value={reading(p.tiktok.views, p.viewStatus?.tiktok)} url={links.tiktok} onOpen={go} />
          <PlatformRow platform="ig" value={reading(p.instagram.views, p.viewStatus?.instagram)} url={links.instagram} onOpen={go} />
        </Animated.View>
      </View>
    </Modal>
  );
}

export interface BriefPostScreenProps {
  id: string;
  /** Pushes the creator profile from the creator line. */
  onCreator?: (creatorId: string) => void;
  /** Pull to refresh. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Try again after a failed load. */
  onRetry?: () => void;
  /** Pins this post as a winning format on creators' Home, or takes it off. Left out when the campaign cannot be read. */
  format?: { on: boolean; busy: boolean; onToggle: () => void } | null;
}

export function BriefPostScreen({ id, onCreator, refreshing = false, onRefresh, onRetry, format = null }: BriefPostScreenProps) {
  const insets = useSafeAreaInsets();
  const posts = useV2Data((s) => s.posts);
  const creators = useV2Data((s) => s.creators);
  const loaded = useV2Data((s) => s.loaded);
  const loading = useV2Data((s) => s.loading);
  const failed = useV2Failed();
  const [modal, setModal] = useState(false);
  const p = posts.find((x) => x.id === id);
  const c = p ? creatorFor(creators, p) : null;
  const posted = p?.state === 'Posted';
  const who =
    p && c ? (
      <>
        <Avatar name={c.name} photo={c.photo} tone={c.tone} size={32} ring={false} />
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 19, fontWeight: '700', color: color.ink }}>
            {c.name}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 15, fontWeight: '500', color: color.grey4 }}>
            {posted ? postDate(p.date) : p.state === 'Waiting' ? 'In review' : p.state}
          </Text>
        </View>
      </>
    ) : null;
  const center = !who ? undefined : (
    <View style={{ width: '100%', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {onCreator && p?.creatorId ? (
        <Press accessibilityRole="button" onPress={() => onCreator(p.creatorId as string)} hitSlop={6} style={styles.creator}>
          {who}
        </Press>
      ) : (
        <View style={styles.creator}>{who}</View>
      )}
      <Text numberOfLines={2} style={styles.title}>
        {p?.title}
      </Text>
    </View>
  );
  // The page fills the screen and never scrolls; the scroll view is only there for pull to refresh.
  const body = (children: ReactNode) => (
    <Screen back title={center ? undefined : 'Post'} center={center}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, paddingTop: 4, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 4 }}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} colors={[color.blue]} /> : undefined}
      >
        {children}
      </ScrollView>
    </Screen>
  );
  if (!p || !c) {
    if (failed) return body(<LoadError onRetry={onRetry ?? (() => undefined)} what="this post" />);
    if (!loaded || loading) {
      return body(
        <View style={{ flex: 1, gap: 14 }}>
          <View style={{ flex: 1, minHeight: 220, borderRadius: 28, backgroundColor: color.grey1 }} />
          <Skeleton h={44} w="45%" />
          <Skeleton h={20} />
          <Skeleton h={84} r={18} />
        </View>,
      );
    }
    return body(<StateCard icon="search" title="Post not found" />);
  }
  const links = postLinks(p);
  const stats = platformStats(p, 'all');
  const frame = <PostFrame post={p} width="100%" height={0} radius={28} style={{ height: '100%' }} />;

  return body(
    <>
      {posted ? (
        <Press accessibilityRole="button" accessibilityLabel="Open post" onPress={() => setModal(true)} scaleTo={0.985} style={styles.frame}>
          {frame}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <View style={styles.playDisc}>
              <Icon name="play_arrow" size={38} color={color.white} />
            </View>
          </View>
        </Press>
      ) : (
        <View style={styles.frame}>{frame}</View>
      )}

      {posted ? (
        <View style={{ paddingTop: 14 }}>
          <View style={{ paddingHorizontal: 4 }}>
            <Views post={p} />
          </View>
          <Split post={p} links={links} />
          <View style={styles.card}>
            {COUNTS.map((m) => (
              <Count key={m.key} v={fmt(stats[m.key])} label={m.label} icon={m.icon} tint={m.tint} />
            ))}
          </View>
          {/* A top performer goes on creators' Home as a format to copy, from here. */}
          {format && p.assignmentId ? (
            <Press accessibilityRole="button" accessibilityState={{ selected: format.on }} accessibilityLabel={format.on ? 'Winning format. Remove' : 'Add to winning formats'} disabled={format.busy} onPress={format.onToggle} style={[styles.format, format.on ? { backgroundColor: color.greenTint } : null, format.busy ? { opacity: 0.6 } : null]}>
              <Icon name={format.on ? 'check_circle' : 'bolt'} size={20} color={format.on ? color.green : color.blueDeep} />
              <Text style={[styles.formatText, format.on ? { color: color.green } : null]}>{format.on ? 'Winning format' : 'Add to winning formats'}</Text>
            </Press>
          ) : null}
        </View>
      ) : null}

      <OpenModal open={modal} p={p} links={links} onClose={() => setModal(false)} />
    </>,
  );
}

const styles = StyleSheet.create({
  format: { marginTop: 12, height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 999, backgroundColor: color.blueTint },
  formatText: { fontSize: 16, lineHeight: 21, fontWeight: '700', color: color.blueDeep },
  creator: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 0, maxWidth: '45%' },
  frame: { flex: 1, minHeight: 220, borderRadius: 28, overflow: 'hidden', backgroundColor: color.ink },
  playDisc: { width: 72, height: 72, borderRadius: 999, backgroundColor: editor.k45, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 19, fontWeight: '700', letterSpacing: -0.2, color: color.ink },
  views: { fontSize: 44, lineHeight: 48, fontWeight: '800', letterSpacing: -1.4, color: color.ink, fontVariant: ['tabular-nums'] },
  split: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, marginBottom: 14 },
  side: { height: 36, paddingHorizontal: 12, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: color.card, ...shadow.card },
  card: { flexDirection: 'row', backgroundColor: color.card, borderRadius: 20, paddingVertical: 14, ...shadow.card },
  tile: { flex: 1, minWidth: 0, alignItems: 'center' },
  count: { marginTop: 6, fontSize: 20, lineHeight: 24, fontWeight: '800', letterSpacing: -0.4, color: color.ink, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: color.grey4 },
  modalCard: { width: '100%', maxWidth: 320, backgroundColor: color.card, borderRadius: 24, padding: 8, ...shadow.float },
  platRow: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64, paddingHorizontal: 10, borderRadius: 18 },
  platDisc: { width: 44, height: 44, borderRadius: 999, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
