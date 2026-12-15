// Accounts (Settings): one card per campaign with the TikTok and Instagram
// linked for it. Each campaign has its own accounts. A row that is not linked
// has a Connect button; a linked row says Change and opens a sheet to do it.
// The page never scrolls: more campaigns than fit become pages to swipe.
// Takes its data as props so the dev preview renders it with no session.
import { useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatHandle, type SocialAccountInfo } from '../../../../lib/social-accounts';
import { color, radius, shadow, space, text } from '../../../../theme/v2';
import { CompanyMark } from '../../../shared/CompanyMark';
import { Button, Chip, Icon, Press, Screen, Sheet, Skeleton } from '../../../v2';
import { LoadError } from '../LoadError';
import { AccountPhoto } from '../setup/AccountPhoto';

export type AccountPlatform = 'tiktok' | 'instagram';

export const PLATFORM_LABEL: Record<AccountPlatform, string> = { tiktok: 'TikTok', instagram: 'Instagram' };

const PLATFORMS: AccountPlatform[] = ['tiktok', 'instagram'];

export type CampaignAccounts = {
  id: string;
  name: string;
  logoPath: string | null;
  tiktok: SocialAccountInfo;
  instagram: SocialAccountInfo;
  /** The manager sent this campaign's accounts back. */
  sentBack: boolean;
};

export interface AccountsViewProps {
  /** null while it loads. */
  campaigns: CampaignAccounts[] | null;
  failed?: boolean;
  onRetry?: () => void;
  /** The link page that is open now. */
  busy?: { companyId: string; platform: AccountPlatform } | null;
  /** Linked a moment ago: its row says so. */
  cheer?: { companyId: string; platform: AccountPlatform } | null;
  /** Opens the link page for one account of one campaign: a first link, a reconnect or a change. */
  onConnect: (companyId: string, platform: AccountPlatform) => void;
  /** Opens the campaign's accounts where the manager sent them back. */
  onFix: (companyId: string) => void;
  onBack?: () => void;
}

const HEAD_H = 64;
const ROW_H = 76;
const CARD_H = HEAD_H + ROW_H * 2;
const GAP = space.cardGap;
const DOTS_H = 28;

