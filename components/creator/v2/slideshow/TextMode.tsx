/* eslint-disable react-hooks/refs -- gesture closures read refs when they fire, never during render */
// Typing on a slide. The slide dims, the words sit in the middle of what is
// left above the keyboard at the size and width the slide shows them, and the
// tools ride on the keyboard: fonts or colours in a row, then font, colour,
// align and style. The slider on the right sets the size. Highlight words to
// colour only them. The letters are drawn by the same block the slide uses;
// the field over them is see-through, so what is typed already looks final.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import type { StText, StTextStyle } from '../../../../lib/brief-library';
import { useKeyboardHeight } from '../../../../lib/keyboard';
import { ST_FONT_FACES, stRender } from '../../../../lib/st-text';
import { editor } from '../../../../theme/v2';
import { Icon, Press, type IconName } from '../../../v2';
import { StTextBlock } from '../../../v2/StTextView';

const SWATCH: readonly string[] = editor.swatch;
const STYLES: StTextStyle[] = ['outline', 'inv-bg', 'bg', 'none'];
const STYLE_ICON: Record<string, IconName> = { none: 'title', 'inv-bg': 'format_color_fill', bg: 'invert_colors', outline: 'border_color', 'inv-outline': 'border_color' };
const ALIGNS = ['center', 'left', 'right'] as const;
export const MIN_SIZE = 12;
export const MAX_SIZE = 56;
/** The two tool rows and their padding. */
const TOOLS = 112;
/** Room kept for the keyboard before it reports its height, so the words do not shift when it lands. */
const KEYBOARD_GUESS = Platform.OS === 'web' ? 0 : 336;

type Range = { start: number; end: number };

function withSpan(x: StText, r: Range, color: string): StText {
  const keep = (x.spans || []).flatMap((s) => {
    if (s.end <= r.start || s.start >= r.end) return [s];
    const parts: StText['spans'] = [];
    if (s.start < r.start) parts.push({ ...s, end: r.start });
    if (s.end > r.end) parts.push({ ...s, start: r.end });
    return parts;
  });
  return { ...x, spans: keep.concat([{ start: r.start, end: r.end, color, style: 'none' }]) };
}

const WHEEL = ['#FE2C55', '#FF8A00', '#FFD60A', '#2BBF7A', '#1BA6EE', '#7E3BFF'];

/** The colour tool: a wheel, the way every story editor draws it. */
function Wheel({ size }: { size: number }) {
  const r = size / 2;
  const at = (i: number) => {
    const a = (i / WHEEL.length) * Math.PI * 2 - Math.PI / 2;
    return `${r + r * Math.cos(a)} ${r + r * Math.sin(a)}`;
  };
  return (
    <View style={{ width: size + 4, height: size + 4, borderRadius: 999, borderWidth: 2, borderColor: editor.white, overflow: 'hidden' }}>
      <Svg width={size} height={size}>
        {WHEEL.map((c, i) => (
          <Path key={c} d={`M ${r} ${r} L ${at(i)} A ${r} ${r} 0 0 1 ${at(i + 1)} Z`} fill={c} />
        ))}
      </Svg>
    </View>
  );
}

