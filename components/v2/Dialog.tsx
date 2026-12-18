// Noni's own sheet for every question and notice the app asks: confirm,
// pick one, something went wrong. It stands in for the system alert and the
// system action sheet, which are never used. Called from anywhere, like
// toast; it draws above every screen and every open sheet.
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Modal, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { create } from 'zustand';

import { color, motion, radius, shadow, text, tone as tones, type Tone } from '../../theme/v2';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';

/** Same shape as the system alert's buttons, so a call reads the same. */
export type DialogButton = { text: string; onPress?: () => void; style?: 'default' | 'cancel' | 'destructive' };
export type DialogOption = { label: string; icon?: IconName; tone?: Tone; danger?: boolean; onPress: () => void };

type Item = {
  id: number;
  title?: string;
  message?: string;
  /** A list to pick from: one row each. */
  options?: DialogOption[];
  /** One or two answers: buttons side by side. More stack. */
  buttons?: DialogButton[];
  /** What closing without an answer runs (the cancel button's action). */
  onDismiss?: () => void;
};

const useDialogs = create<{ current: Item | null; set: (i: Item | null) => void }>((set) => ({
  current: null,
  set: (current) => set({ current }),
}));

let seq = 0;

export const dialog = {
  /** A notice or a question. With no buttons it is a notice with one OK. */
  alert(title: string, message?: string, buttons?: DialogButton[]) {
    const list = buttons?.length ? buttons : [{ text: 'OK' }];
    const cancel = list.find((b) => b.style === 'cancel');
    useDialogs.getState().set({ id: ++seq, title, message: message || undefined, buttons: list, onDismiss: cancel?.onPress });
  },
  /** A list to pick one from. Closing it picks nothing. */
  choose(title: string | undefined, options: DialogOption[]) {
    useDialogs.getState().set({ id: ++seq, title, options });
  },
  hide() {
    useDialogs.getState().set(null);
  },
};

/** Above everything, open sheets included: a window overlay on iOS, a modal elsewhere. */
function Layer({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  if (Platform.OS === 'ios') {
    return (
      <FullWindowOverlay>
        <View accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, width, height, justifyContent: 'flex-end' }}>
          {children}
        </View>
      </FullWindowOverlay>
    );
  }
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>{children}</View>
    </Modal>
  );
}

/** Mount once at the root. */
export function DialogHost() {
  const current = useDialogs((s) => s.current);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // The item stays drawn while the sheet slides away.
  const [shown, setShown] = useState<Item | null>(current);
  const progress = useSharedValue(0);
  const panelH = useSharedValue(height);

  if (current && current !== shown) setShown(current);

  useEffect(() => {
    const timing = { duration: motion.sheet, easing: motion.sheetEase };
    if (current) {
      Keyboard.dismiss();
      progress.set(withTiming(1, timing));
    } else {
      progress.set(
        withTiming(0, timing, (done) => {
          if (done) runOnJS(setShown)(null);
        }),
      );
    }
  }, [current, progress]);

  const dismiss = () => {
    const item = useDialogs.getState().current;
    if (!item) return;
    dialog.hide();
    item.onDismiss?.();
  };

  useEffect(() => {
    if (!current || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss();
      return true;
    });
    return () => sub.remove();
  }, [current]);

  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - progress.get()) * panelH.get() }] }));

  if (!shown) return null;

  const pick = (run?: () => void) => {
    // Closed first, so an answer that opens the next question replaces this one.
    dialog.hide();
    run?.();
  };

  const buttons = shown.buttons ?? [];
  const cancel = buttons.find((b) => b.style === 'cancel');
  const answers = buttons.filter((b) => b !== cancel);
  const sideBySide = answers.length === 1;

  return (
    <Layer onClose={dismiss}>
      <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color.scrim }, scrim]}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={dismiss} />
      </Animated.View>
      <Animated.View
        accessibilityRole="alert"
        onLayout={(e) => {
          panelH.set(e.nativeEvent.layout.height);
        }}
        style={[
          {
            backgroundColor: color.card,
            borderTopLeftRadius: radius.sheetLg,
            borderTopRightRadius: radius.sheetLg,
            paddingTop: 12,
            paddingHorizontal: 20,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
            maxHeight: height * 0.86,
            ...shadow.float,
          },
          panel,
        ]}
      >
        <View style={{ width: 36, height: 4, borderRadius: radius.pill, backgroundColor: color.grey2, alignSelf: 'center', marginBottom: 16 }} />
        {shown.title ? <Text style={[text.card, { fontSize: 24, lineHeight: 30 }]}>{shown.title}</Text> : null}
        {shown.message ? (
          <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1, marginTop: shown.title ? 8 : 0 }}>
            <Text style={{ fontSize: 16, lineHeight: 22, color: color.grey4 }}>{shown.message}</Text>
          </ScrollView>
        ) : null}

        {shown.options ? (
          <View style={{ marginTop: shown.title ? 16 : 0, gap: 8 }}>
            {shown.options.map((o) => {
              const t = tones[o.danger ? 'pink' : (o.tone ?? 'blue')];
              return (
                <Press
                  key={o.label}
                  accessibilityRole="button"
                  onPress={() => pick(o.onPress)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.card, backgroundColor: color.grey1 }}
                >
                  {o.icon ? (
                    <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: t.tint, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={o.icon} size={22} color={t.fg} />
                    </View>
                  ) : null}
                  <Text numberOfLines={2} style={[text.row, { flex: 1, paddingLeft: o.icon ? 0 : 4, color: o.danger ? color.pink : color.ink }]}>
                    {o.label}
                  </Text>
                  <Icon name="chevron_right" size={22} color={color.grey3} />
                </Press>
              );
            })}
            <Button block variant="quiet" style={{ marginTop: 4 }} label="Cancel" onPress={dismiss} />
          </View>
        ) : null}

        {answers.length || cancel ? (
          <View style={{ flexDirection: sideBySide ? 'row' : 'column', gap: 8, marginTop: 20 }}>
            {sideBySide && cancel ? <Button variant="quiet" label={cancel.text} onPress={() => pick(cancel.onPress)} /> : null}
            {answers.map((b, i) => (
              <Button
                key={b.text}
                block={!sideBySide}
                label={b.text}
                variant={!sideBySide && i > 0 && b.style !== 'destructive' ? 'secondary' : 'primary'}
                style={b.style === 'destructive' ? { backgroundColor: color.pink } : null}
                onPress={() => pick(b.onPress)}
              />
            ))}
            {!sideBySide && cancel ? <Button block variant="quiet" label={cancel.text} onPress={() => pick(cancel.onPress)} /> : null}
          </View>
        ) : null}
      </Animated.View>
    </Layer>
  );
}
