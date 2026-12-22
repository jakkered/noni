// Home for a campaign the creator was accepted into and cannot post in yet: the
// company's logo, how far along they are, and the steps as one path. The step
// to do now is the only card and carries the only button; the ones done are a
// green tick on the line, the ones ahead a grey dot.
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { color, radius, shadow, space, tone as tones } from '../../../../theme/v2';
import { CompanyMark } from '../../../shared/CompanyMark';
import { Chip, Icon, Press, Skeleton, useTabBarInset } from '../../../v2';
import type { SetupStep, SetupStepKey } from '../setup/SetupChecklist';

export type PathCompany = { id: string; name: string; logoPath: string | null };

export interface CampaignPathProps {
  company: PathCompany;
  /** Null while loading. */
  steps: SetupStep[] | null;
  busy?: boolean;
  onStep: (key: SetupStepKey) => void;
  /** An upload that did not send: shown above the path, a tap tries again. */
  notice?: { title: string; body: string; onPress: () => void } | null;
}

const NODE = 28;

function Node({ state }: { state: 'done' | 'now' | 'ahead' }) {
  if (state === 'done') {
    return (
      <View style={[styles.node, { backgroundColor: color.green }]}>
        <Icon name="check" size={18} weight={700} color={color.white} />
      </View>
    );
  }
  if (state === 'now') {
    return (
      <View style={[styles.node, { backgroundColor: color.blue }]}>
        <View style={{ width: 10, height: 10, borderRadius: radius.pill, backgroundColor: color.white }} />
      </View>
    );
  }
  return (
    <View style={[styles.node, { backgroundColor: color.grey2 }]}>
      <View style={{ width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.grey3 }} />
    </View>
  );
}

export function CampaignPath({ company, steps, busy = false, onStep, notice }: CampaignPathProps) {
  const barInset = useTabBarInset();
  const done = steps ? steps.filter((s) => s.done).length : 0;
  const nowKey = steps?.find((s) => !s.done)?.key;

  return (
    <ScrollView showsVerticalScrollIndicator={false} alwaysBounceVertical={false} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.screen, paddingTop: 8, paddingBottom: barInset }}>
      <View style={styles.head}>
        <CompanyMark companyId={company.id} name={company.name} logoPath={company.logoPath} size={56} radius={16} style={shadow.card} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.name}>
            {company.name}
          </Text>
          {steps ? <Text style={styles.count}>{done === steps.length ? 'All done' : `${done} of ${steps.length} done`}</Text> : null}
        </View>
      </View>

      {steps === null ? (
        <View style={{ marginTop: 24 }}>
          <Skeleton h={150} />
          <Skeleton h={44} />
          <Skeleton h={44} />
        </View>
      ) : (
        <Animated.View entering={FadeIn.duration(220)}>
          {/* One segment a step: it fills as they go. */}
          <View style={styles.bar}>
            {steps.map((s) => (
              <View key={s.key} style={[styles.seg, { backgroundColor: s.done ? color.green : s.key === nowKey ? color.blue : color.grey2 }]} />
            ))}
          </View>

          {notice ? (
            <Press accessibilityRole="button" accessibilityLabel={`${notice.title}. ${notice.body}`} onPress={notice.onPress} style={styles.notice}>
              <Icon name="error" size={20} color={color.pink} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.pink }}>{notice.title}</Text>
                <Text style={{ fontSize: 13, lineHeight: 18, color: color.pink }}>{notice.body}</Text>
              </View>
              <Icon name="refresh" size={20} color={color.pink} />
            </Press>
          ) : null}

          {steps.map((s, i) => {
            const now = s.key === nowKey;
            const state = s.done ? 'done' : now ? 'now' : 'ahead';
            const last = i === steps.length - 1;
            const t = tones[s.tone];
            return (
              <View key={s.key} style={{ flexDirection: 'row', gap: 14 }}>
                <View style={{ width: NODE, alignItems: 'center' }}>
                  {/* The node sits level with the row's title, whatever the row's height. */}
                  <View style={{ height: now ? 32 : 8 }} />
                  <Node state={state} />
                  {last ? null : <View style={[styles.line, { backgroundColor: s.done ? color.green : color.grey2 }]} />}
                </View>
                {now ? (
                  <View style={styles.card}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={[styles.tile, { backgroundColor: t.tint }]}>
                        <Icon name={s.icon} size={24} color={t.fg} />
                      </View>
                      <Text style={styles.cardTitle}>{s.title}</Text>
                    </View>
                    {s.waiting ? (
                      <Press accessibilityRole="button" accessibilityLabel={`${s.title}, ${s.waitingLabel ?? 'in review'}`} disabled={busy} onPress={() => onStep(s.key)} style={{ marginTop: 14 }}>
                        <Chip tone="amber" icon="schedule" label={s.waitingLabel ?? 'In review'} />
                      </Press>
                    ) : (
                      <Press accessibilityRole="button" accessibilityLabel={`${s.title}. ${s.cta ?? 'Start'}`} disabled={busy} onPress={() => onStep(s.key)} style={styles.cta}>
                        <Text style={styles.ctaLabel}>{s.cta ?? 'Start'}</Text>
                        <Icon name="arrow_forward" size={20} weight={700} color={color.white} />
                      </Press>
                    )}
                  </View>
                ) : (
                  <View accessibilityLabel={`${s.title}, ${s.done ? 'done' : 'locked'}`} style={styles.row}>
                    {/* A finished step keeps its words as they are: the green check says done. Never crossed out. */}
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.rowTitle, { color: s.done ? color.ink : color.grey3 }]}>
                      {s.title}
                    </Text>
                    {s.done ? (
                      // The accounts can be swapped any time before they are sent for review.
                      s.key === 'made' && !steps.some((x) => x.key === 'submit' && (x.waiting || x.done)) ? (
                        <Press accessibilityRole="button" accessibilityLabel="Change accounts" disabled={busy} onPress={() => onStep(s.key)} hitSlop={14}>
                          <Text style={{ fontSize: 15, fontWeight: '700', color: color.blueDeep }}>Change</Text>
                        </Press>
                      ) : null
                    ) : <Icon name="lock" size={16} color={color.grey3} />}
                  </View>
                )}
              </View>
            );
          })}
        </Animated.View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.6, color: color.ink },
  count: { marginTop: 1, fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 },
  bar: { flexDirection: 'row', gap: 4, marginTop: 18, marginBottom: 14 },
  seg: { flex: 1, height: 6, borderRadius: radius.pill },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, marginBottom: 8, borderRadius: radius.card, backgroundColor: color.pinkTint },
  node: { width: NODE, height: NODE, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 2, minHeight: 8, marginVertical: 4, borderRadius: 1 },
  row: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingRight: 4 },
  rowTitle: { flex: 1, fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.2 },
  card: { flex: 1, marginVertical: 6, padding: 16, borderRadius: 20, backgroundColor: color.card, ...shadow.card },
  tile: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { flex: 1, fontSize: 20, lineHeight: 25, fontWeight: '800', letterSpacing: -0.4, color: color.ink },
  cta: { marginTop: 14, height: 50, borderRadius: radius.pill, backgroundColor: color.blue, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  ctaLabel: { fontSize: 17, fontWeight: '700', color: color.white },
});
