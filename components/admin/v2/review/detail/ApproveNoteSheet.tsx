import { useEffect, useRef } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '../../../../../lib/keyboard';
import { color, motion, radius, text } from '../../../../../theme/v2';
import { Button, Icon, Press } from '../../../../v2';

const SHEET_H = 232;
const MAX = 400;

/** Approve and say something with it: the post goes out as it is, and the note goes to the creator with the good news. */
export function ApproveNoteSheet({ open, creatorName, value, onChange, onClose, onApprove }: { open: boolean; creatorName: string; value: string; onChange: (note: string) => void; onClose: () => void; onApprove: () => void }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const field = useRef<React.ElementRef<typeof TextInput>>(null);
  const p = useSharedValue(0);
  useEffect(() => {
    p.set(withTiming(open ? 1 : 0, { duration: motion.sheet, easing: motion.sheetEase }));
    if (open) field.current?.focus();
    else field.current?.blur();
  }, [open, p]);
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - p.get()) * (SHEET_H + 80) }] }));
  return (
    <Animated.View pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open} style={[styles.sheet, { bottom: keyboard, paddingBottom: keyboard > 0 ? 12 : Math.max(insets.bottom, 16) + 12 }, panel]}>
      <View style={styles.head}>
        <Press accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}>
          <Icon name="close" size={18} color={color.ink} />
        </Press>
        <Text style={[text.row, { flex: 1 }]} numberOfLines={1}>{`Note for ${creatorName}`}</Text>
      </View>
      <TextInput ref={field} value={value} onChangeText={onChange} maxLength={MAX} multiline placeholder="Next time..." placeholderTextColor={color.grey3} accessibilityLabel="Note" style={styles.input} />
      <View style={{ flexDirection: 'row' }}>
        <Button icon="check" label="Approve" onPress={onApprove} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, zIndex: 5, height: SHEET_H, paddingTop: 12, paddingHorizontal: 16, gap: 10, backgroundColor: color.card, borderTopLeftRadius: radius.sheetLg, borderTopRightRadius: radius.sheetLg, boxShadow: '0 -8px 30px rgba(16,24,40,0.12)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { width: 32, height: 32, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 60, borderRadius: radius.option, backgroundColor: color.grey1, paddingTop: 12, paddingBottom: 12, paddingHorizontal: 14, fontSize: 15, lineHeight: 20, color: color.ink, textAlignVertical: 'top' },
});
