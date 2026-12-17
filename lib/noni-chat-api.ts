// The creator's thread with Noni: Jake's welcome and whatever the creator asks.
// It belongs to no company, so it shows before a first campaign too (migration 239).
import { Image } from 'react-native';

import type { ChatMessage } from './chat-thread';
import { ownChannel, supabase } from './supabase';

export const NONI_CHAT = { name: 'Jake', meta: 'CEO of Noni' } as const;

/** Jake's own picture, for the thread's avatar wherever it shows. */
export function noniChatPhoto(): string | null {
  try {
    return Image.resolveAssetSource(require('../assets/jake-ceo.jpg'))?.uri ?? null;
  } catch {
    return null;
  }
}

/** Writes the welcome the first time; does nothing after that. */
export async function ensureNoniWelcome(): Promise<void> {
  const { error } = await supabase.rpc('noni_welcome');
  if (error) throw error;
}

export async function loadNoniThread(meId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('noni_messages')
    .select('id, from_noni, body, created_at')
    .eq('creator_id', meId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((m) => ({
    id: `m:${m.id}`,
    authorId: m.from_noni ? null : meId,
    authorName: m.from_noni ? NONI_CHAT.name : 'You',
    mine: !m.from_noni,
    text: m.body,
    at: m.created_at,
    media: null,
    post: null,
    eventLabel: null,
  }));
}

export async function sendNoniMessage(meId: string, body: string): Promise<void> {
  const { error } = await supabase
    .from('noni_messages')
    .insert({ creator_id: meId, author_id: meId, from_noni: false, body });
  if (error) throw error;
}

export async function markNoniRead(): Promise<void> {
  const { error } = await supabase.rpc('noni_mark_read');
  if (error) throw error;
}

export type NoniInboxRow = { preview: string; lastMessageAt: string | null; unread: number };

/** The inbox row: newest message and what Noni wrote after my read marker. */
export async function loadNoniInbox(meId: string): Promise<NoniInboxRow> {
  const [{ data: latest, error: latestError }, { data: read, error: readError }] = await Promise.all([
    supabase.from('noni_messages').select('from_noni, body, created_at').eq('creator_id', meId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('noni_message_reads').select('creator_read_at').eq('creator_id', meId).maybeSingle(),
  ]);
  if (latestError) throw latestError;
  if (readError) throw readError;
  let unreadQuery = supabase.from('noni_messages').select('id', { count: 'exact', head: true }).eq('creator_id', meId).eq('from_noni', true);
  if (read?.creator_read_at) unreadQuery = unreadQuery.gt('created_at', read.creator_read_at);
  const { count, error: countError } = await unreadQuery;
  if (countError) throw countError;
  const preview = latest ? (latest.from_noni ? latest.body : `You: ${latest.body}`) : '';
  return { preview, lastMessageAt: latest?.created_at ?? null, unread: count ?? 0 };
}

/** Realtime: fires when Noni or I write in the thread. */
export function subscribeNoniThread(meId: string, onInsert: () => void): () => void {
  const channel = ownChannel(`noni-thread-${meId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'noni_messages', filter: `creator_id=eq.${meId}` }, () => onInsert())
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
