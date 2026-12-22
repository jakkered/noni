// Creator Campaigns tab: Explore (every open campaign as one dense list,
// what waits on the creator pinned on top) and My campaigns (Active, Applied,
// Past) so one creator can run several companies from one place. Data comes
// in as props so the dev preview can feed it.
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  EXPLORE_SORTS,
  NO_EXPLORE_QUERY,
  campaignTodo,
  exploreCampaigns,
  exploreQueryLabel,
  feedNiches,
  liveExploreQuery,
  groupCampaigns,
  isFreshListing,
  missingToApply,
  nicheLabel,
  pastLabel,
  monthRangeLabel,
  standing,
  type CampaignKind,
  type CreatorCampaign,
  type CreatorResume,
  type ExploreQuery,
  type FeedListing,
} from '../../lib/marketplace';
import { dayLabel } from '../../lib/agreement-updates';
import { money } from '../../lib/v2-format';
import { color, radius, space, text, type Tone } from '../../theme/v2';
import { Button, Card, Chip, Icon, Press, type IconName, Seg, Sheet, Skeleton, SwipeTabs, UnderlineTabs, useTabBarInset } from '../v2';
import { CampaignRow, RowList, RowListSkeleton } from './creator/CampaignRow';
import { NoCampaigns } from './creator/NoCampaigns';
import { LogoTile } from './creator/LogoTile';
import { Pills } from './parts';
import { markOpened, useOpenedCampaigns } from './creator/opened';
import { CreatorBar } from '../creator/v2/HomeHeader';

export type MarketTab = 'explore' | 'mine';
type MineKey = 'active' | 'applied' | 'past';

export interface CreatorMarketScreenProps {
  listings: FeedListing[] | null;
  resume: CreatorResume | null;
  campaigns: CreatorCampaign[] | null;
  /** Unread messages from companies, by application id: those campaigns carry a dot. */
  messageUnread?: Record<string, number>;
  failed?: boolean;
  refreshing?: boolean;
  initialTab?: MarketTab;
  /** Start with the Explore filter sheet open (dev preview). */
  initialFilterOpen?: boolean;
  /** Start on one of My campaigns' groups (dev preview). */
  initialMine?: MineKey;
  /** Whose opened campaigns to remember on this device; without it they last until the app closes. */
  userId?: string | null;
  onRefresh?: () => void;
  onOpen: (listing: FeedListing) => void;
  /** Active: switch to the company and go Home. Applied or past: show the listing. */
  onOpenCampaign: (campaign: CreatorCampaign) => void;
  /** Show the campaign page of a campaign the creator is in, to read only. */
  onViewCampaign: (campaign: CreatorCampaign) => void;
  /** The day each campaign ends for this creator (YYYY-MM-DD), by company, for the ones they asked to leave. */
  leaving?: Record<string, string>;
  /** Asks the company to leave with the creator's reason; it ends 7 days later. Rejects with a message to show. */
  onAskLeave?: (campaign: CreatorCampaign, reason: string) => Promise<void>;
  /** Takes the request back. Rejects with a message to show. */
  onStay?: (campaign: CreatorCampaign) => Promise<void>;
  onEditProfile: () => void;
  /** Legal details are on file; unknown counts as on file. */
  legalReady?: boolean;
  onLegal?: () => void;
}

const KIND_CHIP: Record<Exclude<CampaignKind, 'active' | 'past'>, { label: string; tone: Tone }> = {
  invited: { label: 'Invited you', tone: 'purple' },
  offered: { label: 'Sign to start', tone: 'green' },
  applied: { label: 'Applied', tone: 'amber' },
};

/** A few spots left is worth a chip; plenty is not. */
function spotsBoost(l: FeedListing): { label: string; tone: Tone } | null {
  if (l.spots === null || l.spots_left === null) return null;
  if (l.spots_left === 0) return { label: 'Full', tone: 'grey' };
  return l.spots_left <= 10 ? { label: `${l.spots_left} left`, tone: 'green' } : null;
}

