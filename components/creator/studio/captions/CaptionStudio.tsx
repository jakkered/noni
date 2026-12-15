// Fixing the captions. The video stays in sight above a bar on the keyboard:
// the line being said is in the field, the caption on the video changes as it
// is typed, the arrows walk through the lines and the speaker plays the line
// to check it. A line is written once, when it is left, as one undo step.
import { useCallback, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { editableLines, lineNear, setLineText, type EditableLine } from '../../../../lib/caption-edit';
import type { VideoDocument } from '../../../../lib/edit-document';
import { useKeyboardHeight } from '../../../../lib/keyboard';
import { onVideo, useStudioStore } from '../../../../lib/studio-store';
import { color, editor } from '../../../../theme/v2';
import { Icon, type IconName } from '../../../v2/Icon';
import { Press } from '../../../v2/Press';
import { tick } from '../haptics';
import { useCaptionUi } from './caption-ui-store';

/** Room kept for the keyboard before it reports its height, so the bar does not jump when it lands. */
const KEYBOARD_GUESS = Platform.OS === 'web' ? 0 : 336;
const MAX_CHARS = 120;
/** The bar over the keyboard with a two line caption in it, and the air kept between it and the caption on the video. */
const BAR_H = 138;
const AIR = 34;

/** Slides the video up while a caption is typed, just enough that the words on it clear the bar and the keyboard. */
export function CaptionLift({ y, children }: { /** Where captions sit on the video, 0 to 1. */ y: number; children: ReactNode }): JSX.Element {
  const win = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const typing = useCaptionUi((s) => s.editingMs !== null);
  const [box, setBox] = useState<{ y: number; h: number } | null>(null);
  const up = useSharedValue(0);
  const words = box ? box.y + box.h * y : 0;
  const to = typing ? Math.max(0, words + AIR - (win.height - Math.max(keyboard, KEYBOARD_GUESS) - BAR_H)) : 0;
  useEffect(() => {
    up.set(withTiming(to, { duration: 220, easing: Easing.out(Easing.cubic) }));
  }, [to, up]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: -up.get() }] }));
  return (
    <Animated.View style={[styles.lift, style]} onLayout={(e) => setBox({ y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height })}>
      {children}
    </Animated.View>
  );
}

function docNow(): VideoDocument | null {
  const doc = useStudioStore.getState().document;
  return doc?.format === 'video' ? doc : null;
}

function Round({ icon, label, dim = false, on = false, onPress }: { icon: IconName; label: string; dim?: boolean; on?: boolean; onPress: () => void }): JSX.Element {
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: dim }} disabled={dim} onPress={onPress} hitSlop={4} style={[styles.round, dim ? styles.off : null]}>
      <Icon name={icon} size={24} color={on ? color.blue : editor.white} />
    </Press>
  );
}

