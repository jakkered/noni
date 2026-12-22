// The company's five reference videos, given once while a manager sets up:
// five cards, one video each, and a Paste button on the right. A pasted link
// to any TikTok or Instagram video (the company's own or not) saves at once
// and shows its cover. They are the campaign's first Winning formats, so a
// creator's Home has something to copy from the first day. On an iPhone the
// button is the system's own paste control: one tap, and no "Allow paste?".
import * as Clipboard from 'expo-clipboard';
import { Platform, Text, View } from 'react-native';

import { REFERENCE_VIDEOS } from '../../../../lib/inspiration';
import { color, radius, shadow, tone as tones, type Tone } from '../../../../theme/v2';
import { VideoTile } from '../../../creator/v2/profile/VideoTile';
import { Button, Icon, Press, Screen, Skeleton } from '../../../v2';
import { CountChip, Progress } from './ManagerSetup';

const SYSTEM_PASTE = Platform.OS === 'ios' && Clipboard.isPasteButtonAvailable;
const TILE_W = 48;
const TILE_H = 56;
const TONES: Tone[] = ['blue', 'purple', 'pink', 'amber', 'green'];

export interface ReferenceVideosProps {
  /** The links so far, in order. Null while loading. */
  links: string[] | null;
  /** The place a pasted link is being checked and saved for. */
  working?: number | null;
  /** What Paste brought over for a place; empty when nothing was copied. */
  onPaste: (at: number, text: string) => void;
  onRemove: (at: number) => void;
  onOpen: (url: string) => void;
  onDone: () => void;
  onBack: () => void;
}

/** "TikTok" and "@name", or "Instagram" and what kind of post it is. */
function about(url: string): { app: string; detail: string } {
  if (/instagram\.com/i.test(url)) return { app: 'Instagram', detail: /\/p\//i.test(url) ? 'Post' : 'Reel' };
  const who = /tiktok\.com\/@([A-Za-z0-9._]+)/i.exec(url)?.[1];
  return { app: 'TikTok', detail: who ? `@${who}` : 'Video' };
}

function PasteButton({ label, onPaste }: { label: string; onPaste: (text: string) => void }) {
  if (SYSTEM_PASTE) {
    return (
      <Clipboard.ClipboardPasteButton
        accessibilityLabel={label}
        acceptedContentTypes={['plain-text', 'url']}
        backgroundColor={color.blue}
        foregroundColor={color.white}
        cornerStyle="capsule"
        displayMode="iconAndLabel"
        onPress={(data) => onPaste(data.type === 'text' ? data.text.trim() : '')}
        style={{ width: 104, height: 42 }}
      />
    );
  }
  const read = () =>
    void Clipboard.getStringAsync()
      .then((t) => onPaste(t.trim()))
      .catch(() => onPaste(''));
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={read} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, width: 104, height: 42, borderRadius: radius.pill, backgroundColor: color.blue }}>
      <Icon name="content_paste" size={17} color={color.white} />
      <Text style={{ fontSize: 15, fontWeight: '700', color: color.white }}>Paste</Text>
    </Press>
  );
}

export function ReferenceVideos({ links, working = null, onPaste, onRemove, onOpen, onDone, onBack }: ReferenceVideosProps) {
  const have = links?.length ?? 0;
  const full = have >= REFERENCE_VIDEOS;
  return (
    <Screen back={onBack} footer={<Button label="Done" disabled={!full} onPress={onDone} />}>
      <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 8 }}>
          <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.6, color: color.ink }}>Reference videos</Text>
          {links ? <CountChip done={have} total={REFERENCE_VIDEOS} /> : null}
        </View>
        {links === null ? (
          <View style={{ flex: 1, minHeight: 0, marginTop: 20, gap: 10, paddingBottom: 10 }}>
            {Array.from({ length: REFERENCE_VIDEOS }, (_, i) => (
              <Skeleton key={i} h={88} style={{ flexShrink: 1 }} />
            ))}
          </View>
        ) : (
          <>
            <Progress share={have / REFERENCE_VIDEOS} />
            {Array.from({ length: REFERENCE_VIDEOS }, (_, i) => {
              const url = links[i];
              const t = tones[TONES[i % TONES.length]];
              // The next empty place is the one that takes a paste; the ones after it wait their turn.
              const next = !url && i === have;
              const busy = working === i;
              const a = url ? about(url) : null;
              return (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, height: 88, flexShrink: 1, paddingLeft: 12, paddingRight: 14, marginBottom: 10, borderRadius: 22, backgroundColor: color.card, ...shadow.card }}>
                  {url ? (
                    <View style={{ width: TILE_W, height: TILE_H, flexDirection: 'row' }}>
                      <VideoTile url={url} ratio={TILE_W / TILE_H} onPress={() => onOpen(url)} />
                    </View>
                  ) : (
                    <View style={{ width: TILE_W, height: TILE_H, borderRadius: 14, backgroundColor: next ? t.tint : color.grey1, alignItems: 'center', justifyContent: 'center' }}>
                      <Text allowFontScaling={false} style={{ fontSize: 22, lineHeight: 28, fontWeight: '800', color: next ? t.fg : color.grey3 }}>{i + 1}</Text>
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.2, color: url || next ? color.ink : color.grey3 }}>
                      {a ? a.app : `Video ${i + 1}`}
                    </Text>
                    <Text numberOfLines={1} style={{ marginTop: 1, fontSize: 14, lineHeight: 19, fontWeight: '500', color: url || next ? color.grey4 : color.grey3 }}>
                      {busy ? 'Adding' : a ? a.detail : 'TikTok or Instagram'}
                    </Text>
                  </View>
                  {url ? (
                    <Press accessibilityRole="button" accessibilityLabel={`Remove video ${i + 1}`} onPress={() => onRemove(i)} hitSlop={8} style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="close" size={18} color={color.grey4} />
                    </Press>
                  ) : next && !busy ? (
                    <PasteButton label={`Paste link for video ${i + 1}`} onPaste={(text) => onPaste(i, text)} />
                  ) : null}
                </View>
              );
            })}
          </>
        )}
      </View>
    </Screen>
  );
}
