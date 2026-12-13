// Everyone agrees to the Noni Terms once, before they message or post: App Review
// (Guideline 1.2) wants terms with a no tolerance line accepted before any user
// content. The sheet does not close until the person agrees or signs out. Kept
// in terms_acceptances with the version (migration 187).
import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { TERMS_URL } from '../../lib/admin-settings-api';
import { useAuth } from '../../lib/auth';
import { TERMS_VERSION } from '../../lib/legal';
import { supabase } from '../../lib/supabase';
import { color } from '../../theme/v2';
import { Button, Sheet } from '../v2';
import { toast } from '../v2/Toast';

type Untyped = {
  from: (t: string) => {
    select: (c: string) => { eq: (k: string, v: string) => { eq: (k: string, v: string) => { limit: (n: number) => Promise<{ data: unknown[] | null; error: unknown }> } } };
  };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }>;
};
const db = supabase as unknown as Untyped;

/** Mount once inside CompanyOverlays. */
export function TermsGate() {
  const { session, profile, signOut } = useAuth();
  const userId = session?.user?.id ?? null;
  const ready = !!userId && !!profile;
  /** The account that still has to agree; the sheet shows only while it is the one signed in. */
  const [needFor, setNeedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = ready && !!userId && needFor === userId;

  useEffect(() => {
    if (!ready || !userId) return;
    let live = true;
    void db
      .from('terms_acceptances')
      .select('id')
      .eq('user_id', userId)
      .eq('version', TERMS_VERSION)
      .limit(1)
      .then(({ data, error }) => {
        // A failed read never locks anyone out: the sheet comes back on the next open.
        if (live && !error && (data ?? []).length === 0) setNeedFor(userId);
      });
    return () => {
      live = false;
    };
  }, [ready, userId]);

  const agree = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const manager = profile.role !== 'creator' && !!profile.active_company_id;
      let res = await db.rpc('accept_terms', manager
        ? { p_audience: 'company', p_version: TERMS_VERSION, p_company_id: profile.active_company_id }
        : { p_audience: 'creator', p_version: TERMS_VERSION });
      // A manager without admin rights on the company still agrees for their own account.
      if (res.error && manager) res = await db.rpc('accept_terms', { p_audience: 'creator', p_version: TERMS_VERSION });
      if (res.error) throw res.error;
      setNeedFor(null);
    } catch {
      toast.error('Could not save that. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => undefined}
      title="Noni Terms"
      fixed
      footer={
        <>
          <Button label="Sign out" variant="quiet" onPress={() => void signOut()} />
          <Button label="Agree" disabled={busy} onPress={() => void agree()} />
        </>
      }
    >
      <View style={{ gap: 12, paddingTop: 4 }}>
        <Text style={{ fontSize: 16, lineHeight: 22, color: color.ink }}>
          No objectionable content and no abusive users. Reported content is reviewed within 24 hours and removed, and the people who post it are removed.
        </Text>
        <Text accessibilityRole="link" onPress={() => void Linking.openURL(TERMS_URL).catch(() => undefined)} style={{ fontSize: 16, fontWeight: '700', color: color.blue }}>
          Read the Terms
        </Text>
      </View>
    </Sheet>
  );
}