export function CreatorMarketScreen({
  listings,
  resume,
  campaigns,
  messageUnread,
  failed,
  refreshing = false,
  initialTab,
  initialFilterOpen = false,
  initialMine,
  userId,
  onRefresh,
  onOpen,
  onOpenCampaign,
  onViewCampaign,
  leaving,
  onAskLeave,
  onStay,
  onEditProfile,
  legalReady = true,
  onLegal,
}: CreatorMarketScreenProps) {
  const insets = useSafeAreaInsets();
  const barInset = useTabBarInset();
  const groups = useMemo(() => groupCampaigns(campaigns ?? []), [campaigns]);
  const [tab, setTab] = useState<MarketTab>(initialTab ?? 'explore');
  const [picked, setPicked] = useState<ExploreQuery>(NO_EXPLORE_QUERY);
  const [filterOpen, setFilterOpen] = useState(initialFilterOpen);
  const [mine, setMine] = useState<MineKey>(initialMine ?? 'active');
  const [menu, setMenu] = useState<CreatorCampaign | null>(null);
  const seen = useOpenedCampaigns(userId);

  // One filter pill: the niches that have an open campaign right now, and the sort. Best fit first by default.
  const niches = useMemo(() => feedNiches(listings ?? []), [listings]);
  const query = useMemo(() => liveExploreQuery(picked, niches), [picked, niches]);
  const { pinned, list, fit } = useMemo(() => exploreCampaigns(listings ?? [], resume, query), [listings, resume, query]);
  const pill = exploreQueryLabel(query);
  const filtered = pill.label !== 'Filter' || pill.count > 0;
  // The company's colour for rows that only know the company (My campaigns).
  const brandOf = useMemo(() => new Map((listings ?? []).map((l) => [l.company_id, l.brand_color] as const)), [listings]);

  // What stands between this creator and Apply, one thing at a time.
  const todo: { label: string; icon: IconName; onPress: () => void } | null =
    missingToApply(resume).length > 0
      ? { label: 'Finish your profile', icon: 'edit', onPress: onEditProfile }
      : !legalReady && onLegal
        ? { label: 'Add legal details', icon: 'badge', onPress: onLegal }
        : null;
  const mineCount = groups.active.length + groups.applied.length;
  const open = (l: FeedListing) => {
    void markOpened(userId, l.id);
    onOpen(l);
  };

  // Under the name: what a month pays. One thing on the right: where the creator stands, Full, the fit, or with no fit to show, the spots left.
  const exploreRow = (l: FeedListing, i: number) => {
    const boost = l.application_status === null ? spotsBoost(l) : null;
    const full = boost !== null && l.spots_left === 0;
    const score = full ? undefined : fit.get(l.id);
    const state = standing(l);
    const month = monthRangeLabel(l);
    return (
    <CampaignRow
      key={l.id}
      index={i}
      name={l.company_name}
      logoPath={l.logo_path}
      brandColor={l.brand_color}
      companyId={l.company_id}
      state={state}
      boost={score === undefined ? boost : null}
      fit={score}
      pay={month}
      fresh={seen !== null && isFreshListing(l, seen)}
      onPress={() => open(l)}
      accessibilityLabel={`${l.company_name}, ${month} a month${state ? `, ${state.label}` : score !== undefined ? `, ${score}% fit` : ''}`}
    />
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <CreatorBar />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: space.screen, paddingBottom: barInset }}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} /> : undefined}
      >
        <UnderlineTabs
          items={[
            { key: 'explore', label: 'Explore' },
            { key: 'mine', label: 'My campaigns', count: mineCount || undefined },
          ]}
          value={tab}
          onChange={setTab}
          style={{ marginBottom: 14 }}
        />

        <SwipeTabs keys={['explore', 'mine'] as const} value={tab} onChange={setTab}>
        {tab === 'explore' ? (
          <>
            {listings === null ? (
              failed ? (
                <LoadFailed onRetry={onRefresh} />
              ) : (
                <>
                  <Skeleton h={32} w={88} r={radius.pill} style={{ marginBottom: 12 }} />
                  <RowListSkeleton rows={7} />
                </>
              )
            ) : (
              <>
                <Press
                  onPress={() => setFilterOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={filtered ? `Filter, ${pill.count > 0 ? `${pill.count} picked` : pill.label}` : 'Filter'}
                  hitSlop={6}
                  style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingLeft: 10, paddingRight: 12, borderRadius: radius.pill, backgroundColor: filtered ? color.blueTint : color.card, marginBottom: 12 }}
                >
                  <Icon name="tune" size={16} color={filtered ? color.blueDeep : color.grey4} />
                  <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: filtered ? color.blueDeep : color.ink }}>{pill.label}</Text>
                  {pill.count > 0 ? <Text style={{ fontSize: 14, fontWeight: '700', color: color.blueDeep, fontVariant: ['tabular-nums'] }}>{pill.count}</Text> : null}
                </Press>

                {todo ? (
                  <Press
                    onPress={todo.onPress}
                    accessibilityRole="button"
                    accessibilityLabel={todo.label}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingLeft: 14, paddingRight: 8, borderRadius: radius.option, backgroundColor: color.amberTint, marginBottom: space.cardGap }}
                  >
                    <Icon name={todo.icon} size={18} color={color.amber} />
                    <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, fontWeight: '700', color: color.amber }}>{todo.label}</Text>
                    <Icon name="chevron_right" size={22} color={color.amber} />
                  </Press>
                ) : null}

                {pinned.length > 0 ? <RowList>{pinned.map(exploreRow)}</RowList> : null}

                {list.length > 0 ? (
                  <RowList key={`${query.sort}-${query.niches.join()}`}>{list.map(exploreRow)}</RowList>
                ) : query.niches.length === 0 ? (
                  <View style={{ paddingTop: 40 }}>
                    <NoCampaigns />
                  </View>
                ) : (
                  <Nothing title="Nothing here yet" action={{ label: 'Show all', onPress: () => setPicked(NO_EXPLORE_QUERY) }} />
                )}
              </>
            )}
          </>
        ) : (
          <>
            <Seg
              options={[
                { key: 'active', label: 'Active', count: groups.active.length, tone: 'green' },
                { key: 'applied', label: 'Applied', count: groups.applied.length, tone: 'amber' },
                { key: 'past', label: 'Past', count: groups.past.length },
              ]}
              value={mine}
              onChange={setMine}
              style={{ marginBottom: 14 }}
            />

            {campaigns === null ? (
              failed ? (
                <LoadFailed onRetry={onRefresh} />
              ) : mine === 'active' ? (
                <>
                  <Skeleton h={148} />
                  <Skeleton h={148} />
                </>
              ) : (
                <RowListSkeleton rows={3} />
              )
            ) : groups[mine].length === 0 ? (
              <Nothing
                title={mine === 'active' ? 'No active campaigns' : mine === 'applied' ? 'No applications' : 'No past campaigns'}
                action={mine !== 'past' ? { label: 'Explore', onPress: () => setTab('explore') } : undefined}
              />
            ) : mine === 'active' ? (
              groups.active.map((c, i) => (
                <ActiveCard key={c.company_id} c={c} index={i} brandColor={brandOf.get(c.company_id)} onPress={() => onOpenCampaign(c)} leavingOn={leaving?.[c.company_id]} onMore={() => setMenu(c)} />
              ))
            ) : (
              <RowList key={mine}>
                {groups[mine].map((c, i) => {
                  const unread = !!c.application_id && (messageUnread?.[c.application_id] ?? 0) > 0;
                  const chip = c.kind === 'invited' || c.kind === 'offered' || c.kind === 'applied' ? KIND_CHIP[c.kind] : { label: pastLabel(c.application_status), tone: 'grey' as const };
                  const quote = c.kind === 'invited' && c.invite_message ? `“${c.invite_message}”` : null;
                  const earned = c.kind === 'past' && (c.earned_total_cents > 0 || c.posted > 0) ? `${money(c.earned_total_cents)} earned · ${c.posted} posted` : null;
                  return (
                    <CampaignRow
                      key={`${c.kind}-${c.company_id}-${c.application_id ?? ''}`}
                      index={i}
                      name={c.company_name}
                      logoPath={c.logo_path}
                      brandColor={brandOf.get(c.company_id)}
                      companyId={c.company_id}
                      line={quote ?? earned ?? (c.title && c.title !== c.company_name ? c.title : null)}
                      lineInk={quote !== null}
                      state={chip}
                      unread={unread}
                      onPress={c.listing_id ? () => onOpenCampaign(c) : undefined}
                      accessibilityLabel={`${c.company_name}, ${chip.label}${unread ? ', unread messages' : ''}`}
                    />
                  );
                })}
              </RowList>
            )}
          </>
        )}
        </SwipeTabs>
      </ScrollView>

      <ExploreFilterSheet open={filterOpen} query={query} niches={niches} onApply={setPicked} onClose={() => setFilterOpen(false)} />
      <CampaignSheet campaign={menu} onClose={() => setMenu(null)} onOpen={onOpenCampaign} onView={onViewCampaign} leavingOn={menu ? leaving?.[menu.company_id] : undefined} onAskLeave={menu?.kind === 'active' ? onAskLeave : undefined} onStay={onStay} />
    </View>
  );
}

