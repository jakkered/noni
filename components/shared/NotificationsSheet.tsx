// The bell's list: only what belongs to the side the app is on (creator or
// manager), newest first, one page at a time (no scrolling). Each row leads
// with who it is about (their photo) or what kind of news it is (an icon),
// then the news in bold and one quiet line under it, the time on the right.
// Push wording is untouched; "Click here to ..." only makes sense in a push,
// so the row drops it. Tapping a row opens it right here, every word of it,
// with one button when it leads to a screen of its own.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, Text, View, useWindowDimensions } from 'react-native';

import { creatorAvatars } from '../../lib/admin-review-queue';
import type { CompanyNotification } from '../../lib/companies-api';
import { useCompany } from '../../lib/company-context';
import { parseDeepLink, routeForDeepLink } from '../../lib/deep-link';
import { color, radius, text, tone as tones, type Tone } from '../../theme/v2';
import { Sheet } from '../admin/shared/Sheet';
import { Button } from '../v2/Button';
import { Icon, type IconName } from '../v2/Icon';

const ROW = 72;

/** What kind of news, as an icon and colour. */
function kindOf(event: string): { icon: IconName; tone: Tone } {
  if (/message/.test(event)) return { icon: 'chat_bubble', tone: 'blue' };
  if (/applic|applied/.test(event)) return { icon: 'person_add', tone: 'blue' };
  if (/signed/.test(event)) return { icon: 'description', tone: 'green' };
  if (/accepted/.test(event)) return { icon: 'check_circle', tone: 'green' };
  if (/live|posted/.test(event)) return { icon: 'rocket_launch', tone: 'green' };
  if (/milestone|views/.test(event)) return { icon: 'trending_up', tone: 'purple' };
  if (/earn|paid|payout|invoice/.test(event)) return { icon: 'paid', tone: 'green' };
  if (/due|remind/.test(event)) return { icon: 'schedule', tone: 'amber' };
  if (/account|warmup/.test(event)) return { icon: 'person', tone: 'pink' };
  if (/brief/.test(event)) return { icon: 'auto_awesome', tone: 'purple' };
  return { icon: 'notifications', tone: 'blue' };
}

/** The creator a manager row is about, from its link (…/creator/<id>, …/market/<id>). */
function creatorIn(link: string): string | null {
  const m = /^noni:\/\/manager\/[0-9a-f-]+\/(?:creator|market)\/([0-9a-f-]{36})/.exec(link);
  return m ? m[1] : null;
}

/** Push copy tidied for a list: no "Click here to …", no "!." joins. */
function clean(s: string): string {
  return s
    .replace(/\s*Click here[^.!]*[.!]?/gi, '')
    .replace(/([!?])\./g, '$1')
    .trim();
}

function lines(n: CompanyNotification): { head: string; sub: string | null } {
  const title = clean(n.title ?? '');
  const body = clean(n.body ?? '');
  if (!title) return { head: body, sub: null };
  if (!body || body === title) return { head: title, sub: null };
  return { head: title, sub: body };
}

