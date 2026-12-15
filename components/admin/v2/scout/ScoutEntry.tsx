// The way into Scout from the manager's Creators tab: a small Find creators
// pill under the view toggle on Progress, and the Scout screen it opens. The people are read when it
// is first opened, and again each time after.
import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { useAuth } from '../../../../lib/auth';
import { loadScout, saveScoutSender, senderFrom, updateScoutCreator, type ScoutData, type ScoutStatus } from '../../../../lib/scout';
import { color, radius } from '../../../../theme/v2';
import { Icon, Press } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { ScoutScreen } from './ScoutScreen';

export function ScoutEntry({ companyId }: { companyId: string }) {
  const { profile, refreshProfile } = useAuth();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ScoutData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    loadScout(companyId).then(setData, () => setFailed(true));
  }, [companyId]);

  const move = useCallback(async (id: string, status: ScoutStatus) => {
    await updateScoutCreator(id, { status });
    setData((d) => (d ? { ...d, creators: d.creators.map((c) => (c.id === id ? { ...c, status } : c)) } : d));
  }, []);
  const saveDm = useCallback((id: string, dm: string) => {
    setData((d) => (d ? { ...d, creators: d.creators.map((c) => (c.id === id ? { ...c, dm } : c)) } : d));
    updateScoutCreator(id, { dm }).catch(() => toast.error('Could not save the message'));
  }, []);
  const saveSender = useCallback(
    async (phone: string, title: string) => {
      await saveScoutSender(phone, title);
      await refreshProfile();
    },
    [refreshProfile],
  );

  return (
    <>
      <Press
        accessibilityRole="button"
        accessibilityLabel="Find creators"
        hitSlop={8}
        onPress={() => {
          setOpen(true);
          load();
        }}
        style={{ height: 28, paddingLeft: 9, paddingRight: 11, borderRadius: radius.pill, backgroundColor: color.blueTint, flexDirection: 'row', alignItems: 'center', gap: 5 }}
      >
        <Icon name="person_add" size={15} color={color.blueDeep} />
        <Text allowFontScaling={false} style={{ fontSize: 13, lineHeight: 17, fontWeight: '700', color: color.blueDeep }}>Find creators</Text>
      </Press>
      <ScoutScreen open={open} onClose={() => setOpen(false)} data={data} failed={failed} onRetry={load} sender={senderFrom(profile)} onMove={move} onSaveDm={saveDm} onSender={saveSender} companyId={companyId} />
    </>
  );
}
