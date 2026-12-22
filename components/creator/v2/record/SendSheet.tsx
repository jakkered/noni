// The send step after the editor: name the post, then watch it go. Clips
// still uploading finish first (a real count and bar), then the edit saves
// and the post goes to review. While clips upload the creator can stop and
// go back to the edit; a failed upload offers a retry and loses nothing.
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { color, motion, radius, text } from '../../../../theme/v2';
import { Button, Field, Icon, Sheet } from '../../../v2';
import { sendProgress, sendStep, type SendPhase } from './send';

export type { SendPhase } from './send';

export interface SendSheetProps {
  open: boolean;
  onClose: () => void;
  /** Free posts get a name here; brief posts keep the brief's title and hide the field. */
  nameable: boolean;
  name: string;
  onName: (v: string) => void;
  phase: SendPhase;
  /** Clips uploaded so far and in all, for the bar. */
  uploaded: number;
  total: number;
  /** Uploads that failed; the sheet offers a retry. */
  failed: number;
  error: string | null;
  onSend: () => void;
  onRetryUploads: () => void;
  /** Stop waiting for the uploads and go back to the edit; they carry on in the background. */
  onStop: () => void;
  /** A save or send that has run long enough that the sheet may be put away; it finishes on its own. */
  slow?: boolean;
  /** The post's caption, under the name. */
  caption?: ReactNode;
}

function Bar({ value }: { value: number }) {
  const w = useSharedValue(0);
  useEffect(() => {
    w.set(withTiming(Math.max(0.04, Math.min(1, value)), { duration: motion.push, easing: motion.ease }));
  }, [value, w]);
  const style = useAnimatedStyle(() => ({ width: `${w.get() * 100}%` }));
  return (
    <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: color.grey1, overflow: 'hidden' }}>
      <Animated.View style={[{ height: 6, borderRadius: radius.pill, backgroundColor: color.blue }, style]} />
    </View>
  );
}

export function SendSheet({ open, onClose, nameable, name, onName, phase, uploaded, total, failed, error, onSend, onRetryUploads, onStop, slow = false, caption }: SendSheetProps) {
  const busy = phase !== 'idle';
  const uploading = phase === 'uploading';
  // A name is offered, never demanded: TikTok and Instagram ask for none.
  const nameOk = true;
  // Dismissing while clips upload stops the wait; a save or send in flight can only be put away once it is slow.
  const dismiss = () => {
    if (!busy) onClose();
    else if (uploading) onStop();
    else if (slow) onClose();
  };
  return (
    <Sheet
      open={open}
      fixed
      onClose={dismiss}
      title={busy ? 'Sending' : 'Send for review'}
      footer={
        busy ? (
          uploading ? (
            <>
              <Button variant="quiet" label="Stop" onPress={onStop} />
              {failed > 0 ? <Button icon="refresh" label="Retry" onPress={onRetryUploads} /> : null}
            </>
          ) : slow ? (
            <Button variant="quiet" label="Close" onPress={onClose} />
          ) : null
        ) : (
          <Button icon="send" label="Send" disabled={!nameOk} onPress={onSend} />
        )
      }
    >
      {busy ? (
        <Animated.View key="progress" entering={FadeIn.duration(180)} style={{ gap: 12, paddingTop: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {uploading && failed > 0 ? <Icon name="cloud_off" size={20} color={color.amber} /> : <ActivityIndicator color={color.blue} />}
            <Text style={text.row}>{sendStep(phase, uploaded, total, failed)}</Text>
          </View>
          <Bar value={sendProgress(phase, uploaded, total)} />
        </Animated.View>
      ) : (
        <Animated.View key="form" entering={FadeInDown.duration(220).easing(motion.tabEase)}>
          {nameable ? (
            <Field value={name} onChange={onName} placeholder="Post name" maxLength={120} returnKeyType="send" onSubmitEditing={() => nameOk && onSend()} />
          ) : null}
          {caption}
          {error ? (
            <Animated.View entering={FadeIn.duration(160)} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 12, borderRadius: radius.option, backgroundColor: color.pinkTint }}>
              <Icon name="error" size={18} color={color.pink} />
              <Text style={[text.meta, { flex: 1, color: color.ink }]}>{error}</Text>
            </Animated.View>
          ) : null}
        </Animated.View>
      )}
    </Sheet>
  );
}