function whenLabel(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const mins = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60000));
  if (mins < 1) return 'Now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function Lead({ n, photo }: { n: CompanyNotification; photo: string | null }) {
  const [broken, setBroken] = useState(false);
  const kind = kindOf(n.event);
  const t = tones[kind.tone];
  if (photo && !broken) {
    return (
      <View style={{ width: 44, height: 44 }}>
        <Image source={{ uri: photo }} onError={() => setBroken(true)} style={{ width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.grey1 }} />
        <View style={{ position: 'absolute', right: -3, bottom: -3, width: 22, height: 22, borderRadius: radius.pill, backgroundColor: t.fg, borderWidth: 2, borderColor: color.card, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={kind.icon} size={12} color={color.white} />
        </View>
      </View>
    );
  }
  return (
    <View style={{ width: 44, height: 44, borderRadius: radius.pill, backgroundColor: t.tint, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={kind.icon} size={22} color={t.fg} />
    </View>
  );
}

export function NotificationRowV2({ n, photo, company, onPress }: { n: CompanyNotification; photo: string | null; company: string | null; onPress: () => void }) {
  const unread = n.readAt === null;
  const { head, sub } = lines(n);
  const quiet = [sub, company].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${head}${sub ? `. ${sub}` : ''}. ${whenLabel(n.createdAt)}`}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 4, opacity: pressed ? 0.6 : 1 })}
    >
      <Lead n={n} photo={photo} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, lineHeight: 21, fontWeight: unread ? '700' : '500', color: color.ink }}>
          {head}
        </Text>
        {quiet ? (
          <Text numberOfLines={1} style={[text.meta, { fontSize: 14, marginTop: 2 }]}>
            {quiet}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: '500', color: color.grey4, fontVariant: ['tabular-nums'] }}>{whenLabel(n.createdAt)}</Text>
        <View style={{ width: 9, height: 9, borderRadius: radius.pill, backgroundColor: unread ? color.blue : 'transparent' }} />
      </View>
    </Pressable>
  );
}

/** One notification in full. `onOpen` is there only when it leads somewhere. */
export function NotificationDetail({ n, photo, company, onOpen }: { n: CompanyNotification; photo: string | null; company: string | null; onOpen: (() => void) | null }) {
  const { head, sub } = lines(n);
  return (
    <View style={{ paddingHorizontal: 4, paddingTop: 8, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Lead n={n} photo={photo} />
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '500', color: color.grey4 }}>{[company, whenLabel(n.createdAt)].filter(Boolean).join(' · ')}</Text>
      </View>
      <Text style={{ marginTop: 18, fontSize: 22, lineHeight: 28, fontWeight: '800', letterSpacing: -0.3, color: color.ink }}>{head}</Text>
      {sub ? <Text style={{ marginTop: 8, fontSize: 17, lineHeight: 25, color: color.ink }}>{sub}</Text> : null}
      {onOpen ? (
        <View style={{ flexDirection: 'row', marginTop: 28 }}>
          <Button label="Open" onPress={onOpen} />
        </View>
      ) : null}
    </View>
  );
}

/** Where a row leads, or null when that is only the Home the bell already sits on. */
function leadsTo(n: CompanyNotification, activeCompanyId: string | null): boolean {
  const link = parseDeepLink(n.deepLink);
  if (!link) return false;
  if (n.companyId !== activeCompanyId) return true;
  return !/\/\(tabs\)$/.test(routeForDeepLink(link));
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  const btn = (label: string, to: number, on: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!on} onPress={() => onPage(to)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, opacity: on ? 1 : 0.3 }}>
      <Text style={{ fontSize: 15, fontWeight: '700', color: color.blue }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
      {btn('Newer', page - 1, page > 0)}
      <Text style={{ fontSize: 13, fontWeight: '600', color: color.grey4, fontVariant: ['tabular-nums'] }}>{`${page + 1} of ${pages}`}</Text>
      {btn('Earlier', page + 1, page < pages - 1)}
    </View>
  );
}

/** Tapping a row shows it in full; its Open button closes the sheet, then opens the item (switching company if it is in another). */
export function NotificationsSheet() {
  const { height } = useWindowDimensions();
  const { active, companies, notifications, notificationsOpen, closeNotifications, openNotification, markRead, markAllRead } = useCompany();
  const pending = useRef<CompanyNotification | null>(null);
  const [page, setPage] = useState(0);
  const [reading, setReading] = useState<CompanyNotification | null>(null);
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const several = new Set(notifications.map((n) => n.companyId)).size > 1 || companies.length > 1;

  // As many rows as the sheet holds without scrolling.
  const top = Math.round(height * 0.18);
  const perPage = Math.max(3, Math.floor((height - top - 210) / ROW));
  const pages = Math.max(1, Math.ceil(notifications.length / perPage));
  const shown = notifications.slice(page * perPage, page * perPage + perPage);
  const anyUnread = notifications.some((n) => n.readAt === null);

  useEffect(() => {
    if (!notificationsOpen) {
      setPage(0);
      setReading(null);
    }
  }, [notificationsOpen]);
  useEffect(() => {
    if (page > pages - 1) setPage(pages - 1);
  }, [page, pages]);

  // Photos of the creators on this page, per company.
  const wanted = useMemo(() => {
    const by: Record<string, string[]> = {};
    for (const n of shown) {
      const id = creatorIn(n.deepLink);
      if (id && !(id in photos)) (by[n.companyId] ??= []).push(id);
    }
    return by;
  }, [shown, photos]);
  useEffect(() => {
    const entries = Object.entries(wanted);
    if (!notificationsOpen || entries.length === 0) return;
    let live = true;
    void Promise.all(entries.map(([companyId, ids]) => creatorAvatars(companyId, [...new Set(ids)]).catch(() => ({}) as Record<string, string | null>))).then((maps) => {
      if (live) setPhotos((prev) => Object.assign({}, prev, ...maps));
    });
    return () => {
      live = false;
    };
  }, [wanted, notificationsOpen]);

  const pick = useCallback(
    (n: CompanyNotification) => {
      void markRead(n.id);
      setReading(n);
    },
    [markRead],
  );
  const go = useCallback(
    (n: CompanyNotification) => {
      pending.current = n;
      closeNotifications();
    },
    [closeNotifications],
  );
  const readingId = reading ? creatorIn(reading.deepLink) : null;
  const onClosed = useCallback(() => {
    const next = pending.current;
    pending.current = null;
    if (next) void openNotification(next);
  }, [openNotification]);

  return (
    <Sheet
      visible={notificationsOpen}
      onClose={closeNotifications}
      onClosed={onClosed}
      pinnedTop={top}
      header={
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 14, paddingBottom: 8, paddingHorizontal: 20 }}>
          {reading ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back to notifications" hitSlop={8} onPress={() => setReading(null)} style={{ width: 34, height: 34, marginRight: 10, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="chevron_left" size={22} color={color.ink} />
            </Pressable>
          ) : null}
          <Text style={{ flex: 1, fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: color.ink }}>{reading ? '' : 'Notifications'}</Text>
          {anyUnread && !reading ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Mark all read" hitSlop={8} onPress={() => void markAllRead()} style={{ height: 34, paddingHorizontal: 12, marginRight: 8, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: color.ink }}>Read all</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={closeNotifications} style={{ width: 34, height: 34, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={18} color={color.grey4} />
          </Pressable>
        </View>
      }
    >
      {reading ? (
        <NotificationDetail
          n={reading}
          photo={readingId ? (photos[readingId] ?? null) : null}
          company={several && reading.companyId !== active?.companyId ? reading.companyName : null}
          onOpen={leadsTo(reading, active?.companyId ?? null) ? () => go(reading) : null}
        />
      ) : notifications.length === 0 ? (
        <View style={{ alignItems: 'center', paddingVertical: 48 }}>
          <Text style={[text.row, { color: color.grey4 }]}>Nothing new</Text>
        </View>
      ) : (
        <View>
          {shown.map((n) => {
            const id = creatorIn(n.deepLink);
            return <NotificationRowV2 key={n.id} n={n} photo={id ? (photos[id] ?? null) : null} company={several && n.companyId !== active?.companyId ? n.companyName : null} onPress={() => pick(n)} />;
          })}
          {pages > 1 ? <Pager page={page} pages={pages} onPage={setPage} /> : null}
        </View>
      )}
    </Sheet>
  );
}