/** Explore's one filter: how to sort, and which niches to show. Nothing changes until Done. */
function ExploreFilterSheet({ open, query, niches, onApply, onClose }: { open: boolean; query: ExploreQuery; niches: string[]; onApply: (q: ExploreQuery) => void; onClose: () => void }) {
  const [q, setQ] = useState(query);
  // Each opening starts from what is in force, not from an abandoned edit.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQ(query);
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filter"
      footer={
        <>
          <Button label="Clear" variant="quiet" onPress={() => setQ(NO_EXPLORE_QUERY)} />
          <Button
            label="Done"
            onPress={() => {
              onApply(q);
              onClose();
            }}
          />
        </>
      }
    >
      <Text style={[text.row, { marginBottom: 10 }]}>Sort</Text>
      <Pills onWhite options={EXPLORE_SORTS} value={[q.sort]} onToggle={(sort) => setQ((c) => ({ ...c, sort }))} style={{ marginBottom: 20 }} />
      {niches.length > 0 ? (
        <>
          <Text style={[text.row, { marginBottom: 10 }]}>Niche</Text>
          <Pills onWhite options={niches.map((n) => ({ key: n, label: nicheLabel(n) }))} value={q.niches} onToggle={(n) => setQ((c) => ({ ...c, niches: c.niches.includes(n) ? c.niches.filter((x) => x !== n) : [...c.niches, n] }))} style={{ marginBottom: 4 }} />
        </>
      ) : null}
    </Sheet>
  );
}