export function CaptionStudio({ doc, onOff }: { doc: VideoDocument; /** Takes the captions off the video. */ onOff: () => void }): JSX.Element | null {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const editingMs = useCaptionUi((s) => s.editingMs);
  const lines = useMemo(() => editableLines(doc), [doc]);
  const line = editingMs === null ? null : lineNear(lines, editingMs);
  const index = line ? lines.indexOf(line) : -1;
  const draft = useCaptionUi((s) => s.draft);
  const value = line && draft?.id === line.id ? draft.text : (line?.text ?? '');
  const [hearing, setHearing] = useState(false);

  /** Writes what was typed on the line in hand. */
  const keep = useCallback(() => {
    const ui = useCaptionUi.getState();
    const now = docNow();
    if (!ui.draft || !now) return;
    const { id, text } = ui.draft;
    const target = editableLines(now).find((l) => l.id === id);
    if (target) useStudioStore.getState().commit(onVideo((d) => setLineText(d, target, text)));
    useCaptionUi.setState({ draft: null });
  }, []);

  const goTo = useCallback((next: EditableLine | undefined) => {
    if (!next) return;
    const store = useStudioStore.getState();
    store.setPlaying(false);
    store.setPlayhead(next.startMs);
    useCaptionUi.setState({ editingMs: next.startMs, draft: null });
  }, []);

  /** The line before or after, found again once the words are written: a changed line can break in another place. */
  const step = (by: 1 | -1) => {
    if (!line) return;
    const from = line.startMs;
    keep();
    const now = docNow();
    if (!now) return;
    const fresh = editableLines(now);
    goTo(by > 0 ? fresh.find((l) => l.startMs > from) : [...fresh].reverse().find((l) => l.startMs < from));
    tick();
  };

  const done = useCallback(() => {
    useStudioStore.getState().setPlaying(false);
    keep();
    useCaptionUi.getState().close();
  }, [keep]);

  // Another screen took over: what was typed is kept and nothing is left half open.
  useEffect(
    () => () => {
      if (useCaptionUi.getState().editingMs === null) return;
      keep();
      useCaptionUi.getState().close();
    },
    [keep],
  );

  // Hearing the line: it plays to its end and stops there, back at its start.
  const startMs = line?.startMs ?? 0;
  const endMs = line?.endMs ?? 0;
  useEffect(() => {
    if (!hearing) return;
    return useStudioStore.subscribe((s, was) => {
      if (s.playing && s.playheadMs < endMs) return;
      if (!s.playing && !was.playing) return;
      setHearing(false);
      s.setPlaying(false);
      s.setPlayhead(startMs);
    });
  }, [hearing, startMs, endMs]);
  const hear = () => {
    const store = useStudioStore.getState();
    if (hearing) {
      store.setPlaying(false);
      return;
    }
    store.setPlayhead(startMs);
    setHearing(true);
    store.setPlaying(true);
  };

  const gone = editingMs !== null && !line;
  useEffect(() => {
    if (gone) useCaptionUi.getState().close();
  }, [gone]);

  if (!line) return null;
  const lift = Math.max(keyboard, KEYBOARD_GUESS, insets.bottom);
  return (
    <View style={[StyleSheet.absoluteFill, styles.root]} pointerEvents="box-none">
      <Pressable accessibilityLabel="Done" onPress={done} style={StyleSheet.absoluteFill} />
      <Animated.View entering={FadeIn.duration(120)} style={[styles.bar, { paddingBottom: lift + 10 }]}>
        <View style={styles.row}>
          <Press
            accessibilityRole="button"
            accessibilityLabel="Turn captions off"
            onPress={() => {
              done();
              onOff();
            }}
            style={styles.side}
          >
            <Text style={styles.quiet}>Turn off</Text>
          </Press>
          <View style={styles.walk}>
            <Round icon="chevron_left" label="Line before" dim={index <= 0} onPress={() => step(-1)} />
            <Round icon={hearing ? 'pause' : 'volume_up'} label={hearing ? 'Stop' : 'Hear this line'} on={hearing} onPress={hear} />
            <Round icon="chevron_right" label="Next line" dim={index >= lines.length - 1} onPress={() => step(1)} />
          </View>
          <View style={[styles.side, styles.end]}>
            <Press accessibilityRole="button" accessibilityLabel="Done" onPress={done} style={styles.done}>
              <Text style={styles.doneText}>Done</Text>
            </Press>
          </View>
        </View>
        <TextInput
          autoFocus
          value={value}
          maxLength={MAX_CHARS}
          onChangeText={(text) => useCaptionUi.setState({ draft: { id: line.id, text: text.replace(/\n/g, ' ') } })}
          onSubmitEditing={() => (index < lines.length - 1 ? step(1) : done())}
          submitBehavior="submit"
          returnKeyType={index < lines.length - 1 ? 'next' : 'done'}
          multiline
          scrollEnabled={false}
          keyboardAppearance="dark"
          selectionColor={editor.white}
          accessibilityLabel="Caption"
          style={styles.field}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  lift: { flex: 1, minHeight: 0 },
  root: { zIndex: 30, justifyContent: 'flex-end' },
  bar: { backgroundColor: editor.sheet, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingHorizontal: 14, paddingTop: 6 },
  row: { height: 48, flexDirection: 'row', alignItems: 'center' },
  side: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'flex-start' },
  end: { alignItems: 'flex-end' },
  quiet: { fontSize: 14, lineHeight: 18, fontWeight: '600', color: editor.w70 },
  walk: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  round: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.3 },
  done: { height: 34, paddingHorizontal: 18, borderRadius: 999, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontSize: 14, lineHeight: 18, fontWeight: '700', color: editor.white },
  field: { minHeight: 48, borderRadius: 14, backgroundColor: editor.field, color: editor.white, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13, fontSize: 17, lineHeight: 22, fontWeight: '600' },
});
