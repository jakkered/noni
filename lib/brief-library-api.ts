/**
 * Brief library store: the campaign manager's saved templates and outlines.
 * Local first (AsyncStorage cache, instant updates), synced with the
 * `library_briefs` table when it is reachable. Saving a Guided brief also
 * saves its Outline twin (`<id>-o`) unless `noTwin`.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { outlineLine, outlineNotesWithCta, outlineTwinId, type Brief, type BriefKind } from './brief-library';
import { liveVariants, longTextMaster } from './long-text';
import { clipsFingerprint, currentPool, livePool, parseClipPool, sayFingerprint, wantsScreen } from './post-variant';
import { ownChannel, supabase } from './supabase';
import type { Database, Json } from './types';

type Row = Database['public']['Tables']['library_briefs']['Row'];

const CACHE_KEY = (companyId: string) => `noni.library.${companyId}`;
/** A just-created brief floats to the top for this long. */
export const JUST_MADE_MS = 60_000;

export type JustMade = { ids: string[]; at: number };

export type SaveBriefInput = Partial<Brief> & { id: string; type: Brief['type']; kind: BriefKind; title: string; noTwin?: boolean; /** The Outline twin's one line. */ outlineNotes?: string; /** The call to action its creators end on. */ outlineCta?: string };

type LibState = {
  companyId: string | null;
  briefs: Brief[];
  loaded: boolean;
  justMade: JustMade | null;
  /** The table is missing or unreachable; the library runs from the local cache. */
  offline: boolean;
  load(companyId: string): Promise<void>;
  /** Saves locally at once; `synced` resolves to null when the server has it, else an error message (the save stays queued). */
  saveBrief(input: SaveBriefInput, by: { userId: string | null; name: string }): { brief: Brief; synced: Promise<string | null> };
  /** Removes locally at once; `synced` resolves to null when the server delete went through. */
  removeBrief(id: string): { synced: Promise<string | null> };
  /** Saves or deletes made while the server was unreachable, waiting to be sent. */
  pending: string[];
  deleted: string[];
  /** The copies the server wrote for a Long Text brief. Local only: the server already holds them. */
  setVariants(id: string, variants: NonNullable<Brief['variants']>): void;
  setJustMade(ids: string[]): void;
  clearJustMade(): void;
  /** Dev preview: replace the list without touching storage. */
  seed(briefs: Brief[]): void;
};

function rowToBrief(r: Row): Brief {
  return {
    id: r.id,
    type: r.type as Brief['type'],
    kind: r.kind as BriefKind,
    title: r.title,
    notes: r.notes ?? '',
    link: r.link ?? '',
    by: 'You',
    ts: new Date(r.updated_at).getTime(),
    audio: (r.audio as Brief['audio']) ?? null,
    clips: (r.clips as Brief['clips']) ?? null,
    g: (r.g as Brief['g']) ?? null,
    lt: (r.lt as Brief['lt']) ?? null,
    from: r.from_id,
    caption: r.caption ?? '',
    tags: r.tags ?? [],
    variants: variantsOf(r.variants),
    clipVariants: parseClipPool(r.clip_variants),
  };
}

function variantsOf(v: Json | null | undefined): Brief['variants'] {
  const p = v && typeof v === 'object' && !Array.isArray(v) ? (v as { for?: unknown; texts?: unknown }) : null;
  if (!p || typeof p.for !== 'string' || !Array.isArray(p.texts)) return null;
  return { for: p.for, texts: p.texts.filter((t): t is string => typeof t === 'string') };
}

function briefToRow(b: Brief, companyId: string, userId: string | null): Database['public']['Tables']['library_briefs']['Insert'] {
  return {
    id: b.id,
    company_id: companyId,
    kind: b.kind,
    type: b.type,
    title: b.title,
    notes: b.notes,
    link: b.link || null,
    created_by: userId,
    from_id: b.from,
    audio: b.audio as unknown as Json,
    clips: b.clips as unknown as Json,
    g: b.g as unknown as Json,
    lt: b.lt as unknown as Json,
    caption: b.caption || null,
    tags: b.tags,
    updated_at: new Date(b.ts).toISOString(),
  };
}

