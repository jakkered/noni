// A campaign as a creator sees it: one page with the company, what a month
// pays and a short rundown, with a few example posts behind Examples. Apply
// brings up the agreement to sign: signing is the application, and it waits
// on the company's yes (migration 242). An invite, or a yes to an unsigned
// application, is signed in the same sheet and lands the creator in the
// company at once.
import { useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import {
  campaignLinks,
  coverColor,
  fitScore,
  missingToApply,
  spotsLabel,
  standing,
  type CreatorResume,
  type FeedListing,
  type ListingBrief,
  type TopPost,
} from '../../lib/marketplace';
import { color, radius, space, text } from '../../theme/v2';
import { Button, Card, Icon, IconButton, Screen, Sheet } from '../v2';
import { openReport } from '../../lib/moderation';
import { BrandButton, brandAccent } from './creator/BrandButton';
import { CampaignHead, ExamplePosts, PayCard, Requirements } from './creator/CampaignPage';
import { LogoTile } from './creator/LogoTile';
import { SignDeal } from './creator/SignDeal';
import { TopPosts, type ThumbSource } from './creator/TopPosts';
import { ThreadSheet, type ThreadSource } from './MessageThread';

export type SignResult = { status: string; start_date: string | null };

export interface ListingScreenProps {
  listing: FeedListing;
  resume: CreatorResume | null;
  /** The name on the account, offered as the signature. */
  defaultName: string;
  /** Legal details are on file (migration 181). Applying and signing wait for them. */
  legalReady?: boolean;
  /** Open the one-time legal setup. */
  onLegal?: () => void;
  /** Start on the signing step (dev preview). */
  initialStep?: Step;
  /** Sends the application, signed. The signature waits on the company's yes. */
  onApply: (signedName: string, signature: string) => Promise<SignResult>;
  /** Signs the agreement made for this creator (after an accept or an invite). */
  onSign: (signedName: string, signature: string) => Promise<SignResult>;
  onWithdraw: () => Promise<void>;
  onEditProfile: () => void;
  /** Open the company's side of the app after joining. */
  onEnterCompany: () => void;
  onBack: () => void;
  /** Unread messages from the company on this application. */
  unread?: number;
  /** The thread was opened, so the dot goes. */
  onMessagesRead?: () => void;
  /** Where the thread reads and writes (dev preview); the server by default. */
  messages?: ThreadSource;
  /** Start with the thread open (dev preview). */
  initialThread?: boolean;
  /** The company's most viewed live posts, shown with the example posts; left out when there are none. */
  topPosts?: TopPost[];
  /** Where the strip's pictures come from (dev preview); the public post link by default. */
  topPostThumb?: ThumbSource;
  /** The company's outlines, shown as example posts; Examples is left out when there are none. */
  briefs?: ListingBrief[];
  /** Start with the example posts open (dev preview). */
  initialBrief?: boolean;
  /** Start with the sign sheet open (dev preview). */
  initialApply?: boolean;
  /** Start the sign sheet on the contract (dev preview). */
  initialContract?: boolean;
  /** Opened from a campaign the creator is in, to read: the page and Back, nothing to act on. */
  readOnly?: boolean;
}

type Step = 'view' | 'sign' | 'done';

export function ListingScreen({ listing: l, resume, defaultName, legalReady = true, onLegal, initialStep = 'view', onApply, onSign, onWithdraw, onEditProfile, onEnterCompany, onBack, unread = 0, onMessagesRead, messages, initialThread = false, topPosts, topPostThumb, briefs, initialBrief = false, initialApply = false, initialContract = false, readOnly = false }: ListingScreenProps) {
  const [step, setStep] = useState<Step>('view');
  // Accepted and not signed yet: the agreement is the first thing they see.
  const [signOpen, setSignOpen] = useState(!readOnly && (l.application_status === 'offered' || initialStep === 'sign' || initialApply));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SignResult | null>(null);
  const [threadOpen, setThreadOpen] = useState(initialThread);
  const [briefOpen, setBriefOpen] = useState(initialBrief);

  const invited = l.application_status === 'invited';
  const offered = l.application_status === 'offered';
  // An invite or an accepted application carries this creator's own agreement.
  const signing = invited || offered;
  const missing = missingToApply(resume);
  const state = standing(l);

  // One signature either way: it applies, or it takes up the invite or the yes.
  const submit = async (signedName: string, signature: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await (signing ? onSign(signedName, signature) : onApply(signedName, signature));
      setResult(r);
      setSignOpen(false);
      setStep('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done' && result) {
    const joined = result.status === 'accepted';
    // The company said yes while the creator was still on the page: the agreement is next.
    const acceptedNow = result.status === 'offered';
    return (
      <Screen
        white
        footer={
          joined ? (
            <BrandButton brand={l.brand_color} label={`Open ${l.company_name}`} onPress={onEnterCompany} />
          ) : acceptedNow ? (
            <BrandButton
              brand={l.brand_color}
              label="Sign agreement"
              onPress={() => {
                setStep('view');
                setSignOpen(true);
              }}
            />
          ) : (
            <Button variant="quiet" label="Back" onPress={onBack} />
          )
        }
      >
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <View style={{ marginBottom: 20 }}>
            <LogoTile name={l.company_name} logoPath={l.logo_path} brandColor={l.brand_color} companyId={l.company_id} size={88} />
            <Animated.View entering={FadeIn.delay(160).duration(180)} style={{ position: 'absolute', right: -12, bottom: -12, width: 40, height: 40, borderRadius: radius.pill, backgroundColor: color.green, borderWidth: 4, borderColor: color.card, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={22} weight={700} color={color.white} />
            </Animated.View>
          </View>
          <Animated.Text entering={FadeInDown.delay(120).duration(260)} style={[text.title, { fontSize: 28, lineHeight: 34, textAlign: 'center' }]}>{joined ? `You are in with ${l.company_name}` : acceptedNow ? `${l.company_name} accepted you` : 'Applied'}</Animated.Text>
        </View>
      </Screen>
    );
  }

  // ------------------------------------------------------------- the campaign
  const closed = l.status !== 'open' && !signing;
  const full = l.spots_left === 0;
  const accent = brandAccent(l.brand_color);
  // One thread per application: there is one to open once the creator applied or was invited.
  const canMessage = !readOnly && !!l.application_id && (l.application_status === 'applied' || signing || l.application_status === 'accepted');
  const openSign = () => {
    setError(null);
    setSignOpen(true);
  };
  let footer: React.ReactNode = null;
  if (readOnly) {
    footer = null;
  } else if (signing) {
    // An agreement waiting on a signature comes first, also for someone already on the team: Open would leave them with no way to sign.
    footer = <BrandButton brand={l.brand_color} label="Sign agreement" onPress={openSign} />;
  } else if (l.application_status === 'accepted' || l.is_member) {
    footer = <BrandButton brand={l.brand_color} label={`Open ${l.company_name}`} onPress={onEnterCompany} />;
  } else if (l.application_status === 'applied') {
    footer = (
      <Button
        label={busy ? 'Withdrawing' : 'Withdraw application'}
        variant="quiet"
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await onWithdraw();
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  } else if (closed || full) {
    footer = null;
  } else if (missing.length > 0) {
    footer = <Button label="Finish your profile" variant="secondary" onPress={onEditProfile} />;
  } else if (!legalReady && onLegal) {
    // The profile is the application; legal details are the one other thing asked first.
    footer = <Button label="Add legal details" variant="secondary" onPress={onLegal} />;
  } else {
    footer = (
      <BrandButton
        brand={l.brand_color}
        label="Apply"
        onPress={openSign}
      />
    );
  }
  // Closed or full with nothing to act on: say so where the chip goes.
  const fit = fitScore(resume, l);
  const chip = state ?? (closed ? { label: 'Closed', tone: 'grey' as const } : full ? { label: 'Full', tone: 'grey' as const } : fit !== null ? { label: `${fit}% fit`, tone: 'grey' as const } : null);
  const links = campaignLinks(l);
  const posts = topPosts && topPosts.length > 0 ? <TopPosts compact posts={topPosts} tint={coverColor(l.brand_color)} thumb={topPostThumb} /> : null;
  const examples = (briefs ?? []).slice(0, 3);
  const open = (url: string) => void Linking.openURL(url).catch(() => undefined);

  return (
    <Screen
      back={onBack}
      footer={footer}
      right={readOnly ? undefined : <IconButton name="flag" label="Report or block" onPress={() => openReport({ kind: 'listing', targetId: l.id, block: { companyId: l.company_id, label: l.company_name }, onBlocked: onBack })} />}
    >
      {/* One page: the pay card takes the height that is left. It only scrolls on a screen too short to hold it. */}
      <ScrollView showsVerticalScrollIndicator={false} alwaysBounceVertical={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.screen, paddingBottom: 4 }}>
        <CampaignHead
          name={l.company_name}
          logoPath={l.logo_path}
          brandColor={l.brand_color}
          companyId={l.company_id}
          line={l.tagline || (l.title !== l.company_name ? l.title : null)}
          links={links}
          chip={chip}
          accent={accent}
          onLink={open}
          style={{ marginTop: 2, marginBottom: 16 }}
        />

        {error && !signOpen ? <Text style={[text.body, { color: color.pink, marginBottom: 12 }]}>{error}</Text> : null}
        {invited && l.invite_message ? (
          <Card pad={12} style={{ backgroundColor: color.purpleTint }}>
            <Text style={[text.meta, { color: color.purple, fontWeight: '700', marginBottom: 4 }]}>{l.company_name} wrote</Text>
            <Text style={[text.body, { color: color.ink }]}>{l.invite_message}</Text>
          </Card>
        ) : null}

        {/* The pay: what a month comes to, the month drawn, and what one post pays. It takes the height that is left. */}
        <PayCard terms={l} accent={accent} style={{ flexGrow: 1 }} />

        {/* The rundown: the company's own lines, how much work, when. */}
        <Requirements
          requirements={l.requirements}
          terms={l}
          startDays={l.start_days}
          minAge={l.min_age}
          platforms={l.platforms}
          spots={l.spots !== null && l.spots_left !== null && l.spots_left > 0 ? spotsLabel(l) : null}
          accent={accent}
          onExamples={examples.length > 0 || posts ? () => setBriefOpen(true) : undefined}
        />
      </ScrollView>

      <Sheet open={briefOpen && (examples.length > 0 || !!posts)} onClose={() => setBriefOpen(false)} title="Example posts">
        <ExamplePosts posts={examples} brandColor={l.brand_color} />
        {posts ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: examples.length > 0 ? 16 : 0 }}>
            <Text style={text.row}>Top posts</Text>
            {posts}
          </View>
        ) : null}
      </Sheet>
      {/* Apply, and Sign agreement after an invite or a yes: the same sheet. */}
      <SignDeal
        open={signOpen && !readOnly}
        onClose={() => setSignOpen(false)}
        company={{ id: l.company_id, name: l.company_name, logoPath: l.logo_path, brandColor: l.brand_color }}
        contractTitle={l.contract_title}
        contractBody={l.contract_body}
        applying={!signing}
        defaultName={defaultName}
        busy={busy}
        error={error}
        onSubmit={(n, sig) => void submit(n, sig)}
        initialContract={initialContract}
      />
      <ThreadSheet
        applicationId={threadOpen && canMessage ? l.application_id : null}
        title={l.company_name}
        tint={l.brand_color}
        source={messages}
        onRead={() => {
          onMessagesRead?.();
        }}
        onClose={() => setThreadOpen(false)}
        block={{ companyId: l.company_id, label: l.company_name }}
      />
    </Screen>
  );
}
