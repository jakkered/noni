// Settings: the manager's account and the active company's team. Pushed from
// the Analytics gear (or a billing push); back returns to where it opened.
// Brand Brain, features, team permissions and billing live on the web console.
import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import {
  ActionButton,
  CircleButton,
  SettingsCard,
  SettingsRow,
  SheetBody,
} from '../../components/admin/v2/settings/SettingsParts';
import { InvitePersonSheet } from '../../components/admin/v2/review/InviteCreatorsSheet';
import { CompanyMark } from '../../components/shared/CompanyMark';
import { Avatar, Button, Icon, Press, Screen, Sheet, Skeleton, Toggle } from '../../components/v2';
import { toast } from '../../components/v2/Toast';
import {
  SoleAdminError,
  checkCanDeleteAccount,
  deleteMyAccount,
  getNotificationPrefs,
  prefOn,
  setNotificationPref,
  type HandoverCompany,
  type NotificationCategory,
  type NotificationPrefs,
  type Successors,
} from '../../lib/account-api';
import {
  PRIVACY_URL,
  TERMS_URL,
  fetchCompanySettings,
  inviteManager,
  listPendingManagerInvites,
  listTeam,
  type CompanySettingsSummary,
  type InvitedManager,
  type TeamMember,
} from '../../lib/admin-settings-api';
import { modesForProfile } from '../../lib/active-mode';
import { useAuth } from '../../lib/auth';
import { useCompany } from '../../lib/company-context';
import { sideLabel, sideForRole } from '../../lib/companies-api';
import { BlockedSheet } from '../../components/shared/Blocked';
import { useBlocks } from '../../lib/moderation';
import { contactSupport } from '../../lib/support';
import { color, radius, shadow, space, text } from '../../theme/v2';


type OpenSheet = 'team' | 'inviteManager' | 'theme' | 'terms' | 'signout' | 'delete' | 'blocked' | null;

/** One switch covers every push category. */
const ALL_CATEGORIES: NotificationCategory[] = ['submissions', 'reviews', 'messages', 'live', 'streaks', 'briefs', 'reminders', 'earnings'];

type DeleteState =
  | { kind: 'checking' }
  | { kind: 'ready' }
  | { kind: 'blocked'; companies: HandoverCompany[] }
  | { kind: 'error'; message: string };

/** Shimmer block inside a white card: grey fill, no card shadow or margin. */
const skel = { backgroundColor: color.grey1, marginBottom: 0, boxShadow: 'none' } as const;

