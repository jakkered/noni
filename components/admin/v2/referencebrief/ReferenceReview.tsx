import { useState } from 'react';
import { Text, View } from 'react-native';

import { clipLabel, clipOverlays, clipTexts, type BriefType, type GuidedState } from '../../../../lib/brief-library';
import { LONG_TEXT_SECONDS, longTextPreview } from '../../../../lib/long-text';
import { color, radius, shadow } from '../../../../theme/v2';
import { Button, Icon, Press, Seg } from '../../../v2';
import { ClipFrame } from '../newbrief/ClipFrame';
import { TextOnScreenEditor } from '../newbrief/TextOnScreenEditor';

function Pager({ index, count, label, select }: { index: number; count: number; label: string; select: (index: number) => void }) {
  const arrow = (step: number) => {
    const next = index + step;
    const disabled = next < 0 || next >= count;
    return (
      <Press accessibilityRole="button" accessibilityLabel={step < 0 ? 'Previous' : 'Next'} disabled={disabled}
        onPress={() => select(next)} style={{ height: 44, width: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={step < 0 ? 'chevron_left' : 'chevron_right'} size={25} color={disabled ? color.grey3 : color.blueDeep} />
      </Press>
    );
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      {arrow(-1)}
      <Text style={{ fontSize: 15, fontWeight: '700', color: color.ink }}>{label} {index + 1} of {count}</Text>
      {arrow(1)}
    </View>
  );
}

/** Page long scripts and notes by whole lines in the space left beside the preview. */
function Copy({ body }: { body: string }) {
  const [room, setRoom] = useState(0);
  const [height, setHeight] = useState(0);
  const [page, setPage] = useState(0);
  const line = 23;
  const paged = height > Math.floor(room / line) * line;
  const step = Math.max(line, Math.floor((room - (paged ? 44 : 0)) / line) * line);
  const count = Math.max(1, Math.ceil(height / step));
  const at = Math.min(page, count - 1);
  return (
    <View onLayout={(e) => setRoom(e.nativeEvent.layout.height)} style={{ flex: 1, minHeight: 0 }}>
      <View style={{ height: step, overflow: 'hidden' }}>
        <Text onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          style={{ position: 'absolute', left: 0, right: 0, top: -at * step, fontSize: 16, lineHeight: line, color: color.ink }}>{body}</Text>
      </View>
      {count > 1 ? <Pager index={at} count={count} label="Page" select={setPage} /> : null}
    </View>
  );
}

type Props = {
  g: GuidedState;
  type: BriefType;
  onOpenClip: (id: string) => void;
  onText: (value: string) => void;
};

export function ReferenceReview({ g, type, onOpenClip, onText }: Props) {
  const [pane, setPane] = useState<'clips' | 'caption' | 'notes'>('clips');
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const long = type === 'Long Text';
  const slides = type === 'Slideshow';
  const at = Math.min(index, g.clips.length - 1);
  const clip = g.clips[at];
  if (!clip) return null;
  const screen = clip.doc?.texts.map((t) => t.text).join('\n') || clip.onScreen;
  const preview = long ? [longTextPreview(screen)] : clipTexts(clip);
  const open = () => long ? setEditing(true) : onOpenClip(clip.id);
  const notes = [g.linkNotes, g.notes, ...(g.ai?.warnings ?? [])].filter(Boolean).join('\n\n');
  const caption = [g.caption, g.tags.join(' ')].filter(Boolean).join('\n\n');
  const wide = room.width >= 520;
  const frame = Math.floor(Math.min(wide ? 258 : 184, (room.height * (wide ? 1 : 0.49) * 9) / 16));
  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 850, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 8, gap: 12 }}>
      <Seg options={[
        { key: 'clips' as const, label: long ? 'Text' : slides ? 'Slides' : 'Clips' },
        { key: 'caption' as const, label: 'Caption' },
        { key: 'notes' as const, label: g.ai?.warnings.length ? 'To check' : 'Notes' },
      ]} value={pane} onChange={setPane} />
      <Text numberOfLines={2} style={{ fontSize: 21, lineHeight: 26, fontWeight: '800', color: color.ink }}>{g.title}</Text>
      {pane === 'clips' ? (
        <>
          <View onLayout={(e) => setRoom(e.nativeEvent.layout)} style={{ flex: 1, minHeight: 0, flexDirection: wide ? 'row' : 'column', gap: 12 }}>
            {frame > 0 ? (
              <Press accessibilityRole="button" accessibilityLabel="Edit preview" onPress={open} style={{ alignSelf: 'center' }}>
                <ClipFrame width={frame} height={frame * 16 / 9} radius={14} texts={preview} overlays={clipOverlays(clip)} />
              </Press>
            ) : null}
            <View style={{ flex: 1, minHeight: 0, backgroundColor: color.card, borderRadius: radius.card, padding: 16, gap: 10, ...shadow.card }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: color.ink }}>{long ? 'On screen' : clip.cta ? 'CTA' : clipLabel(at, type)}</Text>
                <Button pill variant="secondary" label="Edit" onPress={open} />
              </View>
              <Copy key={clip.id} body={clip.text || screen} />
            </View>
          </View>
          {g.clips.length > 1 ? <Pager index={at} count={g.clips.length} label={slides ? 'Slide' : 'Clip'} select={setIndex} /> : null}
        </>
      ) : <Copy key={pane} body={pane === 'caption' ? caption || 'No caption' : notes || 'No notes'} />}
      {long && editing ? <TextOnScreenEditor open title={`${LONG_TEXT_SECONDS} seconds`} text={{ ...preview[0], text: screen, w: 84 }} onChange={(t) => onText(t.text)} onDone={() => setEditing(false)} /> : null}
    </View>
  );
}
