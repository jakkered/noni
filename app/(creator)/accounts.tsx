// Accounts (Settings): the TikTok and Instagram linked for each campaign, with
// the link page for a first link, a reconnect or a change. Linking runs on
// Upload-Post's page; the app watches while it is open and closes it the
// moment the account shows linked. A change unlinks the old account first, so
// the page starts empty and can only end on the account picked there.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useFocusEffect, useRouter } from 'expo-router';

import { AccountsView, type AccountPlatform, type CampaignAccounts } from '../../components/creator/v2/settings/AccountsView';
import { Button, Sheet, tap } from '../../components/v2';
import { toast } from '../../components/v2/Toast';
import { getSocialConnectStatusAll, getSocialConnectUrl, unlinkSocialAccount, type CompanySocialStatus } from '../../lib/admin-api';
import { useAuth } from '../../lib/auth';
import { useCompany } from '../../lib/company-context';
import { refreshSetupState } from '../../lib/setup';
import { parseSocialAccount } from '../../lib/social-accounts';
import { color, text } from '../../theme/v2';

const RETURN_URL = 'noni://social-connected';
// While Upload-Post's page is open: look every 1.5 s, for up to 5 minutes.
const WATCH_MS = 1500;
const WATCH_MAX = 200;
// After the page closes, Upload-Post can take a beat to report the link.
const AFTER_CLOSE = 5;

type Target = { companyId: string; platform: AccountPlatform };

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function linked(rows: CompanySocialStatus[] | null, t: Target): boolean {
  const row = rows?.find((r) => r.company_id === t.companyId);
  return parseSocialAccount(row?.social_accounts?.[t.platform]).connected;
}

export default function CreatorAccounts() {
  const router = useRouter();
  const { profile } = useAuth();
  const { creatorCompanies, enterCompany } = useCompany();
  const meId = profile?.id ?? null;

  const [rows, setRows] = useState<CompanySocialStatus[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<Target | null>(null);
  const [cheer, setCheer] = useState<Target | null>(null);
  const [proFor, setProFor] = useState<string | null>(null);

  const alive = useRef(true);
  // The connect running now; a newer tap or leaving the screen ends the older one.
  const run = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      run.current += 1;
    };
  }, []);

  const load = useCallback(async (): Promise<CompanySocialStatus[] | null> => {
    try {
      const next = await getSocialConnectStatusAll();
      if (alive.current) {
        setRows(next);
        setFailed(false);
      }
      return next;
    } catch {
      if (alive.current) setFailed(true);
      return null;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Back in the app from anywhere (the Instagram app, Settings): read again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load();
    });
    return () => sub.remove();
  }, [load]);

  /** Both linked for a campaign: its setup is told. */
  const settle = (next: CompanySocialStatus[] | null, companyId: string) => {
    const row = next?.find((r) => r.company_id === companyId);
    if (!row || !meId) return;
    const tiktok = parseSocialAccount(row.social_accounts.tiktok);
    const instagram = parseSocialAccount(row.social_accounts.instagram);
    if (!tiktok.connected || !instagram.connected) return;
    void refreshSetupState(companyId, meId).catch(() => undefined);
  };

  const connect = async (t: Target) => {
    const mine = ++run.current;
    const current = () => alive.current && run.current === mine;
    // A page still open from an earlier tap is closed first, so a stuck button always starts over.
    WebBrowser.dismissAuthSession();
    setBusy(t);
    try {
      if (linked(rows, t)) {
        const left = await unlinkSocialAccount(t.platform, t.companyId);
        if (alive.current) setRows((was) => was?.map((r) => (r.company_id === t.companyId ? { ...r, social_accounts: left.social_accounts } : r)) ?? was);
        if (meId) void refreshSetupState(t.companyId, meId).catch(() => undefined);
        if (!current()) return;
      }
      const url = await getSocialConnectUrl(t.platform, t.companyId);
      if (!current()) return;
      let closed = false;
      let isLinked = false;
      let last: CompanySocialStatus[] | null = null;
      // Both open in a clean browser. A TikTok login kept in Safari linked the old account again on every change (Fabri, 2026-12-14); site data left there left Instagram's page blank (Jake, 2026-12-11).
      const session = WebBrowser.openAuthSessionAsync(url, RETURN_URL, { preferEphemeralSession: true }).finally(() => {
        closed = true;
      });
      // While the page is open: the moment the account shows linked, close it for them.
      for (let i = 0; i < WATCH_MAX && !closed && current(); i += 1) {
        await wait(WATCH_MS);
        if (closed || !current()) break;
        last = await load();
        if (linked(last, t)) {
          isLinked = true;
          WebBrowser.dismissAuthSession();
          break;
        }
      }
      const result = await session.catch(() => null);
      for (let i = 0; i < AFTER_CLOSE && !isLinked && current(); i += 1) {
        last = await load();
        if (linked(last, t)) isLinked = true;
        else await wait(WATCH_MS);
      }
      if (!current()) return;
      if (isLinked) {
        settle(last, t.companyId);
        tap();
        setCheer(t);
        setTimeout(() => {
          if (alive.current) setCheer((c) => (c === t ? null : c));
        }, 2400);
      }
      // Instagram links only a professional account: say how, once they tried and it did not take.
      else if (t.platform === 'instagram' && result?.type !== 'cancel') setProFor(t.companyId);
    } catch (e) {
      if (current()) toast.error(e instanceof Error && e.message ? e.message : 'Could not open that. Try again.');
    } finally {
      if (current()) setBusy(null);
    }
  };

  // The campaigns in the order the app lists them; one the server has not answered for yet reads as not linked.
  const campaigns: CampaignAccounts[] | null =
    rows === null
      ? null
      : creatorCompanies.map((c) => {
          const row = rows.find((r) => r.company_id === c.companyId);
          return {
            id: c.companyId,
            name: c.name,
            logoPath: c.logoPath,
            tiktok: parseSocialAccount(row?.social_accounts?.tiktok),
            instagram: parseSocialAccount(row?.social_accounts?.instagram),
            sentBack: !!row?.sent_back,
          };
        });

  return (
    <>
      <AccountsView
        campaigns={campaigns}
        failed={failed}
        onRetry={() => void load()}
        busy={busy}
        cheer={cheer}
        onConnect={(companyId, platform) => void connect({ companyId, platform })}
        onFix={async (companyId) => {
          try {
            await enterCompany(companyId);
            router.push('/(creator)/setup/submit');
          } catch {
            toast.error('Could not open that campaign. Try again.');
          }
        }}
        onBack={() => router.back()}
      />

      <Sheet
        open={proFor !== null}
        onClose={() => setProFor(null)}
        title="Switch to a professional account"
        footer={
          <Button
            label="Try again"
            onPress={() => {
              const companyId = proFor;
              setProFor(null);
              if (companyId) void connect({ companyId, platform: 'instagram' });
            }}
          />
        }
      >
        <Text style={[text.body, { color: color.grey4 }]}>In Instagram: Settings, Account type and tools, Switch to professional account, Creator.</Text>
      </Sheet>
    </>
  );
}
