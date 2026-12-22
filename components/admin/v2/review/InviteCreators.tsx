// Invite creators: the company's link for any chat, or an email with the
// steps. One sheet with the two ways, opened from Review and from Find creators.
import { useState } from 'react';
import { Share, Text, View } from 'react-native';

import { companyCreatorLink } from '../../../../lib/admin-api';
import { color, motion, radius } from '../../../../theme/v2';
import { Icon, Press, Sheet } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { InviteCreatorsSheet } from './InviteCreatorsSheet';

export interface InviteCreatorsProps {
  open: boolean;
  onClose: () => void;
  companyId: string | undefined;
  companyName: string | null | undefined;
  /** After an invite email went out. */
  onSent?: () => void;
}

export function InviteCreators({ open, onClose, companyId, companyName, onSent }: InviteCreatorsProps) {
  const [email, setEmail] = useState(false);
  const [linking, setLinking] = useState(false);

  const byLink = async () => {
    if (!companyId || linking) return;
    setLinking(true);
    try {
      const url = await companyCreatorLink(companyId);
      onClose();
      // The share sheet waits for this one to close; it has Copy and every chat app.
      setTimeout(() => {
        void Share.share({ message: `Join ${companyName ?? 'us'} on Noni: ${url}` }).catch(() => undefined);
      }, motion.sheet + 80);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not make the link. Try again.');
    } finally {
      setLinking(false);
    }
  };
  const byEmail = () => {
    // iOS shows one sheet at a time: the email sheet opens once this one has closed.
    onClose();
    setTimeout(() => setEmail(true), motion.sheet + 80);
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Invite creators">
        <View style={{ flexDirection: 'row', gap: 12, paddingBottom: 6 }}>
          {(
            [
              { label: 'Link', icon: 'link', onPress: () => void byLink() },
              { label: 'Email', icon: 'mail', onPress: byEmail },
            ] as const
          ).map((o) => (
            <Press key={o.label} accessibilityRole="button" accessibilityLabel={`Invite by ${o.label.toLowerCase()}`} onPress={o.onPress} style={{ flex: 1, height: 116, borderRadius: 22, paddingTop: 16, paddingHorizontal: 18, gap: 12, backgroundColor: color.grey1 }}>
              <View style={{ width: 48, height: 48, borderRadius: radius.pill, backgroundColor: color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={o.icon} size={26} color={color.blueDeep} />
              </View>
              <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.2, color: color.ink }}>{o.label}</Text>
            </Press>
          ))}
        </View>
      </Sheet>
      <InviteCreatorsSheet open={email} companyId={companyId} onClose={() => setEmail(false)} onSent={() => onSent?.()} />
    </>
  );
}
