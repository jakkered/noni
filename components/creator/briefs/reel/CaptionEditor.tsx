// One line at a time, directly under the paused video. Typing only redraws the field and preview.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, Platform, StyleSheet, Switch, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CAPTION_MAX_CHARS, captionLines, correctCaption, nearbyCaption, outputWords, type CaptionLine } from '../../../../lib/auto-edit';
import type { CaptionTools } from '../../../../lib/caption-status';
import type { VideoDocument } from '../../../../lib/edit-document';
import { useKeyboardHeight } from '../../../../lib/keyboard';
import { onVideo, useStudioStore } from '../../../../lib/studio-store';
import { color, editor } from '../../../../theme/v2';
import { Icon } from '../../../v2/Icon';
import { Press } from '../../../v2/Press';
import { useOverlayUi } from '../../studio/overlays/overlay-ui-store';

type Props = { doc: VideoDocument; tools: CaptionTools; onClose(): void };

export function CaptionEditor({ doc, tools, onClose }: Props) {
  const { bottom } = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { blocks, autoEdit } = doc;
  const lines = useMemo(() => captionLines(outputWords({ blocks, autoEdit })), [blocks, autoEdit]);
  const ms = useStudioStore((s) => s.playheadMs);
  const field = useRef<TextInputInstance>(null);
  // A slow take may finish while the creator is typing. Hold the source words they actually saw.
  const [edit, setEdit] = useState<{ line: CaptionLine; text: string } | null>(null);
  const current = nearbyCaption(lines, edit?.line.startMs ?? ms);
  const index = current ? lines.indexOf(current) : -1;
  const line = edit?.line ?? current;
  const value = edit?.text ?? line?.text ?? '';

  const save = () => {
    if (edit) useStudioStore.getState().commit(onVideo((d) => correctCaption(d, edit.line, edit.text)));
    useOverlayUi.setState({ captionDraft: null });
    setEdit(null);
  };
  const finish = () => {
    save();
    Keyboard.dismiss();
    onClose();
  };
  const step = (target: CaptionLine) => {
    save();
    useStudioStore.getState().setPlayhead(target.startMs);
    field.current?.focus();
  };
  const showing = !!line;
  useEffect(() => {
    // On touch web the tap that opens the field can finish after autoFocus and blur it.
    if (!showing || Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [showing]);
  useEffect(() => () => useOverlayUi.setState({ captionDraft: null }), []);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      finish();
      return true;
    });
    return () => back.remove();
  });

  const toggle = (enabled: boolean) => {
    save();
    useStudioStore.getState().commit(onVideo((d) => ({ ...d, subtitles: { ...d.subtitles, enabled } })));
    if (!enabled) {
      Keyboard.dismiss();
      onClose();
    }
  };
  const getting = tools.status === 'getting';
  const failed = tools.status === 'failed';
  const lift = Platform.OS === 'ios' ? keyboard : 0;
  return (
    <View style={[styles.panel, { paddingBottom: keyboard ? lift + 10 : Math.max(16, bottom) }]}>
      <View style={styles.inner}>
        <View style={styles.row}>
          <Text style={styles.title}>Edit captions</Text>
          <Switch accessibilityLabel="Show captions" value={doc.subtitles.enabled} onValueChange={toggle} trackColor={{ true: color.blue }} />
          <View style={styles.space} />
          <Press accessibilityRole="button" accessibilityLabel="Done" onPress={finish} hitSlop={6} style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Press>
        </View>
        {line ? (
          <TextInput
            ref={field}
            accessibilityLabel="Caption text"
            autoFocus
            multiline
            scrollEnabled={false}
            keyboardAppearance="dark"
            selectionColor={color.blue}
            returnKeyType="done"
            submitBehavior="submit"
            blurOnSubmit={Platform.OS === 'web'}
            onSubmitEditing={finish}
            maxLength={Math.max(CAPTION_MAX_CHARS, line.text.length)}
            value={value}
            placeholder="Caption text"
            placeholderTextColor={editor.w50}
            onChangeText={(v) => {
              const text = v.replace(/[\r\n]/g, ' ');
              setEdit({ line, text });
              useOverlayUi.setState({ captionDraft: text });
            }}
            style={styles.input}
          />
        ) : null}
        <View style={styles.row}>
          {line ? (
            <>
              <Press accessibilityRole="button" accessibilityLabel="Previous caption" disabled={index <= 0} onPress={() => step(lines[index - 1])} style={styles.arrow}>
                <Icon name="chevron_left" color={index > 0 ? editor.white : editor.w25} size={26} />
              </Press>
              <Text style={styles.count}>{index + 1} / {lines.length}</Text>
              <Press accessibilityRole="button" accessibilityLabel="Next caption" disabled={index >= lines.length - 1} onPress={() => step(lines[index + 1])} style={styles.arrow}>
                <Icon name="chevron_right" color={index < lines.length - 1 ? editor.white : editor.w25} size={26} />
              </Press>
              <View style={styles.space} />
            </>
          ) : null}
          {failed ? (
            <Press accessibilityRole="button" accessibilityLabel="Retry captions" onPress={tools.retry} style={styles.retry}>
              <Icon name="refresh" color={color.blue} size={18} />
              <Text style={[styles.meta, { color: color.blue }]}>Retry captions</Text>
            </Press>
          ) : getting ? (
            <>
              <ActivityIndicator size="small" color={editor.white} />
              {!line ? <Text style={styles.meta}>Getting captions</Text> : null}
            </>
          ) : line ? (
            <Text style={styles.meta}>{value.length} / {Math.max(CAPTION_MAX_CHARS, line.text.length)}</Text>
          ) : <Text style={styles.meta}>No speech heard</Text>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: editor.sheet, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 10, marginTop: 8 },
  inner: { alignSelf: 'center', width: '100%', maxWidth: 520, gap: 8 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: editor.white, fontSize: 18, fontWeight: '700' },
  space: { flex: 1 },
  done: { height: 36, borderRadius: 18, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: color.blue },
  doneText: { color: editor.white, fontSize: 15, fontWeight: '700' },
  input: { paddingVertical: 11, paddingHorizontal: 14, minHeight: 72, borderRadius: 13, fontSize: 17, lineHeight: 23, textAlignVertical: 'top', backgroundColor: editor.field, color: editor.white },
  count: { color: editor.white, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { color: editor.w70, fontSize: 14, fontWeight: '500', fontVariant: ['tabular-nums'] },
  arrow: { width: 44, height: 44, borderRadius: 22, backgroundColor: editor.w08, alignItems: 'center', justifyContent: 'center' },
  retry: { height: 44, flexDirection: 'row', gap: 4, alignItems: 'center' },
});
