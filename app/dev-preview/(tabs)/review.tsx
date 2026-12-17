import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApplicantCard, CreatorQueueCard } from '../../../components/admin/v2/review/ReviewCards';
import { LaneEmpty } from '../../../components/admin/v2/review/ReviewStates';
import { TodayPosts } from '../../../components/admin/v2/review/TodayPosts';
import { useV2Data, type V2Post } from '../../../lib/v2-posts';
import { Chip, Seg, TabPane, useTabBarInset } from '../../../components/v2';
import type { ReviewCreatorGroup, ReviewPost } from '../../../lib/admin-review-queue';
import { PREVIEW_CREATORS } from '../../../lib/marketplace-preview';
import { color, text } from '../../../theme/v2';

const LANES = ['posts', 'music', 'accounts', 'creators'] as const;
type Lane = (typeof LANES)[number];

const post = (id: string, creatorId: string, creatorName: string, title: string, format: ReviewPost['format'], take: number, ageLabel: string): ReviewPost => ({
  id,
  creatorId,
  creatorName,
  title,
  format,
  mediaPath: null,
  mediaFormat: format === 'Slideshow' ? 'photo_carousel' : 'video',
  take,
  submittedAt: null,
  ageLabel,
});

const GROUPS: ReviewCreatorGroup[] = [
  {
    creatorId: 'fab',
    name: 'Fabrizio',
    photo: null,
    posts: [
      post('r1', 'fab', 'Fabrizio', 'The pass map that got me a trial', 'Reel', 2, '12m'),
      post('r2', 'fab', 'Fabrizio', 'Recovery speed: the stat nobody films', 'Reel', 1, '1h'),
      post('r3', 'fab', 'Fabrizio', 'What coaches look at first', 'Slideshow', 1, '2h'),
    ],
  },
  {
    creatorId: 'elan',
    name: 'Elan',
    photo: null,
    posts: [
      post('r4', 'elan', 'Elan', 'How to film a full match on a phone', 'Slideshow', 1, '35m'),
      post('r5', 'elan', 'Elan', '5 things film reveals that your coach misses', 'Reel', 1, '3h'),
    ],
  },
  {
    creatorId: 'jacob',
    name: 'Jacob',
    photo: null,
    posts: [post('r6', 'jacob', 'Jacob', 'How to send film a coach actually opens', 'Reel', 1, '4h')],
  },
];

type Applicant = (typeof PREVIEW_CREATORS)[number];

/**
 * Dev only: the Review tab with a sample queue.
 * ?lane=posts|music|accounts|creators picks the lane, ?empty=1 empties every lane, ?today=5 shows that many approved posts under the queue.
 * An applicant opens /dev-preview/applicant.
 */
export default function ReviewPreview() {
  const insets = useSafeAreaInsets();
  const bottom = useTabBarInset();
  const router = useRouter();
  const params = useLocalSearchParams<{ lane?: string; empty?: string; today?: string }>();
  const sample = useV2Data((s) => s.posts);
  const team = useV2Data((s) => s.creators);
  const todays = sample.slice(0, Number(params.today) || 0).map((p, i): V2Post => ({ ...p, state: i === 0 ? 'Posted' : 'Approved', notPosted: i === 4, publishAt: i === 0 ? null : new Date(new Date().setHours(23, 10 * i, 0, 0)) }));
  const today = todays.length ? <TodayPosts posts={todays} creators={team} onPost={() => undefined} /> : null;
  const empty = params.empty === '1';
  const [lane, setLane] = useState<Lane>(LANES.includes(params.lane as Lane) ? (params.lane as Lane) : 'posts');
  const [applicants] = useState<Applicant[]>(() =>
    empty ? [] : PREVIEW_CREATORS.slice(0, 3).map((c, i) => ({ ...c, application_id: `a-${c.creator_id}`, application_status: 'applied' as const, applied_at: new Date(Date.now() - (i + 1) * 3 * 36e5).toISOString() })),
  );
  const groups = empty ? [] : GROUPS;
  const total = groups.reduce((n, g) => n + g.posts.length, 0);
  const waiting = total + (empty ? 0 : 2) + applicants.length;
  const briefs = () => router.push('/dev-preview/(tabs)/briefs');


  const body = () => {
    if (lane === 'creators') {
      if (applicants.length === 0) return <LaneEmpty icon="group" title="No applications waiting" />;
      return applicants.map((c) => (
        <ApplicantCard key={c.creator_id} creator={c} photo={null} onPress={() => router.push({ pathname: '/dev-preview/applicant', params: { id: c.creator_id } })} />
      ));
    }
    if (lane === 'music' && empty) return <LaneEmpty icon="music_note" title="No songs waiting" action="Open Briefs" onAction={briefs} />;
    if (lane === 'accounts' && empty) return <LaneEmpty icon="person" title="No accounts waiting" action="Open Creators" onAction={() => undefined} />;
    if (groups.length === 0 && today) return today;
    if (groups.length === 0) return <LaneEmpty icon="check_circle" title="Nothing to review" action="Open Briefs" onAction={briefs} />;
    return (
      <>
        {groups.map((g) => (
          <CreatorQueueCard key={g.creatorId} group={g} onPress={() => undefined} onPost={() => undefined} />
        ))}
        {today ? <View style={{ marginTop: 20 }}>{today}</View> : null}
      </>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top + 12 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingBottom: bottom }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 8, paddingBottom: 8 }}>
          <Text style={text.title}>Review</Text>
          <View style={{ marginTop: 4 }}>{waiting > 0 ? <Chip icon="schedule" label={`${waiting} waiting`} /> : <Chip icon="check" tone="green" label="All clear" />}</View>
        </View>
        <Seg<Lane>
          style={{ marginTop: 8, marginBottom: 16 }}
          value={lane}
          onChange={setLane}
          options={[
            { key: 'posts', label: 'Posts', count: total || undefined, tone: 'blue' },
            { key: 'music', label: 'Music', count: empty ? undefined : 1, tone: 'purple' },
            { key: 'accounts', label: 'Accounts', count: empty ? undefined : 1, tone: 'amber' },
            { key: 'creators', label: 'Applications', count: applicants.length || undefined, tone: 'green' },
          ]}
        />
        <TabPane k={lane}>{body()}</TabPane>
      </ScrollView>
    </View>
  );
}