export function TextMode({ t, frameW, onChange, onDone }: { t: StText; frameW: number; onChange: (next: StText) => void; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const [row, setRow] = useState<'font' | 'color'>('font');
  const [range, setRange] = useState<Range | null>(null);
  const hasRange = !!(range && range.end > range.start && range.end <= t.text.length);

  // The tap that opened this is still lifting when the backdrop appears; it must not also close it.
  const armed = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      armed.current = true;
    }, 350);
    // autoFocus can miss on a view that has only just mounted.
    const focus = setTimeout(() => inputRef.current?.focus(), 80);
    return () => {
      clearTimeout(timer);
      clearTimeout(focus);
    };
  }, []);

  const below = Math.max(keyboard, KEYBOARD_GUESS) + TOOLS;
  const top = insets.top + 52;
  // A long text can be taller than what is left above the keyboard. It is drawn smaller while it is typed, letters and
  // box together so every line breaks where it did, and its size on the post does not change.
  const { height: winH } = useWindowDimensions();
  const room = Math.max(80, winH - top - below);
  const [tall, setTall] = useState(0);
  const fit = tall > room ? room / tall : 1;
  const scale = (frameW / 300) * fit;
  const mw = ((t.w || 70) / 100) * frameW * fit;
  const r = stRender(t, scale);
  // Long Text can open under the smallest size the slider offers: it starts from there instead of jumping up.
  const [least] = useState(() => Math.min(MIN_SIZE, t.size || MIN_SIZE));

  const pickColor = (c: string) => onChange(hasRange && range ? withSpan(t, range, c) : { ...t, color: c });
  const tool = (label: string, on: boolean, onPress: () => void, child: React.ReactNode) => (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ flex: 1, height: 44, borderRadius: 14, backgroundColor: on ? editor.w16 : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {child}
    </Press>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable accessibilityLabel="Done" onPress={() => (armed.current ? onDone() : undefined)} style={[StyleSheet.absoluteFill, { backgroundColor: editor.k60 }]} />

      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top, bottom: below, alignItems: 'center', justifyContent: 'center' }}>
        <View onLayout={(e) => {
          const full = e.nativeEvent.layout.height / fit;
          if (Math.abs(full - tall) > 4) setTall(full);
        }}>
        <StTextBlock
          x={t}
          scale={scale}
          width={mw}
          input={
            <TextInput
              ref={inputRef}
              autoFocus
              multiline
              scrollEnabled={false}
              allowFontScaling={false}
              value={t.text}
              onChangeText={(text) => onChange({ ...t, text, spans: (t.spans || []).filter((s) => s.start < text.length).map((s) => ({ ...s, end: Math.min(s.end, text.length) })) })}
              onSelectionChange={(e) => setRange(e.nativeEvent.selection)}
              selectionColor={editor.white}
              cursorColor={editor.white}
              accessibilityLabel="Text"
              style={[r.text, { flex: 1, padding: 0, margin: 0, color: 'transparent', textShadowColor: 'transparent', textAlignVertical: 'top', outlineWidth: 0 }]}
            />
          }
        />
        </View>
      </View>

      <View style={{ position: 'absolute', right: 6, top: top + 8, bottom: below + 8, width: 40, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 40, height: '100%', maxHeight: 240 }}>
          <SizeSlider value={(t.size - least) / (MAX_SIZE - least)} onChange={(p) => {
            const size = Math.round(least + p * (MAX_SIZE - least));
            if (size !== t.size) onChange({ ...t, size });
          }} />
        </View>
      </View>

      <Press accessibilityRole="button" onPress={onDone} style={{ position: 'absolute', right: 8, top: insets.top + 4, height: 44, paddingHorizontal: 12, justifyContent: 'center' }}>
        <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: editor.white }}>Done</Text>
      </Press>

      <View style={{ position: 'absolute', left: 0, right: 0, bottom: keyboard > 0 ? keyboard : Math.max(insets.bottom, 12), height: TOOLS, paddingHorizontal: 12, paddingBottom: 8, justifyContent: 'flex-end', gap: 10 }}>
        <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {row === 'font'
            ? ST_FONT_FACES.map((f, i) => {
                const on = t.font === i;
                return (
                  <Press key={f.name} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onChange({ ...t, font: i })} style={{ height: 36, paddingHorizontal: 11, borderRadius: 10, justifyContent: 'center', backgroundColor: on ? editor.white : editor.k35, boxShadow: on ? undefined : `inset 0 0 0 1px ${editor.w35}` }}>
                    <Text allowFontScaling={false} style={{ fontSize: 14, lineHeight: 18, fontFamily: f.family, fontWeight: f.weight, color: on ? editor.black : editor.white }}>{f.name}</Text>
                  </Press>
                );
              })
            : SWATCH.map((c) => {
                const on = !hasRange && t.color === c;
                return (
                  <Press key={c} accessibilityRole="button" accessibilityLabel={c} accessibilityState={{ selected: on }} onPress={() => pickColor(c)} style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
                    <View style={{ width: on ? 32 : 26, height: on ? 32 : 26, borderRadius: 999, backgroundColor: c, borderWidth: 2, borderColor: editor.white }} />
                  </Press>
                );
              })}
        </View>
        <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', gap: 4, padding: 4, borderRadius: 18, backgroundColor: editor.controlGlass }}>
          {tool('Font', row === 'font', () => setRow('font'), <Icon name="text_fields" size={24} color={editor.white} />)}
          {tool('Colour', row === 'color', () => setRow('color'), <Wheel size={20} />)}
          {tool('Align', false, () => onChange({ ...t, align: ALIGNS[(ALIGNS.indexOf(t.align) + 1) % ALIGNS.length] }), <Icon name={`format_align_${t.align}` as IconName} size={24} color={editor.white} />)}
          {tool('Style', false, () => onChange({ ...t, style: STYLES[(STYLES.indexOf(t.style) + 1) % STYLES.length] }), <Icon name={STYLE_ICON[t.style] ?? 'title'} size={24} color={editor.white} />)}
        </View>
      </View>
    </View>
  );
}