/** An empty list: one short title and, when there is somewhere to go, one button. */
function Nothing({ title, action }: { title: string; action?: { label: string; onPress: () => void } }) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={{ alignItems: 'center', paddingTop: 40, gap: 16 }}>
      <Text style={[text.card, { textAlign: 'center' }]}>{title}</Text>
      {action ? <Button pill label={action.label} onPress={action.onPress} /> : null}
    </Animated.View>
  );
}

function LoadFailed({ onRetry }: { onRetry?: () => void }) {
  return (
    <View style={{ alignItems: 'center', paddingTop: 40, gap: 16 }}>
      <Text style={[text.card, { textAlign: 'center' }]}>Could not load</Text>
      {onRetry ? <Button pill icon="refresh" label="Try again" onPress={onRetry} /> : null}
    </View>
  );
}

function ActiveCard({ c, index, brandColor, leavingOn, onPress, onMore }: { c: CreatorCampaign; index: number; brandColor?: string | null; leavingOn?: string; onPress: () => void; onMore?: () => void }) {
  const todo = campaignTodo(c);
  return (
    <Animated.View entering={FadeIn.delay(index * 40).duration(220)}>
      <Card onPress={onPress} accessibilityLabel={`Open ${c.company_name}`} pad={14}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: onMore ? 36 : 0 }}>
          <LogoTile name={c.company_name} logoPath={c.logo_path} brandColor={brandColor} companyId={c.company_id} size={48} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={text.row}>{c.company_name}</Text>
            {c.title && c.title !== c.company_name ? <Text numberOfLines={1} style={[text.meta, { fontSize: 14 }]}>{c.title}</Text> : null}
          </View>
        </View>

        <View style={{ flexDirection: 'row', marginTop: 14 }}>
          <Stat value={money(c.earned_month_cents)} label="this month" green />
          <Stat value={String(c.posted)} label="posted" />
          <Stat value={String(c.in_review)} label="in review" />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          {leavingOn ? <Chip small label={`Leaving ${dayLabel(leavingOn)}`} tone="amber" /> : null}
          {todo.length > 0 ? todo.map((t) => <Chip key={t.label} small label={t.label} tone={t.tone} />) : leavingOn ? null : <Chip small label="Caught up" tone="grey" />}
        </View>
      </Card>
      {onMore ? <Press
        accessibilityRole="button"
        accessibilityLabel={`More for ${c.company_name}`}
        onPress={onMore}
        hitSlop={8}
        style={{ position: 'absolute', top: 20, right: 8, width: 36, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="more_horiz" size={22} color={color.grey4} />
      </Press> : null}
    </Animated.View>
  );
}

