import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Modal, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useKeyboardHeight } from '../../lib/keyboard';
import { color, motion, radius, shadow, text } from '../../theme/v2';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Safe to present another native controller after the sheet has gone. */
  onDismiss?: () => void;
  title?: string;
  children: ReactNode;
  /** Buttons in a row, gap 8, 16 above. */
  footer?: ReactNode;
  /** The body is laid out as it is, with no scroll view around it: for a sheet that takes a drawn signature. */
  fixed?: boolean;
  /** The closed sheet has left the screen: the moment it is safe to leave the screen under it. */
  onGone?: () => void;
}

/** Drag past this, or flick down, to close. */
const CLOSE_DRAG = 90;

/** Bottom padding clears the home indicator. Over the keyboard only PAD_KEYBOARD of it shows, the rest sits behind the keys. */
const PAD = 34;
const PAD_KEYBOARD = 12;

/** Bottom sheet: white, r20 top, float shadow, padding 12 20 34, 36x4 grabber, scrim behind. 320ms on the sheet curve. */
export function Sheet({ open, onClose, onDismiss, onGone, title, children, footer, fixed = false }: SheetProps) {
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const [shown, setShown] = useState(open);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  /** How far the body is scrolled: a pull down only closes the sheet from the top of it. */
  const scrollY = useSharedValue(0);
  const panelH = useSharedValue(height);
  // The keyboard's height, moved on the UI thread in step with the keyboard itself. The sheet rides it with a
  // transform, so its layout never changes while it slides: a sheet with a focused field comes up with the keys
  // as one piece instead of jumping above them.
  const lift = useSharedValue(typeof Keyboard.metrics === 'function' ? (Keyboard.metrics()?.height ?? 0) : 0);

  const wasOpen = useRef(false);
  const openNow = useRef(open);
  useEffect(() => {
    openNow.current = open;
  }, [open]);
  // The closed sheet always leaves the screen, even when its slide down was cut short: a sheet left up unseen
  // would take every touch.
  const leave = useCallback(() => {
    if (!openNow.current) setShown(false);
  }, []);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  }, [onGone]);

  if (open && !shown) setShown(true);

  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const move = (to: number, duration?: number) =>
      lift.set(withTiming(to, { duration: duration && duration > 0 ? duration : 250, easing: motion.sheetEase }));
    const shownSub = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => move(e.endCoordinates?.height ?? 0, e.duration));
    const hiddenSub = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (e) => move(0, e?.duration));
    return () => {
      shownSub.remove();
      hiddenSub.remove();
    };
  }, [lift]);

  useEffect(() => {
    const timing = { duration: motion.sheet, easing: motion.sheetEase };
    if (open) {
      wasOpen.current = true;
      drag.set(0);
      scrollY.set(0);
      progress.set(withTiming(1, timing));
    } else {
      // The keys drop with the sheet, not after it. Only a sheet that was open does this: a closed one mounting leaves the keyboard alone.
      if (wasOpen.current) Keyboard.dismiss();
      progress.set(
        withTiming(0, timing, () => {
          runOnJS(leave)();
        }),
      );
      wasOpen.current = false;
    }
  }, [open, progress, drag, scrollY, leave]);

  // The whole sheet pulls down to close, not only its grabber: a pull that starts on the body counts while the body
  // is at its top (a body scrolled down scrolls back up first). A sheet with a drawing surface keeps the pull on its
  // header, so a stroke is never read as a pull.
  const pulling = useSharedValue(false);
  const body = Gesture.Native();
  const pan = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-18, 18])
    .simultaneousWithExternalGesture(body)
    .onStart(() => {
      pulling.set(scrollY.get() <= 0);
    })
    .onUpdate((e) => {
      if (pulling.get()) drag.set(Math.max(0, e.translationY));
    })
    .onEnd((e) => {
      if (!pulling.get()) return;
      if (e.translationY > CLOSE_DRAG || e.velocityY > 600) runOnJS(onClose)();
      else drag.set(withTiming(0, { duration: 180, easing: motion.sheetEase }));
    });

  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * panelH.get() + drag.get() - Math.max(0, lift.get() - (PAD - PAD_KEYBOARD)) }],
  }));

  const wasShown = useRef(shown);
  useEffect(() => {
    const dismissed = wasShown.current && !shown;
    wasShown.current = shown;
    if (dismissed) {
      gone.current?.();
      if (Platform.OS !== 'ios') onDismiss?.();
    }
  }, [shown, onDismiss]);

  // iOS delivers onDismiss only if Modal stays mounted as visible changes.
  if (!shown && !(Platform.OS === 'ios' && onDismiss)) return null;

  const header = (
    <View style={{ paddingBottom: 16, marginTop: -12, paddingTop: 12 }}>
      <View style={{ width: 36, height: 4, borderRadius: radius.pill, backgroundColor: color.grey2, alignSelf: 'center' }} />
      {title ? <Text style={[text.card, { fontSize: 24, lineHeight: 30, marginTop: 16 }]}>{title}</Text> : null}
    </View>
  );

  return (
    <Modal visible={shown} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose} onDismiss={Platform.OS === 'ios' ? onDismiss : undefined}>
      <GestureHandlerRootView style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color.scrim }, scrim]}>
          <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
        </Animated.View>
        <Animated.View
          onLayout={(e) => {
            panelH.set(e.nativeEvent.layout.height);
          }}
          style={[
            {
              backgroundColor: color.card,
              borderTopLeftRadius: radius.sheet,
              borderTopRightRadius: radius.sheet,
              paddingTop: 12,
              paddingHorizontal: 20,
              paddingBottom: PAD,
              // With the keyboard up the sheet sits on top of it, so it only gets what is left above: never taller than the screen.
              maxHeight: Math.min(height * 0.86, height - keyboard - 60 + (keyboard ? PAD - PAD_KEYBOARD : 0)),
              ...shadow.float,
            },
            panel,
          ]}
        >
          {/* The card carries on below its edge, so no scrim shows between the sheet and the keys while both move. */}
          <View pointerEvents="none" style={{ position: 'absolute', top: '100%', left: 0, right: 0, height, backgroundColor: color.card }} />
          {fixed ? (
            <>
              <GestureDetector gesture={pan}>{header}</GestureDetector>
              <View>{children}</View>
              {footer ? <View style={{ flexDirection: 'row', gap: 8, paddingTop: 16 }}>{footer}</View> : null}
            </>
          ) : (
            <GestureDetector gesture={pan}>
              <View style={{ flexShrink: 1 }}>
                {header}
                <GestureDetector gesture={body}>
                  <ScrollView
                    bounces={false}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onScroll={(e) => scrollY.set(e.nativeEvent.contentOffset.y)}
                    style={{ flexGrow: 0, flexShrink: 1 }}
                  >
                    {children}
                  </ScrollView>
                </GestureDetector>
                {footer ? <View style={{ flexDirection: 'row', gap: 8, paddingTop: 16 }}>{footer}</View> : null}
              </View>
            </GestureDetector>
          )}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}