function roleLabel(role: TeamMember['role']): string {
  return role === 'company_admin' ? 'Admin' : 'Manager';
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export default function SettingsScreen() {
  const router = useRouter();
  const { profile, refreshManagerAccess, setActiveMode, signOut } = useAuth();
  const { active, summaryRows, openSwitcher } = useCompany();
  const companyId = profile?.active_company_id;

  const [summary, setSummary] = useState<CompanySettingsSummary | null>(null);
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [pending, setPending] = useState<InvitedManager[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [open, setOpen] = useState<OpenSheet>(null);
  const blockedCount = useBlocks((b) => b.blocks.length);

  const load = useCallback(async () => {
    if (!companyId || !profile) return;
    setLoadError(false);
    void refreshManagerAccess();
    try {
      const [s, t, p, inv] = await Promise.all([
        fetchCompanySettings(companyId),
        listTeam(companyId),
        getNotificationPrefs(profile.id).catch(() => ({}) as NotificationPrefs),
        listPendingManagerInvites(companyId),
      ]);
      setSummary(s);
      setTeam(t);
      setPrefs(p);
      setPending(inv);
    } catch {
      setLoadError(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, profile?.id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const company = summary?.name ?? active?.name ?? 'your company';
  const canSwitch = summaryRows.length > 1;
  // The creator side with no campaign yet has no row in the switcher: this is its way in.
  const canCreate = !!profile && modesForProfile(profile).includes('creator');
  // Only an admin invites campaign managers: the company's admin or Noni's.
  // A manager never does, whatever permissions their seat carries.
  const canInviteManagers =
    profile?.role === 'admin' || (active ? active.role === 'company_admin' : profile?.role === 'company_admin');

  const notifOn = prefs !== null && ALL_CATEGORIES.every((k) => prefOn(prefs, k));

  const setAllNotifs = async (on: boolean) => {
    const before = prefs ?? {};
    setPrefs(Object.fromEntries(ALL_CATEGORIES.map((k) => [k, on])) as NotificationPrefs);
    try {
      const results = await Promise.all(ALL_CATEGORIES.map((k) => setNotificationPref(k, on)));
      setPrefs(results[results.length - 1]);
    } catch {
      setPrefs(before);
      toast.error('Could not save that setting. Try again.', { label: 'Retry', onPress: () => void setAllNotifs(on) });
    }
  };

  return (
    <>
      <Screen
        back
        title="Settings"
        right={<CircleButton icon="help" label="Contact support" onPress={() => contactSupport('Noni campaign manager support', profile?.full_name)} />}
      >
        <View style={{ flex: 1, paddingHorizontal: space[4], paddingTop: space[2], gap: space[2] }}>
          <Animated.View entering={FadeInDown.duration(260)} style={{ marginBottom: space[1] }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, backgroundColor: color.card, borderRadius: radius.card, ...shadow.card }}>
              {companyId ? <CompanyMark companyId={companyId} name={company} logoPath={active?.logoPath ?? null} size={44} /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[text.row, { fontWeight: '700' }]}>
                  {company}
                </Text>
                <Text numberOfLines={1} style={[text.meta, { marginTop: 1 }]}>
                  {active ? (active.role === 'company_admin' ? 'Company admin' : sideLabel(sideForRole(active.role))) : 'Campaign manager'}
                </Text>
              </View>
              {canSwitch ? (
                <Press
                  accessibilityRole="button"
                  accessibilityLabel="Switch accounts"
                  onPress={openSwitcher}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 36, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: color.blueTint }}
                >
                  <Icon name="swap_horiz" size={17} color={color.blueDeep} />
                  <Text style={{ fontSize: 13, fontWeight: '700', color: color.blueDeep }}>Switch</Text>
                </Press>
              ) : null}
            </View>
          </Animated.View>

          {loadError ? (
            <Animated.View entering={FadeIn.duration(200)}>
              <Press
                accessibilityRole="button"
                onPress={() => void load()}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: radius.card, backgroundColor: color.amberTint }}
              >
                <Icon name="cloud_off" size={20} color={color.amber} />
                <Text style={[text.body, { flex: 1, color: color.amber, fontWeight: '600' }]}>Could not load. Tap to retry.</Text>
                <Icon name="refresh" size={20} color={color.amber} />
              </Press>
            </Animated.View>
          ) : null}

          <SettingsCard>
            <SettingsRow
              icon="group"
              label="Campaign managers"
              value={team ? String(team.length + pending.length) : undefined}
              onPress={() => setOpen('team')}
            />
            <SettingsRow
              icon="person"
              label="Creators"
              value={summary ? String(summary.creatorCount) : undefined}
              onPress={() => router.push('/(admin)/creators')}
            />
            <SettingsRow icon="movie" label="Reference videos" onPress={() => router.push('/(admin)/reference-videos')} />
            <SettingsRow icon="list_alt" label="Account template" last onPress={() => router.push('/(admin)/account-template')} />
          </SettingsCard>

          <SettingsCard>
            <SettingsRow
              icon="notifications"
              label="Notifications"
              last={!canCreate}
              right={
                prefs === null ? (
                  <Skeleton w={48} h={28} r={radius.pill} style={skel} />
                ) : (
                  <Toggle on={notifOn} accessibilityLabel="Notifications" onChange={(v) => void setAllNotifs(v)} />
                )
              }
            />
            {canCreate ? (
              <SettingsRow icon="swap_horiz" label="Switch to creator" last onPress={() => void setActiveMode('creator')} />
            ) : null}
          </SettingsCard>

          <SettingsCard>
            {blockedCount > 0 ? <SettingsRow icon="block" label="Blocked" value={String(blockedCount)} onPress={() => setOpen('blocked')} /> : null}
            <SettingsRow icon="notes" label="Terms and conditions" onPress={() => setOpen('terms')} />
            <SettingsRow icon="lock" label="Privacy policy" external onPress={() => void Linking.openURL(PRIVACY_URL).catch(() => toast.error('Could not open the privacy policy.'))} />
            <SettingsRow icon="arrow_forward" label="Sign out" danger onPress={() => setOpen('signout')} />
            <SettingsRow icon="delete" label="Delete account" danger last onPress={() => setOpen('delete')} />
          </SettingsCard>
        </View>
      </Screen>

      <TeamSheet
        open={open === 'team'}
        onClose={() => setOpen(null)}
        team={team}
        pending={pending}
        meId={profile?.id}
        onInvite={canInviteManagers ? () => setOpen('inviteManager') : undefined}
      />
      <InvitePersonSheet
        open={open === 'inviteManager'}
        onClose={() => setOpen(null)}
        title="Invite a manager"
        send={async (name, email) => {
          if (!companyId) throw new Error('Could not send. Try again.');
          await inviteManager(companyId, name, email);
          setPending(await listPendingManagerInvites(companyId));
        }}
      />
      <TermsSheet open={open === 'terms'} onClose={() => setOpen(null)} company={company} />
      <SignOutSheet open={open === 'signout'} onClose={() => setOpen(null)} company={company} signOut={signOut} />
      <BlockedSheet open={open === 'blocked'} onClose={() => setOpen(null)} />
      <DeleteSheet open={open === 'delete'} onClose={() => setOpen(null)} signOut={signOut} />
    </>
  );
}

function TeamSheet({
  open,
  onClose,
  team,
  pending,
  meId,
  onInvite,
}: {
  open: boolean;
  onClose: () => void;
  team: TeamMember[] | null;
  pending: InvitedManager[];
  meId?: string;
  onInvite?: () => void;
}) {
  const rows = (team?.length ?? 0) + pending.length;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Campaign managers"
      footer={onInvite ? <ActionButton tone="primary" label="Invite" onPress={onInvite} /> : undefined}
    >
      {team === null ? (
        <View style={{ gap: 12 }}>
          <Skeleton h={36} style={skel} />
          <Skeleton h={36} style={skel} />
        </View>
      ) : rows === 0 ? (
        <SheetBody>Just you so far.</SheetBody>
      ) : (
        <View>
          {team.map((m) => (
            <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
              <Avatar name={m.name} photo={m.photo} size={36} ring={false} />
              <Text numberOfLines={1} style={[text.row, { flex: 1, fontSize: 16 }]}>
                {m.name}
                {m.id === meId ? <Text style={{ color: color.grey4, fontWeight: '400' }}> (you)</Text> : null}
              </Text>
              <View style={{ height: 24, paddingHorizontal: 10, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: m.role === 'company_admin' ? color.blueTint : color.grey1 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: m.role === 'company_admin' ? color.blueDeep : color.grey4 }}>{roleLabel(m.role)}</Text>
              </View>
            </View>
          ))}
          {pending.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
              <View style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="schedule" size={18} color={color.grey4} />
              </View>
              <Text numberOfLines={1} style={[text.body, { flex: 1, color: color.grey4 }]}>
                {p.email}
              </Text>
              <View style={{ height: 24, paddingHorizontal: 10, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: color.amberTint }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: color.amber }}>Invited</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}

function TermsSheet({ open, onClose, company }: { open: boolean; onClose: () => void; company: string }) {
  const terms: Array<[string, string]> = [
    ['Your account', `You use Noni on behalf of ${company}. The company admin can grant or remove your access at any time.`],
    ['Content and approvals', 'Approving a post posts it automatically to the creator\'s TikTok and Instagram. Review every post before you approve it.'],
    ['Data', 'Analytics come from the connected platforms. Noni stores only what it needs to run briefs, reviews and messages.'],
    ['Leaving', 'Deleting your account removes your sign-in, your profile and your preferences. Posts, creators and company data stay with the company.'],
  ];
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Terms and conditions"
      footer={
        <>
          <Button variant="quiet" label="Full terms" onPress={() => void Linking.openURL(TERMS_URL).catch(() => toast.error('Could not open the terms.'))} />
          <Button label="Done" onPress={onClose} />
        </>
      }
    >
      <View style={{ gap: 14 }}>
        {terms.map(([h, b]) => (
          <View key={h}>
            <Text style={{ fontSize: 12, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase', color: color.grey4 }}>{h}</Text>
            <Text style={[text.body, { marginTop: 4, lineHeight: 21 }]}>{b}</Text>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function SignOutSheet({ open, onClose, company, signOut }: { open: boolean; onClose: () => void; company: string; signOut: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await signOut();
    } catch (e) {
      setBusy(false);
      toast.error(errorText(e, 'Could not sign out. Try again.'));
    }
  };
  return (
    <Sheet
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="Sign out?"
      footer={
        <>
          <ActionButton tone="quiet" label="Stay" disabled={busy} onPress={onClose} />
          <ActionButton label="Sign out" busyLabel="Signing out" busy={busy} onPress={() => void run()} />
        </>
      }
    >
      <SheetBody>{`Posts waiting for ${company} stay in the queue. Sign back in anytime with the same email.`}</SheetBody>
    </Sheet>
  );
}

function DeleteSheet({ open, onClose, signOut }: { open: boolean; onClose: () => void; signOut: () => Promise<void> }) {
  const [state, setState] = useState<DeleteState>({ kind: 'checking' });
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  /** The last admin of a company with other managers picks who takes it over. */
  const [picks, setPicks] = useState<Successors>({});

  const check = (next: Successors) => {
    setState({ kind: 'checking' });
    return checkCanDeleteAccount(next)
      .then(() => setState({ kind: 'ready' }))
      .catch((e: unknown) => {
        setState(e instanceof SoleAdminError ? { kind: 'blocked', companies: e.companies } : { kind: 'error', message: errorText(e, 'Could not check your account. Try again.') });
      });
  };

  useEffect(() => {
    if (!open) return;
    setConfirm('');
    setPicks({});
    void check({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const confirmed = confirm.trim().toUpperCase() === 'DELETE';
  const allPicked = state.kind === 'blocked' && state.companies.every((c) => !!picks[c.id]);

  const run = async () => {
    setBusy(true);
    try {
      await deleteMyAccount(picks);
      toast.success('Your account is deleted.');
      await signOut().catch(() => undefined);
    } catch (e) {
      setBusy(false);
      if (e instanceof SoleAdminError) {
        setState({ kind: 'blocked', companies: e.companies });
        return;
      }
      toast.error(errorText(e, 'Could not delete your account. Try again.'));
      setState({ kind: 'error', message: errorText(e, 'Could not delete your account. Try again.') });
    }
  };

  return (
    <Sheet
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={state.kind === 'blocked' ? 'Pick the new admin' : 'Delete your account?'}
      footer={
        state.kind === 'blocked' ? (
          <>
            <ActionButton tone="quiet" label="Keep it" onPress={onClose} />
            <ActionButton tone="primary" label="Next" disabled={!allPicked} onPress={() => void check(picks)} />
          </>
        ) : (
          <>
            <ActionButton tone="quiet" label="Keep it" disabled={busy} onPress={onClose} />
            <ActionButton
              label="Delete"
              busyLabel="Deleting"
              busy={busy}
              disabled={state.kind === 'checking' || !confirmed}
              onPress={() => void run()}
            />
          </>
        )
      }
    >
      {state.kind === 'blocked' ? (
        <Animated.View entering={FadeIn.duration(200)} style={{ gap: space[4] }}>
          {state.companies.map((c) => (
            <View key={c.id} style={{ gap: 6 }}>
              {state.companies.length > 1 ? <Text style={text.meta}>{c.name}</Text> : null}
              {c.managers.map((m) => {
                const on = picks[c.id] === m.id;
                return (
                  <Press
                    key={m.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => setPicks((p) => ({ ...p, [c.id]: m.id }))}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 52, paddingHorizontal: 14, borderRadius: radius.option, backgroundColor: on ? color.blueTint : color.grey1 }}
                  >
                    <Text style={[text.body, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{m.name}</Text>
                    {on ? <Icon name="check" size={20} color={color.blue} /> : null}
                  </Press>
                );
              })}
            </View>
          ))}
        </Animated.View>
      ) : (
        <View>
          <SheetBody>
            This permanently deletes your sign-in, profile, messages and notification settings. Posts, creators and company data stay with the company. A company with no other manager has its listings closed. This cannot be undone.
          </SheetBody>
          <Text style={[text.meta, { marginTop: space[4], marginBottom: 6 }]}>Type DELETE to confirm</Text>
          <TextInput
            value={confirm}
            onChangeText={setConfirm}
            editable={!busy && state.kind !== 'checking'}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="DELETE"
            placeholderTextColor={color.grey3}
            accessibilityLabel="Type DELETE to confirm"
            style={{ height: 48, borderRadius: radius.option, backgroundColor: color.grey1, paddingHorizontal: 14, fontSize: 16, fontWeight: '600', color: color.ink }}
          />
          {state.kind === 'checking' ? (
            <Text style={[text.meta, { marginTop: 8 }]}>Checking your companies</Text>
          ) : state.kind === 'error' ? (
            <View style={{ marginTop: 8 }}>
              <SheetBody tone="error">{state.message}</SheetBody>
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}