function upsert(list: Brief[], b: Brief): Brief[] {
  return list.some((x) => x.id === b.id) ? list.map((x) => (x.id === b.id ? { ...x, ...b } : x)) : [b, ...list];
}

let warned = false;
function warnOnce(e: unknown) {
  if (warned) return;
  warned = true;
  console.warn('library_briefs unavailable, running from the local cache', e instanceof Error ? e.message : e);
}

type Cache = { briefs: Brief[]; pending: string[]; deleted: string[] };

function persist(companyId: string | null, c: Cache) {
  if (!companyId) return;
  AsyncStorage.setItem(CACHE_KEY(companyId), JSON.stringify(c)).catch(() => undefined);
}

function readCache(raw: string | null): Cache | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    // Older caches were a bare list with no record of what was unsent: trust the server for those.
    if (Array.isArray(v)) return { briefs: v as Brief[], pending: [], deleted: [] };
    const c = v as Partial<Cache>;
    return { briefs: c.briefs ?? [], pending: c.pending ?? [], deleted: c.deleted ?? [] };
  } catch {
    return null;
  }
}

function errText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message;
  return String(e);
}

export const useLibStore = create<LibState>((set, get) => {
  const save = () => {
    const { companyId, briefs, pending, deleted } = get();
    persist(companyId, { briefs, pending, deleted });
  };
  const upsertRemote = async (rows: Brief[], companyId: string, userId: string | null): Promise<string | null> => {
    const { error } = await supabase.from('library_briefs').upsert(rows.map((b) => briefToRow(b, companyId, userId)));
    if (get().companyId !== companyId) return error ? errText(error) : null;
    const ids = rows.map((r) => r.id);
    if (error) {
      warnOnce(error);
      set({ pending: [...new Set([...get().pending, ...ids])], offline: true });
      save();
      return errText(error);
    }
    set({ pending: get().pending.filter((p) => !ids.includes(p)), offline: false });
    save();
    return null;
  };
  const deleteRemote = async (ids: string[], companyId: string): Promise<string | null> => {
    const { error } = await supabase.from('library_briefs').delete().in('id', ids);
    if (get().companyId !== companyId) return error ? errText(error) : null;
    if (error) {
      warnOnce(error);
      set({ deleted: [...new Set([...get().deleted, ...ids])], offline: true });
      save();
      return errText(error);
    }
    set({ deleted: get().deleted.filter((d) => !ids.includes(d)), offline: false });
    save();
    return null;
  };

  // Live: a brief a manager saves, makes or deletes reaches every open phone on the campaign at once, so a creator
  // opening it sees the change with nothing to pull. The row is read again by id (a realtime message can drop big
  // columns); coming back to the app reads the whole list again, which also covers a phone that was offline.
  let live: { companyId: string; stop: () => void } | null = null;
  const pulls = new Map<string, ReturnType<typeof setTimeout>>();
  const pull = (id: string, companyId: string) => {
    const waiting = pulls.get(id);
    if (waiting) clearTimeout(waiting);
    pulls.set(
      id,
      setTimeout(() => {
        pulls.delete(id);
        void (async () => {
          const { data } = await supabase.from('library_briefs').select('*').eq('id', id).maybeSingle();
          const st = get();
          // What this phone has just saved or deleted itself is newer than the server's copy.
          if (!data || st.companyId !== companyId || data.company_id !== companyId || st.pending.includes(id) || st.deleted.includes(id)) return;
          const fresh = rowToBrief(data);
          const had = st.briefs.find((b) => b.id === id);
          if (had && had.ts >= fresh.ts && JSON.stringify(had.clipVariants ?? null) === JSON.stringify(fresh.clipVariants ?? null) && JSON.stringify(had.variants ?? null) === JSON.stringify(fresh.variants ?? null)) return;
          set({ briefs: (had ? st.briefs.map((b) => (b.id === id ? { ...fresh, by: b.by } : b)) : [fresh, ...st.briefs]).sort((a, b) => b.ts - a.ts) });
          save();
        })().catch(() => undefined);
      }, 150),
    );
  };
  const watch = (companyId: string) => {
    if (live?.companyId === companyId) return;
    live?.stop();
    const changed = (payload: { new?: unknown }) => {
      const id = (payload.new as { id?: unknown } | undefined)?.id;
      if (typeof id === 'string') pull(id, companyId);
    };
    const channel = ownChannel(`library-briefs-${companyId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'library_briefs', filter: `company_id=eq.${companyId}` }, changed)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'library_briefs', filter: `company_id=eq.${companyId}` }, changed)
      // A delete carries only the id, so it cannot be filtered by company: one for a brief this phone does not hold is nothing.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'library_briefs' }, (payload: { old?: unknown }) => {
        const id = (payload.old as { id?: unknown } | undefined)?.id;
        if (typeof id !== 'string' || get().companyId !== companyId || !get().briefs.some((b) => b.id === id)) return;
        set({ briefs: get().briefs.filter((b) => b.id !== id), pending: get().pending.filter((x) => x !== id) });
        save();
      })
      .subscribe();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active' && get().companyId === companyId) void get().load(companyId);
    });
    live = {
      companyId,
      stop: () => {
        app.remove();
        void supabase.removeChannel(channel);
      },
    };
  };

  return {
  companyId: null,
  briefs: [],
  loaded: false,
  justMade: null,
  offline: false,
  pending: [],
  deleted: [],

  async load(companyId) {
    if (get().companyId !== companyId) set({ companyId, briefs: [], loaded: false, pending: [], deleted: [] });
    watch(companyId);
    const cached = readCache(await AsyncStorage.getItem(CACHE_KEY(companyId)).catch(() => null));
    if (cached && get().companyId === companyId && !get().loaded) set({ briefs: cached.briefs, pending: cached.pending, deleted: cached.deleted });
    try {
      const { data, error } = await supabase.from('library_briefs').select('*').eq('company_id', companyId).order('updated_at', { ascending: false });
      if (error) throw error;
      if (get().companyId !== companyId) return;
      const { pending, deleted } = get();
      // The server is the truth; only saves this device made offline ride on top of it.
      const unsent = get().briefs.filter((b) => pending.includes(b.id));
      const remote = (data ?? []).map(rowToBrief).filter((r) => !deleted.includes(r.id) && !unsent.some((u) => u.id === r.id));
      const merged = [...unsent, ...remote].sort((a, b) => b.ts - a.ts);
      set({ briefs: merged, loaded: true, offline: false });
      save();
      if (unsent.length) void upsertRemote(unsent, companyId, null);
      if (deleted.length) void deleteRemote(deleted, companyId);
      // A slideshow cannot open until its slides are reworded, so one that has none yet is asked for now, one at a
      // time, while the list is being looked at: the wait is over before anyone opens it.
      void (async () => {
        for (const b of remote) {
          if (get().companyId !== companyId) return;
          if (b.kind === 'Guided' && wantsScreen(b) && !currentPool(b)) await ensureClipVariants(b.id);
        }
      })();
    } catch (e) {
      warnOnce(e);
      if (get().companyId === companyId) set({ loaded: true, offline: true });
    }
  },

  saveBrief(input, by) {
    const { companyId } = get();
    const now = Date.now();
    const prev = get().briefs.find((b) => b.id === input.id);
    const { noTwin, outlineNotes, outlineCta, ...rest } = input;
    const brief: Brief = {
      notes: '',
      link: '',
      audio: null,
      clips: null,
      g: null,
      lt: null,
      from: null,
      caption: '',
      tags: [],
      ...prev,
      ...rest,
      by: by.name,
      ts: now,
    };
    let list = upsert(get().briefs, brief);
    const rows: Brief[] = [brief];
    if (brief.kind === 'Guided' && !noTwin) {
      const had = get().briefs.find((b) => b.id === outlineTwinId(brief.id));
      // Notes the manager wrote on the outline stay; a script dump from before is replaced.
      const kept = had && had.notes.trim() && !/^Search: /.test(had.notes) ? had.notes : null;
      const twin: Brief = {
        ...(had ?? brief),
        id: outlineTwinId(brief.id),
        type: brief.type,
        kind: 'Outline',
        title: brief.title,
        notes: outlineNotesWithCta(kept ?? outlineNotes ?? outlineLine(brief.title), outlineCta ?? (had ? /^CTA: (.*)$/m.exec(had.notes)?.[1] : null)),
        link: brief.link,
        audio: null,
        clips: null,
        g: null,
        lt: null,
        caption: '',
        tags: [],
        from: brief.id,
        by: by.name,
        ts: now - 1,
      };
      list = upsert(list, twin);
      rows.push(twin);
    }
    const ids = rows.map((r) => r.id);
    set({ briefs: list, pending: [...new Set([...get().pending, ...ids])], deleted: get().deleted.filter((d) => !ids.includes(d)) });
    save();
    const synced = companyId ? upsertRemote(rows, companyId, by.userId) : Promise.resolve('No company selected');
    // A saved Long Text is the master: its copies for creators are written as soon as the server has it.
    if (brief.type === 'Long Text' && brief.kind === 'Guided') void synced.then((err) => (err ? [] : ensureLongTextVariants(brief.id)));
    // Any other guided post gets its pool of orders and rewordings the same way.
    else if (brief.kind === 'Guided') void synced.then((err) => (err ? 'none' : ensureClipVariants(brief.id)));
    return { brief, synced };
  },

  removeBrief(id) {
    const { companyId } = get();
    // A Guided brief takes its Outline twin with it.
    const ids = get().briefs.filter((b) => b.id === id || b.from === id).map((b) => b.id);
    if (!ids.includes(id)) ids.push(id);
    set({ briefs: get().briefs.filter((b) => !ids.includes(b.id)), pending: get().pending.filter((p) => !ids.includes(p)), deleted: [...new Set([...get().deleted, ...ids])] });
    save();
    return { synced: companyId ? deleteRemote(ids, companyId) : Promise.resolve('No company selected') };
  },

  setVariants(id, variants) {
    set({ briefs: get().briefs.map((b) => (b.id === id ? { ...b, variants } : b)) });
    save();
  },
  setJustMade(ids) {
    set({ justMade: { ids, at: Date.now() } });
  },
  clearJustMade() {
    set({ justMade: null });
  },
  seed(briefs) {
    set({ briefs, loaded: true, companyId: get().companyId ?? 'preview' });
  },
  };
});

export function libFind(id: string | undefined | null): Brief | undefined {
  if (!id) return undefined;
  return useLibStore.getState().briefs.find((b) => b.id === id);
}

/** The just-made highlight while it is fresh. */
export function freshJustMade(jm: JustMade | null): JustMade | null {
  return jm && Date.now() - jm.at < JUST_MADE_MS ? jm : null;
}

const variantRuns = new Map<string, Promise<string[]>>();

/**
 * Makes sure a saved Long Text brief has copies for its current text, and
 * puts them on the brief in the store. The manager's save asks; a creator's
 * app asks again when it opens a brief that has none yet. One request per
 * brief and text at a time. Never throws: with no copies the master is used.
 */
export function ensureLongTextVariants(briefId: string): Promise<string[]> {
  const brief = useLibStore.getState().briefs.find((b) => b.id === briefId);
  if (!brief || brief.type !== 'Long Text' || brief.kind !== 'Guided') return Promise.resolve([]);
  const have = liveVariants(brief);
  if (have.length) return Promise.resolve(have);
  const master = longTextMaster(brief);
  if (!master) return Promise.resolve([]);
  const key = `${briefId}|${master}`;
  const hit = variantRuns.get(key);
  if (hit) return hit;
  const run = supabase.functions
    .invoke<{ for?: string; texts?: string[]; error?: string }>('long-text-variants', { body: { brief_id: briefId }, timeout: 150_000 })
    .then(({ data, error }) => {
      const texts = !error && data && data.for === master && Array.isArray(data.texts) ? data.texts.filter((t) => typeof t === 'string' && /\S/.test(t)) : [];
      if (texts.length) useLibStore.getState().setVariants(briefId, { for: master, texts });
      return texts;
    })
    .catch(() => [] as string[])
    .finally(() => variantRuns.delete(key));
  variantRuns.set(key, run);
  return run;
}

/**
 * Reads one brief again and puts it in the store, so a pool the server just
 * wrote is there to use. A save this device has not sent yet stays as it is.
 * Never throws; resolves to the brief the store holds afterwards.
 */
export async function refreshBrief(briefId: string): Promise<Brief | undefined> {
  try {
    const { data } = await supabase.from('library_briefs').select('*').eq('id', briefId).maybeSingle();
    const st = useLibStore.getState();
    if (data && data.company_id === st.companyId && !st.pending.includes(briefId) && !st.deleted.includes(briefId)) {
      const fresh = rowToBrief(data);
      useLibStore.setState({ briefs: st.briefs.map((b) => (b.id === briefId ? { ...fresh, by: b.by } : b)) });
    }
  } catch {
    // Offline: the store keeps what it has.
  }
  return libFind(briefId);
}

/** 'ready': a live pool is on the brief in the store. 'pending': another run is writing it. 'none': nothing to vary, or the request failed. */
export type ClipPoolState = 'ready' | 'pending' | 'none';

const clipRuns = new Map<string, Promise<ClipPoolState>>();

/**
 * Makes sure a guided post has a pool for its current clips: which clips may
 * trade places and a few rewordings per on-screen text (lib/post-variant.ts
 * turns it into one version per creator). The manager's save asks; a
 * creator's app asks again when it opens a brief that has none yet. One
 * request per brief and clips at a time. Never throws. Without a pool, a
 * numbered list still trades places.
 */
export function ensureClipVariants(briefId: string): Promise<ClipPoolState> {
  const brief = libFind(briefId);
  if (!brief || brief.kind !== 'Guided' || brief.type === 'Long Text' || (brief.clips?.length ?? 0) < 2) return Promise.resolve<ClipPoolState>('none');
  if (currentPool(brief)) return Promise.resolve<ClipPoolState>('ready');
  const key = `${briefId}|${clipsFingerprint(brief.clips ?? [])}|${brief.type === 'Talking Head' ? sayFingerprint(brief.clips ?? []) : ''}`;
  const hit = clipRuns.get(key);
  if (hit) return hit;
  const run = supabase.functions
    .invoke<{ ok?: boolean; ready?: boolean; pending?: boolean; error?: string }>('clip-variants', { body: { brief_id: briefId }, timeout: 150_000 })
    .then(async ({ data, error }): Promise<ClipPoolState> => {
      if (error || !data) return 'none';
      if (data.pending) return 'pending';
      if (!data.ready) return 'none';
      const fresh = await refreshBrief(briefId);
      // The server calls a pool ready when it has nothing more to write for these clips, so a live one is taken as it is.
      return fresh && livePool(fresh) ? 'ready' : 'pending';
    })
    .catch((): ClipPoolState => 'none')
    .finally(() => clipRuns.delete(key));
  clipRuns.set(key, run);
  return run;
}