function AccountRow({ platform, info, busy, cheer, last, onConnect, onOpen }: { platform: AccountPlatform; info: SocialAccountInfo; busy: boolean; cheer: boolean; last: boolean; onConnect: () => void; onOpen: () => void }) {
  const label = PLATFORM_LABEL[platform];
  const name = info.displayName ?? info.atName ?? info.handle;
  const at = info.atName ? formatHandle(info.atName) : null;
  // The @name under the profile's name; the platform when the two are the same.
  const sub = cheer ? `${label} connected!` : at && info.atName !== name?.replace(/^@/, '') ? at : label;
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 16, height: ROW_H, paddingHorizontal: 16, borderBottomWidth: last ? 0 : 1, borderBottomColor: color.grey1 };
  const body = (
    <>
      <AccountPhoto platform={platform} avatar={info.connected ? (info.avatar ?? null) : null} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.2, color: color.ink }}>
          {info.connected && name ? name : label}
        </Text>
        {info.connected ? (
          <Text numberOfLines={1} style={{ marginTop: 1, fontSize: 14, fontWeight: cheer ? '700' : '500', color: cheer ? color.green : color.grey4 }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {info.connected ? <Text style={{ fontSize: 16, fontWeight: '700', color: info.expired ? color.amber : color.blueDeep }}>{busy ? 'Opening' : info.expired ? 'Reconnect' : 'Change'}</Text> : <Button pill label={busy ? 'Connecting' : 'Connect'} onPress={onConnect} />}
    </>
  );
  return info.connected ? (
    <Press accessibilityRole="button" accessibilityLabel={`${label}, ${name ?? 'connected'}`} onPress={onOpen} style={style}>
      {body}
    </Press>
  ) : (
    <View style={style}>{body}</View>
  );
}

export function AccountsView({ campaigns, failed = false, onRetry, busy = null, cheer = null, onConnect, onFix, onBack }: AccountsViewProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [areaH, setAreaH] = useState(0);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<{ companyId: string; platform: AccountPlatform } | null>(null);

  const list = campaigns ?? [];
  // As many whole cards as the screen holds; the rest are further pages.
  const fits = Math.max(1, Math.floor((areaH + GAP) / (CARD_H + GAP)));
  const perPage = list.length > fits ? Math.max(1, Math.floor((areaH - DOTS_H + GAP) / (CARD_H + GAP))) : fits;
  const pages: CampaignAccounts[][] = [];
  for (let i = 0; i < list.length; i += perPage) pages.push(list.slice(i, i + perPage));

  const opened = open ? list.find((c) => c.id === open.companyId) : undefined;
  const openedInfo = open && opened ? opened[open.platform] : null;
  const openedLabel = open ? PLATFORM_LABEL[open.platform] : '';

  const card = (c: CampaignAccounts) => (
    <View key={c.id} style={{ height: CARD_H, marginBottom: GAP, borderRadius: radius.card, backgroundColor: color.card, overflow: 'hidden', ...shadow.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: HEAD_H, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: color.grey1 }}>
        <CompanyMark companyId={c.id} name={c.name} logoPath={c.logoPath} size={36} />
        <Text numberOfLines={1} style={[text.row, { flex: 1, fontWeight: '700' }]}>
          {c.name}
        </Text>
        {c.sentBack ? (
          <Press accessibilityRole="button" accessibilityLabel={`${c.name}, changes needed`} onPress={() => onFix(c.id)} hitSlop={8}>
            <Chip small tone="amber" label="Changes needed" style={{ alignSelf: 'center' }} />
          </Press>
        ) : null}
      </View>
      {PLATFORMS.map((p, i) => (
        <AccountRow
          key={p}
          platform={p}
          info={c[p]}
          busy={busy?.companyId === c.id && busy.platform === p}
          cheer={cheer?.companyId === c.id && cheer.platform === p}
          last={i === PLATFORMS.length - 1}
          onConnect={() => onConnect(c.id, p)}
          onOpen={() => setOpen({ companyId: c.id, platform: p })}
        />
      ))}
    </View>
  );

  return (
    <>
      <Screen back={onBack ?? true} title="Accounts">
        <View style={{ flex: 1, paddingTop: space[2], paddingBottom: insets.bottom + space[2] }} onLayout={(e) => setAreaH(e.nativeEvent.layout.height - space[2] - insets.bottom - space[2])}>
          {campaigns === null && failed ? (
            <View style={{ paddingHorizontal: space[4] }}>
              <LoadError title="Could not load your accounts" onRetry={() => onRetry?.()} />
            </View>
          ) : campaigns === null ? (
            <View style={{ paddingHorizontal: space[4] }}>
              <Skeleton h={CARD_H} />
            </View>
          ) : list.length === 0 ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: space[6] }}>
              <View style={{ width: 64, height: 64, borderRadius: radius.pill, backgroundColor: color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="link" size={30} color={color.blueDeep} />
              </View>
              <Text style={[text.card, { textAlign: 'center' }]}>No campaigns yet</Text>
            </View>
          ) : areaH === 0 ? null : pages.length === 1 ? (
            <Animated.View entering={FadeIn.duration(220)} style={{ paddingHorizontal: space[4] }}>
              {pages[0].map(card)}
            </Animated.View>
          ) : (
            <Animated.View entering={FadeIn.duration(220)} style={{ flex: 1 }}>
              <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} style={{ flex: 1 }} onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))} scrollEventThrottle={16}>
                {pages.map((items, i) => (
                  <View key={i} style={{ width, paddingHorizontal: space[4] }}>
                    {items.map(card)}
                  </View>
                ))}
              </ScrollView>
              <View accessibilityLabel={`Page ${page + 1} of ${pages.length}`} style={{ height: DOTS_H, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                {pages.map((_, i) => (
                  <View key={i} style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: i === page ? color.ink : color.grey2 }} />
                ))}
              </View>
            </Animated.View>
          )}
        </View>
      </Screen>

      <Sheet
        open={open !== null && !!openedInfo}
        onClose={() => setOpen(null)}
        title={`Change ${openedLabel}`}
        footer={
          <Button
            label={`Change ${openedLabel}`}
            onPress={() => {
              const o = open;
              setOpen(null);
              if (o) onConnect(o.companyId, o.platform);
            }}
          />
        }
      >
        {open && opened && openedInfo ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 8 }}>
            <AccountPhoto platform={open.platform} avatar={openedInfo.avatar ?? null} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.2, color: color.ink }}>
                {openedInfo.displayName ?? openedInfo.atName ?? openedInfo.handle ?? openedLabel}
              </Text>
              <Text numberOfLines={1} style={{ marginTop: 1, fontSize: 14, fontWeight: '500', color: color.grey4 }}>
                {openedInfo.atName ? formatHandle(openedInfo.atName) : opened.name}
              </Text>
            </View>
          </View>
        ) : null}
        <Text style={[text.body, { color: color.grey4 }]}>It is unlinked, then you log in to the right one.</Text>
      </Sheet>
    </>
  );
}
