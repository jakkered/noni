// A post's caption for the creator: the words, then its hashtags as one row of chips at a time.
// It is written ahead of time (the editor asks as it opens), so the send
// sheet shows it at once. The words can be typed over, a hashtag taken off
// or added, a different caption asked for in one tap, and Copy is there for
// posting by hand. Every creator's caption is their own; the server writes
// it and checks it again before the post goes out.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { captionPages, cleanTag, joinCaption, knownCaption, MAX_TAGS, savePostCaption, splitCaption, writePostCaption, type CaptionHints } from '../../../lib/post-caption';
import { color, radius, text } from '../../../theme/v2';
import { Icon, Press, type IconName } from '../../v2';
import { toast } from '../../v2/Toast';

export interface CaptionCardProps {
  assignmentId: string;
  companyId: string;
  /** The caption the post has now; null or empty when it has none. */
  caption: string | null | undefined;
  /** The creator may still change it: a new one, or their own words. */
  editable: boolean;
  /** Write one right away when the post has none. */
  auto?: boolean;
  /** What the post says when it is not saved yet (the open editor). */
  hints?: () => CaptionHints;
  onChange?: (caption: string) => void;
  /** Every change to the caption, typed or written, before it is saved. */
  onText?: (caption: string) => void;
}

function Round({ icon, label, onPress, busy = false }: { icon: IconName; label: string; onPress: () => void; busy?: boolean }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} disabled={busy} onPress={onPress} hitSlop={6} style={{ width: 34, height: 34, borderRadius: radius.pill, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center' }}>
      {busy ? <ActivityIndicator size="small" color={color.grey4} /> : <Icon name={icon} size={18} color={color.ink} />}
    </Press>
  );
}

const CHIP = { height: 32, flexShrink: 1, minWidth: 0, borderRadius: radius.pill, backgroundColor: color.card, flexDirection: 'row', alignItems: 'center' } as const;
const CHIP_TEXT = { flexShrink: 1, fontSize: 13, lineHeight: 17, fontWeight: '600', color: color.ink } as const;

