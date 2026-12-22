// Add link, as a sheet over the Briefs tab: the link, what to change, and Make
// post. The post is made on the server, so the sheet closes at once and the
// run shows as a row on Briefs (and a push says when it is ready).
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { registerPushToken } from '../../../../lib/notifications';
import { socialLink, startPost } from '../../../../lib/reference-brief';
import { color, radius } from '../../../../theme/v2';
import { Button, Icon, Press, Sheet } from '../../../v2';

export interface AddLinkSheetProps {
  open: boolean;
  onClose: () => void;
  userId: string | null;
  /** The run was started on the server. */
  onStarted: (jobId: string) => void;
  /** The closed sheet has left the screen. */
  onGone?: () => void;
  start?: typeof startPost;
}

export function AddLinkSheet({ open, onClose, userId, onStarted, onGone, start = startPost }: AddLinkSheetProps) {
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Each opening starts clean.
  useEffect(() => {
    if (!open) return;
    setLink('');
    setNote('');
    setProblem(null);
    setBusy(false);
  }, [open]);

  const url = socialLink(link);

  const paste = async () => {
    let t = '';
    try {
      t = (await Clipboard.getStringAsync()).trim();
    } catch {
      // nothing readable on the clipboard
    }
    const found = socialLink(t);
    if (found) {
      setLink(found);
      setProblem(null);
    } else setProblem('Copy a TikTok or Instagram link first');
  };

  const make = async () => {
    if (busy) return;
    if (!url) {
      setProblem('Paste a TikTok or Instagram link');
      return;
    }
    setBusy(true);
    setProblem(null);
    // The push that says the post is ready needs a token; this asks once.
    if (userId) void registerPushToken(userId);
    try {
      onStarted(await start(url, note.trim()));
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "Couldn't read that post. Try again.");
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} onGone={onGone} title="Add a link" footer={<Button label={busy ? 'Starting' : 'Make post'} icon="auto_awesome" disabled={!link.trim() || busy} onPress={() => void make()} />}>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 60, paddingLeft: 12, paddingRight: 8, backgroundColor: color.grey1, borderRadius: radius.card, borderWidth: 2, borderColor: problem ? color.pink : url ? color.green : color.grey1 }}>
          <View style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: url ? color.greenTint : color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={url ? 'check' : 'link'} size={20} weight={url ? 700 : undefined} color={url ? color.green : color.blueDeep} />
          </View>
          <TextInput
            value={link}
            onChangeText={(t) => {
              setProblem(null);
              // A share message lands as text around the address: keep the address.
              const found = t.length - link.length > 12 ? socialLink(t) : null;
              setLink(found ?? t);
            }}
            placeholder="TikTok or Instagram link"
            placeholderTextColor={color.grey3}
            accessibilityLabel="TikTok or Instagram link"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="next"
            style={{ flex: 1, height: 48, fontSize: 16, color: color.ink }}
          />
          {link.trim() ? (
            <Press accessibilityRole="button" accessibilityLabel="Clear link" onPress={() => { setLink(''); setProblem(null); }} style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="close" size={20} color={color.grey3} />
            </Press>
          ) : (
            <Button pill variant="secondary" label="Paste" onPress={() => void paste()} />
          )}
        </View>
        {problem ? <Text style={{ fontSize: 13, lineHeight: 17, fontWeight: '600', color: color.pink }}>{problem}</Text> : null}
        <View style={{ height: 96, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: color.grey1, borderRadius: radius.card }}>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What to change (optional)"
            placeholderTextColor={color.grey3}
            accessibilityLabel="What to change"
            multiline
            maxLength={600}
            textAlignVertical="top"
            style={{ flex: 1, padding: 0, fontSize: 16, lineHeight: 22, color: color.ink }}
          />
        </View>
      </View>
    </Sheet>
  );
}
