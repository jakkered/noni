/**
 * Report and block (App Store guideline 1.2). Anything one person can see
 * from another (a message, a campaign listing, a creator profile) can be
 * reported, and the person or company behind it blocked. A report goes to
 * the report-content edge function, which emails the founders. Blocks are the
 * user's own rows in user_blocks (migration 179); screens hide what comes
 * from a blocked person or company.
 */
import * as Haptics from 'expo-haptics';
import { create } from 'zustand';

import { dialog } from '../components/v2/Dialog';
import { toast } from '../components/v2/Toast';
import { supabase } from './supabase';

export type ReportKind = 'message' | 'manager_message' | 'marketplace_message' | 'listing' | 'creator';
export type ReportReason = 'spam' | 'harassment' | 'sexual' | 'violence' | 'other';

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam or scam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'other', label: 'Something else' },
];

export type Block = { id: string; userId: string | null; companyId: string | null; label: string };

type BlockRow = { id: string; blocked_user_id: string | null; blocked_company_id: string | null; label: string | null };

// user_blocks lands with migration 179; the generated types catch up on the next regen.
type Untyped = { from: (t: string) => any };
const db = supabase as unknown as Untyped;

type BlockState = {
  blocks: Block[];
  users: ReadonlySet<string>;
  companies: ReadonlySet<string>;
  loadedFor: string | null;
  load: (userId: string) => Promise<void>;
  set: (blocks: Block[]) => void;
  reset: () => void;
};

function index(blocks: Block[]) {
  return {
    blocks,
    users: new Set(blocks.map((b) => b.userId).filter((v): v is string => !!v)),
    companies: new Set(blocks.map((b) => b.companyId).filter((v): v is string => !!v)),
  };
}

export const useBlocks = create<BlockState>((set, get) => ({
  blocks: [],
  users: new Set<string>(),
  companies: new Set<string>(),
  loadedFor: null,
  load: async (userId) => {
    if (get().loadedFor !== userId) set({ ...index([]), loadedFor: userId });
    const { data, error } = await db.from('user_blocks').select('id, blocked_user_id, blocked_company_id, label').eq('blocker_id', userId);
    if (error || get().loadedFor !== userId) return;
    set(index(((data ?? []) as BlockRow[]).map((r) => ({ id: r.id, userId: r.blocked_user_id, companyId: r.blocked_company_id, label: r.label ?? '' }))));
  },
  set: (blocks) => set(index(blocks)),
  reset: () => set({ ...index([]), loadedFor: null }),
}));

export async function reportContent(kind: ReportKind, targetId: string, reason: ReportReason): Promise<void> {
  const { error } = await supabase.functions.invoke('report-content', { body: { kind, target_id: targetId, reason } });
  if (error) throw error;
}

export async function block(target: { userId?: string | null; companyId?: string | null; label: string }): Promise<void> {
  const row = target.userId ? { blocked_user_id: target.userId, label: target.label } : { blocked_company_id: target.companyId, label: target.label };
  const { data, error } = await db.from('user_blocks').insert(row).select('id, blocked_user_id, blocked_company_id, label').single();
  // Already blocked counts as done.
  if (error && (error as { code?: string }).code !== '23505') throw error;
  if (!data) return;
  const r = data as BlockRow;
  const state = useBlocks.getState();
  state.set([...state.blocks, { id: r.id, userId: r.blocked_user_id, companyId: r.blocked_company_id, label: r.label ?? '' }]);
}

/** Deletes a message: your own, or any in a company you manage (migration 277). */
export async function deleteMessage(kind: 'message' | 'manager_message' | 'marketplace_message', id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_message' as never, { p_kind: kind, p_id: id } as never);
  if (error) throw error;
}

/** Asks first, then deletes. */
export function confirmDeleteMessage(kind: 'message' | 'manager_message' | 'marketplace_message', id: string, onDeleted: () => void): void {
  dialog.alert('Delete message?', undefined, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Delete',
      style: 'destructive',
      onPress: () => {
        deleteMessage(kind, id).then(
          () => {
            done('Deleted');
            onDeleted();
          },
          () => toast.error('Could not delete. Try again.'),
        );
      },
    },
  ]);
}

/** A send refused because a block stands between the two people (migration 277). */
export function isBlockedError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { message?: string }).message === 'blocked';
}

export async function unblock(id: string): Promise<void> {
  const { error } = await db.from('user_blocks').delete().eq('id', id);
  if (error) throw error;
  const state = useBlocks.getState();
  state.set(state.blocks.filter((b) => b.id !== id));
}

function done(message: string): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  toast.success(message);
}

export type ReportTarget = {
  kind: ReportKind;
  targetId: string;
  /** The person or company that can be blocked from here, with the name to show. */
  block?: { userId?: string | null; companyId?: string | null; label: string } | null;
  /** After a block: close the thing that is now hidden. */
  onBlocked?: () => void;
};

function askReason(t: ReportTarget): void {
  dialog.choose(
    'Report',
    REPORT_REASONS.map((r) => ({
      label: r.label,
      onPress: () => {
        reportContent(t.kind, t.targetId, r.value).then(
          () => done('Reported'),
          () => toast.error('Could not report. Try again.'),
        );
      },
    })),
  );
}

function runBlock(t: ReportTarget): void {
  const target = t.block;
  if (!target) return;
  block(target).then(
    () => {
      done(`${target.label || 'They'} blocked`);
      t.onBlocked?.();
    },
    () => toast.error('Could not block. Try again.'),
  );
}

/** Report, or block the person or company behind it. */
export function openReport(t: ReportTarget): void {
  const canBlock = !!t.block && (!!t.block.userId || !!t.block.companyId);
  if (!canBlock) {
    askReason(t);
    return;
  }
  const name = t.block?.label?.trim();
  dialog.choose(name || undefined, [
    { label: 'Report', icon: 'flag', tone: 'amber', onPress: () => askReason(t) },
    { label: name ? 'Block' : 'Block them', icon: 'block', danger: true, onPress: () => runBlock(t) },
  ]);
}