function Stat({ value, label, green }: { value: string; label: string; green?: boolean }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ fontSize: 20, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2, color: green ? color.green : color.ink, fontVariant: ['tabular-nums'] }}>{value}</Text>
      <Text numberOfLines={1} style={[text.meta, { fontSize: 12, lineHeight: 16 }]}>{label}</Text>
    </View>
  );
}

/** The card's menu: read the campaign page, or ask to leave. A signed agreement ends 7 days after asking, so there is no leaving on the spot. */
function CampaignSheet({
  campaign,
  leavingOn,
  onClose,
  onOpen,
  onView,
  onAskLeave,
  onStay,
}: {
  campaign: CreatorCampaign | null;
  leavingOn?: string;
  onClose: () => void;
  onOpen: (c: CreatorCampaign) => void;
  onView: (c: CreatorCampaign) => void;
  onAskLeave?: (c: CreatorCampaign, reason: string) => Promise<void>;
  onStay?: (c: CreatorCampaign) => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setAsking(false);
    setWhy('');
    setError(null);
    onClose();
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const problem = error ? <Text style={[text.body, { color: color.pink, marginTop: 8 }]}>{error}</Text> : null;
  // One question, like Apply: why. The button says when it ends.
  if (campaign && asking && onAskLeave) {
    return (
      <Sheet
        open
        onClose={close}
        title="Why leave?"
        footer={<Button variant="amber" label={busy ? 'Asking' : 'Leave in 7 days'} disabled={busy || why.trim().length < 2} onPress={() => void run(() => onAskLeave(campaign, why.trim()))} />}
      >
        <TextInput
          value={why}
          onChangeText={(v) => setWhy(v.slice(0, 600))}
          autoFocus
          multiline
          placeholder={`Tell ${campaign.company_name} why`}
          placeholderTextColor={color.grey3}
          accessibilityLabel={`Why you are leaving ${campaign.company_name}`}
          style={{ minHeight: 132, padding: 0, margin: 0, fontSize: 18, lineHeight: 26, color: color.ink, textAlignVertical: 'top' }}
        />
        {problem}
      </Sheet>
    );
  }
  return (
    <Sheet open={campaign !== null} onClose={close} title={campaign ? (leavingOn ? `Leaving ${dayLabel(leavingOn)}` : campaign.company_name) : undefined}>
      {campaign ? (
        <View style={{ gap: 10 }}>
          {!campaign.is_active ? <Button block label="Open" onPress={() => (close(), onOpen(campaign))} /> : null}
          {campaign.listing_id ? <Button block label="View company" variant={campaign.is_active ? 'secondary' : 'quiet'} onPress={() => (close(), onView(campaign))} /> : null}
          {leavingOn ? (
            onStay ? <Button block label={busy ? 'Saving' : 'Stay'} variant="quiet" disabled={busy} onPress={() => void run(() => onStay(campaign))} /> : null
          ) : onAskLeave ? (
            <Button block label="Ask to leave" variant="quiet" onPress={() => setAsking(true)} />
          ) : null}
          {problem}
        </View>
      ) : null}
    </Sheet>
  );
}
