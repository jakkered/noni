import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { AnalyticsScreen } from '../../../components/admin/v2/analytics/AnalyticsScreen';
import { sampleTeam } from '../../../lib/v2-preview-data';
import { useV2Data } from '../../../lib/v2-posts';

/** Dev only. ?stripe=0|1 &app=0|1 set what the company connected; ?fin=0|1 &su=0|1 set the manager access toggles; ?empty=1 is a company with nothing posted yet. */
export default function AnalyticsPreview() {
  const router = useRouter();
  const q = useLocalSearchParams<{ stripe?: string; app?: string; fin?: string; su?: string; empty?: string; team?: string; tab?: string; wk?: string }>();
  useEffect(() => {
    const stripe = q.stripe !== '0';
    useV2Data.setState({
      salesConnected: stripe,
      accountsConnected: q.app !== '0',
      previewAccess: { viewFinancials: q.fin !== '0', viewSignups: q.su !== '0' },
      ...(q.empty === '1' ? { posts: [], days: [], creators: [] } : {}),
      ...(q.team === '1' ? sampleTeam() : {}),
      // &wk=1: a Monday to Friday campaign.
      ...(q.wk === '1' ? { postDays: [1, 2, 3, 4, 5] } : {}),
    });
  }, [q.stripe, q.app, q.fin, q.su, q.empty, q.team, q.wk]);
  return (
    <AnalyticsScreen
      openTab={q.tab}
      onReview={() => undefined}
      onMessage={() => undefined}
      onNudge={async () => undefined}
      onCreator={(id) => router.push({ pathname: '/dev-preview/creator/[id]', params: { id } })}
      onPost={(id) => router.push({ pathname: '/dev-preview/brief-post/[id]', params: { id } })}
    />
  );
}