export function CaptionCard({ assignmentId, companyId, caption, editable, auto = false, hints, onChange, onText }: CaptionCardProps) {
  const [value, setText] = useState(() => (caption ?? '').trim() || knownCaption(assignmentId));
  const setValue = useCallback(
    (next: string) => {
      setText(next);
      onText?.(next);
    },
    [onText],
  );
  const { body: tidy, tags } = useMemo(() => splitCaption(value), [value]);
  // The words exactly as they are being typed. The saved caption is tidied (its ends trimmed, doubled spaces made
  // one), and showing that tidied text back in the box ate every space the moment it was typed.
  const [typing, setTyping] = useState<{ body: string; tags: string[] } | null>(null);
  const body = typing?.body ?? tidy;
  const [busy, setBusy] = useState(false);
  /** Why the last write failed. Shown in the card: a toast sits under the send sheet and is never seen. */
  const [failed, setFailed] = useState<string | null>(null);
  const [width, setWidth] = useState(320);
  const [page, setPage] = useState(0);
  const [tagPage, setTagPage] = useState(0);
  const pages = useMemo(() => captionPages(body, width), [body, width]);
  const shown = Math.min(page, pages.length - 1);
  const part = pages[shown];
  const perPage = Math.max(1, Math.floor((width - (editable ? 86 : 42)) / 106));
  const tagPages = Math.max(1, Math.ceil(tags.length / perPage));
  const start = Math.min(tagPage, tagPages - 1) * perPage;
  /** A hashtag being typed in, or null. */
  const [adding, setAdding] = useState<string | null>(null);
  const saved = useRef(value);
  const revision = useRef(0);
  const draft = useRef(value);
  const change = (next: string) => {
    revision.current++;
    draft.current = next;
    setValue(next);
    setFailed(null);
  };
  const asked = useRef(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    // A caption written ahead of time is already the post's: the screen that holds the post hears of it.
    if (value && !(caption ?? '').trim()) {
      onText?.(value);
      onChange?.(value);
    }
    return () => {
      live.current = false;
      // Closing a native sheet can unmount the field before its blur event.
      if (draft.current !== saved.current) void savePostCaption(assignmentId, companyId, draft.current).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The post's caption changed under the card (a refresh, another phone) and nothing is being typed.
  useEffect(() => {
    const next = (caption ?? '').trim();
    if (next && next !== saved.current && value === saved.current && typing === null) {
      revision.current++;
      draft.current = saved.current = next;
      setValue(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caption]);

  const write = useCallback(
    async (again: boolean) => {
      const at = revision.current;
      setBusy(true);
      setFailed(null);
      try {
        const next = await writePostCaption(assignmentId, { again, hints: hints?.() });
        if (!live.current || revision.current !== at) return;
        draft.current = saved.current = next;
        setTyping(null);
        setValue(next);
        setPage(0);
        setTagPage(0);
        onChange?.(next);
      } catch (e) {
        if (!live.current || revision.current !== at) return;
        setFailed(e instanceof Error && e.message ? e.message : 'Could not write a caption. Try again.');
      } finally {
        if (live.current) setBusy(false);
      }
    },
    [assignmentId, hints, onChange, setValue],
  );

  useEffect(() => {
    if (!auto || asked.current || value) return;
    asked.current = true;
    void write(false);
  }, [auto, value, write]);

  /** Saves what the card holds now, or `next` when a hashtag was just changed. */
  const commit = async (next = draft.current) => {
    const want = next.trim();
    if (want === saved.current) return;
    const at = revision.current;
    const before = saved.current;
    saved.current = want;
    try {
      await savePostCaption(assignmentId, companyId, want);
      if (revision.current !== at) return;
      onChange?.(want);
      setFailed(null);
    } catch {
      if (revision.current !== at) return;
      saved.current = before;
      setFailed('Could not save the caption. Try again.');
    }
  };

  const setTags = (next: string[]) => {
    const whole = joinCaption(tidy, next);
    setTyping(null);
    change(whole);
    void commit(whole);
  };
  const addTag = () => {
    const t = cleanTag(adding ?? '');
    setAdding(null);
    if (t && !tags.includes(t) && tags.length < MAX_TAGS) {
      setTagPage(Math.floor(tags.length / perPage));
      setTags([...tags, t]);
    }
  };

  const copy = async () => {
    await Clipboard.setStringAsync(value);
    toast.success('Caption copied');
  };

  if (!value && !editable && !busy) return null;

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width - 28)} style={{ marginBottom: 12, backgroundColor: color.grey1, borderRadius: 20, padding: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34 }}>
        <Text style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.ink }}>Caption</Text>
        {pages.length > 1 ? <Text style={text.meta}>{shown + 1} / {pages.length}</Text> : null}
        {shown > 0 ? <Round icon="chevron_left" label="Previous part" onPress={() => setPage(shown - 1)} /> : null}
        {shown < pages.length - 1 ? <Round icon="chevron_right" label="Next part" onPress={() => setPage(shown + 1)} /> : null}
        {editable ? <Round icon="auto_awesome" label="New caption" busy={busy} onPress={() => void write(true)} /> : null}
        {value ? <Round icon="content_copy" label="Copy caption" onPress={() => void copy()} /> : null}
      </View>

      {editable ? (
        <View>
          <Text aria-hidden style={[text.body, { minHeight: 40, opacity: 0 }]}>
            {part.text + (part.text.endsWith('\n') ? ' ' : '')}
          </Text>
          <TextInput
            value={part.text}
            onChangeText={(t) => {
              const next = body.slice(0, part.start) + t + body.slice(part.start + part.text.length);
              // Keep the original chips separate until blur. A hashtag typed into the body is still one word.
              const existing = typing?.tags ?? tags;
              setTyping({ body: next, tags: existing });
              change(joinCaption(next, existing));
              // Continue on the new page when typing past the last line.
              if (shown === pages.length - 1 && t.length > part.text.length) setPage(captionPages(next, width).length - 1);
            }}
            onBlur={() => {
              setTyping(null);
              void commit();
            }}
            multiline
            scrollEnabled={false}
            maxLength={Math.max(0, 500 - body.length + part.text.length)}
            placeholder="Your caption"
            placeholderTextColor={color.grey3}
            accessibilityLabel="Caption"
            style={[text.body, { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 0, margin: 0, textAlignVertical: 'top' }]}
          />
        </View>
      ) : (
        <Text selectable style={text.body}>{part.text}</Text>
      )}

      {failed && !busy ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
          <Icon name="error" size={18} color={color.pink} />
          <Text style={[text.meta, { flex: 1, color: color.ink }]}>{failed}</Text>
        </View>
      ) : null}

      {tags.length > 0 || editable ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          {adding === null ? tags.slice(start, start + perPage).map((t) =>
            editable ? (
              <Press key={t} accessibilityRole="button" accessibilityLabel={`Remove hashtag ${t}`} onPress={() => setTags(tags.filter((x) => x !== t))} style={[CHIP, { paddingLeft: 10, paddingRight: 6, gap: 3 }]}>
                <Text numberOfLines={1} style={CHIP_TEXT}>#{t}</Text>
                <Icon name="close" size={13} color={color.grey3} />
              </Press>
            ) : (
              <View key={t} style={[CHIP, { paddingHorizontal: 12 }]}>
                <Text numberOfLines={1} style={CHIP_TEXT}>#{t}</Text>
              </View>
            ),
          ) : null}
          {adding === null && tagPages > 1 ? (
            <Round icon="chevron_right" label="More hashtags" onPress={() => setTagPage((start / perPage + 1) % tagPages)} />
          ) : null}
          {!editable || tags.length >= MAX_TAGS ? null : adding !== null ? (
            <View style={[CHIP, { paddingLeft: 12, paddingRight: 12 }]}>
              <Text style={[CHIP_TEXT, { color: color.grey3 }]}>#</Text>
              <TextInput
                value={adding}
                onChangeText={(t) => setAdding(t.replace(/\s/g, ''))}
                onSubmitEditing={addTag}
                onBlur={addTag}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                maxLength={30}
                accessibilityLabel="New hashtag"
                style={[CHIP_TEXT, { minWidth: 70, padding: 0, margin: 0, height: 28 }]}
              />
            </View>
          ) : (
            <Press accessibilityRole="button" accessibilityLabel="Add a hashtag" onPress={() => setAdding('')} style={[CHIP, { flexShrink: 0, paddingHorizontal: 8, gap: 2, backgroundColor: color.blueTint }]}>
              <Icon name="add" size={16} weight={700} color={color.blueDeep} />
              {tags.length === 0 ? <Text style={[CHIP_TEXT, { color: color.blueDeep }]}>Hashtag</Text> : null}
            </Press>
          )}
        </View>
      ) : null}
    </View>
  );
}
