import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { Celebration } from '../../components/admin/v2/newbrief/Celebration';
import { DoneScreen } from '../../components/creator/v2/campaign/DoneScreen';
import { ReadyScreen } from '../../components/creator/v2/campaign/ReadyScreen';
import { Accepted } from '../../components/creator/v2/campaign/Accepted';
import { AccountsGuide } from '../../components/creator/v2/campaign/AccountsGuide';
import { PicksHome } from '../../components/creator/v2/campaign/PicksHome';
import { PREVIEW_FEED } from '../../lib/marketplace-preview';
import { CampaignPath } from '../../components/creator/v2/campaign/CampaignPath';
import { SubmitView } from '../../components/creator/v2/campaign/SubmitView';
import { WaitingHome } from '../../components/creator/v2/campaign/WaitingHome';
import { WarmupGuide } from '../../components/creator/v2/campaign/WarmupGuide';
import { HomeHeader } from '../../components/creator/v2/HomeHeader';
import { campaignSteps } from '../../components/creator/v2/setup/SetupChecklist';
import { Screen } from '../../components/v2';
import { deriveSetupState } from '../../lib/setup';

const COMPANY = { id: 'inkbound', name: 'Inkbound AI', logoPath: null };
const PHRASES = ['college soccer recruiting', 'how to go d1 soccer', 'd1 soccer', 'college soccer', 'how to email college coach', 'soccer highlight video'];

// Dev only: a first campaign from applying to posting.
// ?v=waiting | accepted | warmed | path (&done=N, &review=1) | accounts (&p=N) | warmup (&p=N) | submit (&s=connected|ready|pending|sent)
export default function Preview() {
  const { v = 'path', done, review, s, p } = useLocalSearchParams<{ v?: string; done?: string; review?: string; s?: string; p?: string }>();
  const [n, setN] = useState(Number(done ?? 1));
  const page = Number(p ?? 0);
  const none = () => undefined;

  if (v === 'picks') return <PicksHome preview={s === 'none' ? [] : PREVIEW_FEED} />;
  if (v === 'warmed') return <Celebration big title="All warmed up!" sub="Time to upload your fyp's!" action={{ label: 'Continue', onPress: none }} />;
  if (v === 'ready') return <ReadyScreen onStart={none} />;
  if (v === 'accepted') return <Accepted company={COMPANY} onStart={none} />;
  if (v === 'done') return <DoneScreen title="Profile complete!" onDone={none} />;
  if (v === 'accounts') {
    return (
      <AccountsGuide
        company="Inkbound AI"
        usernames={['elan.collegerecruiting', 'elan.d1recruit', 'recruitingwithelan']}
        names={['Elan | College Recruiting']}
        instagramBio={'Helping you get recruited to play college soccer\nFree recruiting tips every day'}
        tiktokBio=""
        link="https://inkbound.ai/elan"
        photoUrl={null}
        exampleUrl={s === 'mock' ? null : 'https://picsum.photos/seed/noni-profile/780/1688'}
        onCopy={none}
        onSavePhoto={none}
        onBack={none}
        onDone={none}
        startPage={page}
      />
    );
  }
  if (v === 'warmup') return <WarmupGuide niche="college soccer recruiting" onBack={none} onDone={none} startPage={page} />;
  if (v === 'submit') {
    const connected = s !== undefined;
    const filled = s === 'ready' || s === 'pending' || s === 'sending';
    return (
      <SubmitView
        accounts={[
          { key: 'tiktok', name: 'TikTok', ask: '30 to 60 seconds scrolling your For You page', connected, title: 'Elan College Recruiting', atName: '@elan.recruiting', avatar: 'https://picsum.photos/seed/noni-tt/200', recording: filled ? 'picked' : 'none', follow: { state: 'read', count: 23 } },
          { key: 'instagram', name: 'Instagram', ask: '30 to 60 seconds scrolling your Explore tab', connected, title: 'Elan College Recruiting', atName: '@elan.recruiting', avatar: 'https://picsum.photos/seed/noni-ig/200', recording: filled ? 'picked' : 'none', follow: { state: 'read', count: 12 } },
        ]}
        status={s === 'pending' ? 'pending' : null}
        sent={s === 'sent'}
        sending={s === 'sending'}
        working={s === 'preparing' ? ['tiktok'] : []}
        onConnect={none}
        onChange={none}
        onPick={none}
        onSubmit={none}
        onDone={none}
      />
    );
  }

  const header = (
    <View20>
      <HomeHeader name="Elan" unread={3} chips={false} profileButton onProfile={none} onBell={none} />
    </View20>
  );
  if (v === 'waiting') {
    return (
      <Screen>
        {header}
        {/* &p=N: N applications out. */}
        <WaitingHome applied={['Inkbound AI', 'Lumen Skin', 'Stride Club', 'Driftwood', 'Orbit Fitness', 'Northwind Coffee', 'Paper Kite', 'Tidal', 'Fable Books', 'Kiln Studio', 'Quill', 'Harbor', 'Mossy', 'Peak Protein'].slice(0, Math.max(1, Number(p ?? 1))).map((name, i) => ({ id: `c${i}`, name, logoPath: null }))} onBrowse={none} />
      </Screen>
    );
  }
  const base = campaignSteps(deriveSetupState(null, null, { full: true, profileReady: true, legalReady: true, agreement: 'to_sign', invited: false, applicationId: null, listingId: null }));
  const steps = base.map((st, i) => ({ ...st, done: i < n, waiting: !!review && i === base.length - 1 && i >= n }));
  return (
    <Screen>
      {header}
      <CampaignPath company={COMPANY} steps={steps} onStep={() => setN((x) => Math.min(base.length, x + 1))} />
    </Screen>
  );
}

function View20({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>{children}</View>;
}