/**
 * The size slider. The thumb and fill move on the UI thread, so they stay under
 * the finger however long the text takes to reflow; a touch on the thumb drags
 * it from where it is, a touch elsewhere on the track brings it there.
 */
function SizeSlider({ value, onChange }: { value: number; onChange: (p: number) => void }) {
  const pos = useSharedValue(value);
  const h = useSharedValue(1);
  const held = useSharedValue(false);
  const from = useSharedValue(0);
  const cb = useRef(onChange);
  useLayoutEffect(() => {
    cb.current = onChange;
  });
  useEffect(() => {
    if (!held.get()) pos.set(withTiming(value, { duration: 120 }));
  }, [value, held, pos]);
  const gesture = useMemo(() => {
    const change = (p: number) => cb.current(p);
    return Gesture.Pan()
      .minDistance(0)
      .onBegin((e) => {
        'worklet';
        held.set(true);
        const touched = 1 - Math.max(0, Math.min(1, e.y / h.get()));
        if (Math.abs(touched - pos.get()) * h.get() > 22) {
          pos.set(withTiming(touched, { duration: 90 }));
          from.set(touched);
          scheduleOnRN(change, touched);
        } else from.set(pos.get());
      })
      .onUpdate((e) => {
        'worklet';
        const p = Math.max(0, Math.min(1, from.get() - e.translationY / h.get()));
        if (p === pos.get()) return;
        pos.set(p);
        scheduleOnRN(change, p);
      })
      .onFinalize(() => {
        'worklet';
        held.set(false);
      });
  }, [pos, h, held, from]);
  const fill = useAnimatedStyle(() => ({ height: pos.get() * h.get() }));
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - pos.get()) * h.get() - 13 }] }));
  return (
    <GestureDetector gesture={gesture}>
      <View accessibilityLabel="Text size" onLayout={(e) => h.set(Math.max(1, e.nativeEvent.layout.height))} hitSlop={{ left: 16, right: 8 }} style={{ flex: 1, width: 40, alignItems: 'center' }}>
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, width: 5, borderRadius: 3, backgroundColor: editor.w35 }} />
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', bottom: 0, width: 5, borderRadius: 3, backgroundColor: editor.white }, fill]} />
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, width: 26, height: 26, borderRadius: 999, backgroundColor: editor.white, boxShadow: `0 2px 8px ${editor.k45}` }, thumb]} />
      </View>
    </GestureDetector>
  );
}
