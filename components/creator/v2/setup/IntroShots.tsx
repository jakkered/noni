// Small product "screenshots" for the how-it-works pages: each one is a slice
// of the real app (campaign rows, chips, post frames, the earnings hero) built
// from the same parts, with made up brands, Jake's profile and Elan's post. Static: the
// page fade is the only motion.
import { useId, useState, type ReactNode } from 'react';
import { Image, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { color, editor, radius, shadow, text } from '../../../../theme/v2';
import { Chip, IG_GRADIENT, Icon, TikTokMark, type IconName } from '../../../v2';

export type ShotName = 'how' | 'profile' | 'verify' | 'apply' | 'connect' | 'record' | 'edit' | 'paid';

const CREATOR = 'Jake Smith';
const HANDLE = '@jakesmith';
/** The creator on the post shots. */
const POSTER = '@elan.recruiting';
const FACE = require('../../../../assets/intro/jake-face.jpg');
const POST = require('../../../../assets/intro/elan-post.jpg');
/** Elan in front of the camera, with no camera controls in the frame. */
const CAMERA = require('../../../../assets/intro/elan-camera.jpg');

// ── Shared bits ────────────────────────────────────────────────────────────

/** White card with the app's card shadow. */
function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ backgroundColor: color.card, borderRadius: radius.card, ...shadow.card }, style]}>{children}</View>;
}

type Mark = 'sun' | 'leaf' | 'peak' | 'drop' | 'bolt' | 'ring' | 'star' | 'heart' | 'wave' | 'bean';
/** `fill` puts a white mark on the brand's own colour, like an app icon; otherwise the mark sits on white. */
type Brand = { name: string; mark: Mark | { word: string } | { image: number }; tint: string; fill?: boolean };
const INKBOUND: Brand = { name: 'Inkbound', mark: { image: require('../../../../assets/intro/inkbound.png') }, tint: '#1F3A56' };
const GLOW: Brand = { name: 'Glow Skin', mark: 'sun', tint: '#F29D38' };
const BLOOM: Brand = { name: 'Bloom Tea', mark: 'leaf', tint: '#1F9D5B' };
const PEAK: Brand = { name: 'Peak Gear', mark: 'peak', tint: '#2F6FE4' };
const TIDE: Brand = { name: 'Tide Water', mark: 'drop', tint: '#1BA6EE' };
const VOLT: Brand = { name: 'Volt Energy', mark: 'bolt', tint: '#111114', fill: true };
const ORBIT: Brand = { name: 'Orbit Fitness', mark: 'ring', tint: '#E0457B', fill: true };
const NOVA: Brand = { name: 'Nova AI', mark: 'star', tint: '#7C5CE6', fill: true };
const KIND: Brand = { name: 'Kind Bites', mark: 'heart', tint: '#E5484D' };
const SURF: Brand = { name: 'Surf Club', mark: 'wave', tint: '#0A7FC2', fill: true };
const ROAST: Brand = { name: 'Roast Coffee', mark: 'bean', tint: '#8A5A3B' };
const LUMA: Brand = { name: 'Luma', mark: { word: 'luma' }, tint: '#111114', fill: true };
const STRIDE: Brand = { name: 'Stride Run', mark: { word: 'S' }, tint: '#1F9D5B', fill: true };

const PATHS: Record<Exclude<Mark, 'sun' | 'ring'>, string> = {
  leaf: 'M20 4C10 4 4 9 4 16c0 2 .6 3.4 1.4 4.4C7 14 11 10.5 16 8.5 12 11.5 9 15 7.4 21 15 21 20 15 20 4z',
  peak: 'M2 20 9 7l4 6 2.5-3.5L22 20z',
  drop: 'M12 2.5C8 8 5.5 11.5 5.5 15a6.5 6.5 0 0 0 13 0C18.5 11.5 16 8 12 2.5z',
  bolt: 'M13.5 2 4.5 13.5h6.5L10 22l9.5-12h-6.5z',
  star: 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z',
  heart: 'M12 21s-8.5-5.4-8.5-11.2A4.6 4.6 0 0 1 12 7.1a4.6 4.6 0 0 1 8.5 2.7C20.5 15.6 12 21 12 21z',
  wave: 'M2 13.5c2.5-3.5 5.5-3.5 8 0s5.5 3.5 8 0c1.4-2 2.8-2.6 4-2.4V21H2z',
  bean: 'M15.5 3.5c3.5 2 4.5 7 2 11.5s-7.5 7-11 5-4.5-7-2-11.5 7.5-7 11-5zM8 18.5c3.5-1.5 4-5 5-7.5s2.5-4.5 4.5-5.5',
};

/** A made up brand logo, drawn like a real logo tile. */
function Logo({ brand, size = 40 }: { brand: Brand; size?: number }) {
  const fg = brand.fill ? color.white : brand.tint;
  const m = brand.mark;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        backgroundColor: brand.fill ? brand.tint : color.white,
        borderWidth: brand.fill ? 0 : 1,
        borderColor: color.grey2,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {typeof m === 'object' && 'image' in m ? (
        <Image source={m.image} resizeMode="contain" style={{ width: size * 0.78, height: size * 0.78 }} />
      ) : typeof m === 'object' ? (
        <Text allowFontScaling={false} style={{ fontSize: size * (m.word.length > 1 ? 0.3 : 0.5), fontWeight: '900', letterSpacing: -0.5, color: fg }}>{m.word}</Text>
      ) : (
        <Svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24">
          {m === 'sun' ? (
            <>
              <Circle cx={12} cy={12} r={5.5} fill={fg} />
              {[0, 45, 90, 135, 180, 225, 270, 315].map((d) => (
                <Rect key={d} x={11} y={1.5} width={2} height={4} rx={1} fill={fg} transform={`rotate(${d} 12 12)`} />
              ))}
            </>
          ) : m === 'ring' ? (
            <>
              <Circle cx={12} cy={12} r={8} stroke={fg} strokeWidth={3.2} fill="none" />
              <Circle cx={18.5} cy={6} r={2.6} fill={fg} />
            </>
          ) : m === 'bean' ? (
            <Path d={PATHS.bean} fill="none" stroke={fg} strokeWidth={2.2} strokeLinecap="round" />
          ) : (
            <Path d={PATHS[m]} fill={fg} />
          )}
        </Svg>
      )}
    </View>
  );
}

/** A real photo: Jake's face for the profile and ID, Elan's video frame for a post. */
function Photo({ src, w, h, r = 0 }: { src: number; w: number; h: number; r?: number }) {
  return <Image source={src} resizeMode="cover" style={{ width: w, height: h, borderRadius: r, backgroundColor: color.grey2 }} />;
}

/** Instagram's tile, gradient and camera in one drawing so it shows everywhere. */
function IgTile({ size, r }: { size: number; r: number }) {
  const id = useId();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <LinearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <Stop offset="0" stopColor={IG_GRADIENT[0]} />
          <Stop offset="0.5" stopColor={IG_GRADIENT[1]} />
          <Stop offset="1" stopColor={IG_GRADIENT[2]} />
        </LinearGradient>
      </Defs>
      <Rect width={24} height={24} rx={(r / size) * 24} fill={`url(#${id})`} />
      <Rect x={6} y={6} width={12} height={12} rx={3.6} stroke={color.white} strokeWidth={1.6} fill="none" />
      <Circle cx={12} cy={12} r={2.9} stroke={color.white} strokeWidth={1.6} fill="none" />
      <Circle cx={15.4} cy={8.6} r={0.85} fill={color.white} />
    </Svg>
  );
}

const small: TextStyle = { fontSize: 13, lineHeight: 17, fontWeight: '500', color: color.grey4 };
const rowTitle: TextStyle = { fontSize: 15, lineHeight: 19, fontWeight: '700', color: color.ink };

// ── Shots ─────────────────────────────────────────────────────────────────

/** A brand pays, you post, views come in: Elan's post in a short video feed, and what it earned. */
function How() {
  const W = 186;
  const H = 330;
  const actions: { icon: IconName; n: string; flip?: boolean }[] = [
    { icon: 'favorite', n: '812' },
    { icon: 'mode_comment', n: '46' },
    { icon: 'bookmark', n: '103' },
    { icon: 'reply', n: '21', flip: true },
  ];
  return (
    <View style={{ width: 318, height: H }}>
      <View style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, borderRadius: 20, overflow: 'hidden', ...shadow.float }}>
        <Photo src={POST} w={W} h={H} />
        {/* The feed's action rail: the creator, then like, comment, save and share. */}
        <View style={{ position: 'absolute', right: 6, bottom: 40, alignItems: 'center', gap: 6 }}>
          <View style={{ marginBottom: 4 }}>
            <Image source={CAMERA} resizeMode="cover" style={{ width: 28, height: 28, borderRadius: radius.pill, borderWidth: 1.5, borderColor: color.white }} />
            <View style={{ position: 'absolute', bottom: -6, alignSelf: 'center', width: 14, height: 14, borderRadius: radius.pill, backgroundColor: editor.tiktok, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="add" size={11} weight={700} color={color.white} />
            </View>
          </View>
          {actions.map((a) => (
            <View key={a.icon} style={{ alignItems: 'center' }}>
              <Icon name={a.icon} size={19} color={color.white} style={[shade, a.flip ? { transform: [{ scaleX: -1 }] } : null]} />
              <Text style={[onPhoto, { fontSize: 9 }]}>{a.n}</Text>
            </View>
          ))}
        </View>
        <View style={{ position: 'absolute', left: 10, right: 44, bottom: 12, gap: 2 }}>
          <Text style={[onPhoto, { fontSize: 12 }]}>{POSTER}</Text>
          <Text numberOfLines={2} style={[onPhoto, { fontSize: 10, lineHeight: 13, fontWeight: '500' }]}>How I got recruited without a showcase #recruiting</Text>
        </View>
      </View>
      <Panel style={{ position: 'absolute', right: 0, top: 112, width: 120, padding: 12, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Logo brand={INKBOUND} size={26} />
          <Text numberOfLines={1} style={[rowTitle, { fontSize: 13, flex: 1 }]}>{INKBOUND.name}</Text>
        </View>
        <View>
          <Text style={{ fontSize: 26, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6, color: color.green, fontVariant: ['tabular-nums'] }}>+$34</Text>
          <Text style={[small, { fontVariant: ['tabular-nums'] }]}>6.4K views</Text>
        </View>
      </Panel>
    </View>
  );
}

/** The top of a creator profile: photo, name, bio, niches and follower counts. */
function Profile() {
  return (
    <Panel style={{ width: 290, padding: 18, alignItems: 'center' }}>
      <View style={{ width: 84, height: 84, borderRadius: radius.pill, overflow: 'hidden', borderWidth: 3, borderColor: color.purple }}>
        <Photo src={FACE} w={78} h={78} />
      </View>
      <Text style={[text.card, { marginTop: 10 }]}>{CREATOR}</Text>
      <Text style={small}>{HANDLE}</Text>
      <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: '500', color: color.ink, textAlign: 'center', marginTop: 10 }}>
        I'm Jake. I've made over 3,000 UGC posts with 40M views. Just graduated from Indiana University.
      </Text>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
        <Chip small tone="blue" label="Sports" />
        <Chip small tone="pink" label="Fitness" />
        <Chip small tone="purple" label="AI/tech" />
      </View>
      <View style={{ alignSelf: 'stretch', height: 1, backgroundColor: color.grey1, marginVertical: 14 }} />
      <View style={{ flexDirection: 'row', alignSelf: 'stretch' }}>
        {[
          { n: '18.2K', mark: <TikTokMark size={16} brand /> },
          { n: '9.6K', mark: <IgTile size={18} r={5} /> },
        ].map((s, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {s.mark}
              <Text style={{ fontSize: 18, fontWeight: '800', color: color.ink, fontVariant: ['tabular-nums'] }}>{s.n}</Text>
            </View>
            <Text style={small}>followers</Text>
          </View>
        ))}
      </View>
    </Panel>
  );
}

/** A tax form behind the ID card: form name, year, a few filled boxes. */
function TaxForm({ form, style }: { form: string; style?: StyleProp<ViewStyle> }) {
  const line = (w: `${number}%`) => <View style={{ height: 6, width: w, borderRadius: 3, backgroundColor: color.grey2 }} />;
  return (
    <Panel style={[{ position: 'absolute', width: 150, height: 176, padding: 14, gap: 8, ...shadow.float }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 15, fontWeight: '800', letterSpacing: -0.2, color: color.ink }}>{form}</Text>
        <Text style={{ fontSize: 11, fontWeight: '700', color: color.grey4 }}>2026</Text>
      </View>
      {line('90%')}
      {line('70%')}
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 2 }}>
        {[0, 1].map((i) => (
          <View key={i} style={{ flex: 1, height: 30, borderRadius: 6, borderWidth: 1, borderColor: color.grey2, padding: 5, justifyContent: 'flex-end' }}>
            <View style={{ height: 5, width: '70%', borderRadius: 3, backgroundColor: color.grey3 }} />
          </View>
        ))}
      </View>
      {line('80%')}
    </Panel>
  );
}

/** The 1099 and W-2 behind an ID card with the verified check on its corner. */
function Verify() {
  const field = (label: string, value: string) => (
    <View>
      <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.6, color: color.grey4 }}>{label}</Text>
      <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.ink, fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
  return (
    <View style={{ width: 300, height: 320 }}>
      <TaxForm form="1099-NEC" style={{ left: 14, top: 0, transform: [{ rotate: '-7deg' }] }} />
      <TaxForm form="W-2" style={{ right: 14, top: 8, transform: [{ rotate: '6deg' }] }} />
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 14, paddingRight: 14 }}>
        <Panel style={{ padding: 16, borderRadius: 20, ...shadow.float }}>
          <Text style={{ fontSize: 12, fontWeight: '800', letterSpacing: 1.2, color: color.amber, marginBottom: 12 }}>IDENTITY</Text>
          <View style={{ flexDirection: 'row', gap: 14 }}>
            <Photo src={FACE} w={78} h={96} r={12} />
            <View style={{ flex: 1, gap: 10, justifyContent: 'center' }}>
              {field('NAME', CREATOR)}
              {field('DATE OF BIRTH', '4/5/2004')}
            </View>
          </View>
        </Panel>
        <View style={{ position: 'absolute', right: 0, top: 0, width: 48, height: 48, borderRadius: radius.pill, backgroundColor: color.green, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: color.card, ...shadow.card }}>
          <Icon name="check" size={26} weight={700} color={color.white} />
        </View>
      </View>
    </View>
  );
}

/** Explore: filter pills and a long list of campaigns that runs off the stage like a feed. */
function Apply() {
  const rows: { brand: Brand; line: string; state?: { label: string; tone: 'green' | 'amber' } }[] = [
    { brand: VOLT, line: '$10 a post', state: { label: 'Approved', tone: 'green' } },
    { brand: NOVA, line: '$1 per 1K views', state: { label: 'Applied', tone: 'amber' } },
    { brand: ORBIT, line: '$8 a post' },
    { brand: GLOW, line: '$10 a post' },
    { brand: STRIDE, line: '$5 a post' },
    { brand: LUMA, line: '$1 per 1K views' },
    { brand: PEAK, line: '$6 a post' },
    { brand: KIND, line: '$5 a post' },
    { brand: SURF, line: '$1 per 1K views' },
    { brand: ROAST, line: '$4 a post' },
    { brand: BLOOM, line: '$5 a post' },
    { brand: TIDE, line: '$1 per 1K views' },
  ];
  const pills = ['All', 'Sports', 'Fitness', 'AI/tech'];
  return (
    // Laid out shorter than its rows, so the list keeps going past the stage edge.
    <View style={{ width: 300, height: 400 }}>
      <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
        {pills.map((p, i) => (
          <View key={p} style={{ height: 32, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: i === 0 ? color.ink : color.card, ...(i === 0 ? null : shadow.card) }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: i === 0 ? color.white : color.ink }}>{p}</Text>
          </View>
        ))}
      </View>
      <Panel>
        {rows.map((r, i) => (
          <View key={r.brand.name}>
            {i ? <View style={{ height: 1, marginLeft: 66, backgroundColor: color.grey1 }} /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 14 }}>
              <Logo brand={r.brand} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={rowTitle}>{r.brand.name}</Text>
                <Text numberOfLines={1} style={small}>{r.line}</Text>
              </View>
              {r.state ? (
                <Chip small label={r.state.label} tone={r.state.tone} style={{ alignSelf: 'center' }} />
              ) : (
                <View style={{ height: 28, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: color.white }}>Apply</Text>
                </View>
              )}
            </View>
          </View>
        ))}
      </Panel>
    </View>
  );
}

/** TikTok and Instagram, both linked. */
function Connect() {
  const rows = [
    { name: 'TikTok', tile: <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' }}><TikTokMark size={24} color={color.white} /></View> },
    { name: 'Instagram', tile: <IgTile size={44} r={12} /> },
  ];
  return (
    <View style={{ width: 296, gap: 12 }}>
      {rows.map((r) => (
        <Panel key={r.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
          {r.tile}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={rowTitle}>{r.name}</Text>
            <Text style={small}>{HANDLE}</Text>
          </View>
          <Chip small tone="green" icon="check" label="Linked" style={{ alignSelf: 'center' }} />
        </Panel>
      ))}
    </View>
  );
}

/** A phone screen: the dark record and edit screens sit in one of these. */
function Phone({ children }: { children: ReactNode }) {
  return (
    <View style={{ width: 214, height: 436, borderRadius: 34, padding: 6, backgroundColor: '#1C1C1F', ...shadow.float }}>
      <View style={{ flex: 1, borderRadius: 28, overflow: 'hidden', backgroundColor: editor.black }}>{children}</View>
    </View>
  );
}

/** A soft shadow so white icons read over a bright camera feed. */
const shade: TextStyle = { textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 };

/** Record: the camera on Elan, the script on screen, the tools down the side. */
function Record() {
  const rail: IconName[] = ['cameraswitch', 'speed', 'schedule', 'auto_awesome'];
  return (
    <Phone>
      <Image source={CAMERA} resizeMode="cover" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' }} />
      <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, marginTop: 8 }}>
        <Icon name="close" size={22} color={color.white} style={shade} />
        <View style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 26, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: editor.k45 }}>
            <Icon name="music_note" size={13} color={color.white} />
            <Text style={{ fontSize: 11, fontWeight: '700', color: color.white }}>Add sound</Text>
          </View>
        </View>
        <View style={{ width: 22 }} />
      </View>
      <View style={{ position: 'absolute', right: 9, top: 60, gap: 16, alignItems: 'center' }}>
        {rail.map((n) => (
          <Icon key={n} name={n} size={20} color={color.white} style={shade} />
        ))}
      </View>
      {/* The script, on screen while recording. */}
      <View style={{ position: 'absolute', left: 10, right: 44, top: 60, borderRadius: 12, padding: 9, backgroundColor: editor.glass }}>
        <Text style={{ fontSize: 9, fontWeight: '800', letterSpacing: 0.8, color: editor.w60 }}>SCRIPT</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '700', color: color.white, marginTop: 2 }}>
          Making highlight videos is the <Text style={{ color: editor.w45 }}>easiest part of recruiting</Text>
        </Text>
      </View>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 16, alignItems: 'center', gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {['60s', '15s', 'Photo'].map((m) => (
            <View key={m} style={m === '15s' ? { height: 22, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: color.white, justifyContent: 'center' } : null}>
              <Text style={[{ fontSize: 11, fontWeight: '700', color: m === '15s' ? color.ink : color.white }, m === '15s' ? null : shade]}>{m}</Text>
            </View>
          ))}
        </View>
        <View style={{ width: 62, height: 62, borderRadius: radius.pill, borderWidth: 4, borderColor: color.white, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 48, height: 48, borderRadius: radius.pill, backgroundColor: editor.tiktok }} />
        </View>
      </View>
    </Phone>
  );
}

/** Edit: Elan's post in the editor, with text, clips and sound on the timeline and the tools below. */
function Edit() {
  const tools: { icon: IconName; label: string; on?: boolean }[] = [
    { icon: 'title', label: 'Text' },
    { icon: 'image', label: 'Image' },
    { icon: 'music_note', label: 'Sound', on: true },
    { icon: 'closed_caption', label: 'Captions' },
    { icon: 'auto_awesome', label: 'Auto edit' },
  ];
  return (
    <Phone>
      <View style={{ height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, marginTop: 6 }}>
        <Icon name="chevron_left" size={20} color={color.white} />
        <Text style={{ fontSize: 11, fontWeight: '700', color: color.white }}>Recruiting tips</Text>
        <View style={{ height: 22, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: color.blue, justifyContent: 'center' }}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: color.white }}>Next</Text>
        </View>
      </View>
      <View style={{ alignItems: 'center', marginTop: 4 }}>
        <Image source={POST} resizeMode="cover" style={{ width: 128, height: 226, borderRadius: 10 }} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, marginTop: 6 }}>
        <Text style={{ fontSize: 9, fontWeight: '700', color: color.white, fontVariant: ['tabular-nums'] }}>0:03 <Text style={{ color: editor.w50 }}>/ 0:14</Text></Text>
        <Icon name="play_arrow" size={18} color={color.white} />
        <View style={{ width: 40 }} />
      </View>
      {/* Timeline: text lane, clip strip, sound lane, under the playhead. */}
      <View style={{ marginTop: 6, paddingLeft: 40, gap: 3 }}>
        <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 3, height: 15, paddingHorizontal: 6, borderRadius: 4, backgroundColor: editor.laneText }}>
          <Text style={{ fontSize: 8, fontWeight: '800', color: color.white }}>T</Text>
          <Text style={{ fontSize: 8, fontWeight: '700', color: color.white }}>1. Making HL vids</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 1, height: 30, borderRadius: 5, overflow: 'hidden', borderWidth: 1.5, borderColor: color.white }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Image key={i} source={POST} resizeMode="cover" style={{ width: 24, height: 27 }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 15, paddingHorizontal: 6, borderTopLeftRadius: 4, borderBottomLeftRadius: 4, backgroundColor: editor.laneAudio }}>
          <Icon name="music_note" size={9} color={color.white} />
          <Text style={{ fontSize: 8, fontWeight: '700', color: color.white }}>Golden hour</Text>
        </View>
      </View>
      <View style={{ position: 'absolute', left: 39, top: 314, width: 1.5, height: 70, backgroundColor: color.white }} />
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', borderTopWidth: 1, borderTopColor: editor.w10 }}>
        {tools.map((t) => (
          <View key={t.label} style={{ alignItems: 'center', gap: 1 }}>
            <Icon name={t.icon} size={15} color={t.on ? color.blue : color.white} />
            <Text style={{ fontSize: 7, fontWeight: '700', color: t.on ? color.blue : color.white }}>{t.label}</Text>
          </View>
        ))}
      </View>
    </Phone>
  );
}
const onPhoto: TextStyle = { fontSize: 13, fontWeight: '700', color: color.white, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 };

/** The earnings hero and the payout that just landed. */
function Paid() {
  return (
    <View style={{ width: 300, gap: 12 }}>
      <View style={{ borderRadius: radius.card, backgroundColor: color.blue, padding: 16, ...shadow.blueHero }}>
        <Text style={{ fontSize: 14, fontWeight: '700', color: color.white, textAlign: 'center' }}>This month</Text>
        <View style={{ flexDirection: 'row', gap: 12, paddingTop: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={heroNum}>182K</Text>
            <Text style={heroLabel}>views</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={heroNum}>$1,248</Text>
            <Text style={heroLabel}>paid out</Text>
          </View>
        </View>
      </View>
      <Panel style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
        <View style={{ width: 40, height: 40, borderRadius: radius.pill, backgroundColor: color.greenTint, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="payments" size={22} color={color.green} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={rowTitle}>Payout sent</Text>
          <Text style={small}>To your bank</Text>
        </View>
        <Text style={{ fontSize: 17, fontWeight: '800', color: color.green, fontVariant: ['tabular-nums'] }}>+$186</Text>
      </Panel>
    </View>
  );
}
const heroNum = { fontSize: 30, lineHeight: 34, fontWeight: '800' as const, letterSpacing: -0.8, color: color.white, fontVariant: ['tabular-nums' as const] };
const heroLabel = { fontSize: 13, lineHeight: 18, fontWeight: '500' as const, color: color.white, opacity: 0.85 };

const SHOTS: Record<ShotName, () => ReactNode> = { how: How, profile: Profile, verify: Verify, apply: Apply, connect: Connect, record: Record, edit: Edit, paid: Paid };

/**
 * The shot for a page, scaled to fill the stage it sits on: measured once at
 * its own size, then grown (never past 1.35x) to fit with a margin. Hidden
 * until measured so it never shows at the wrong size.
 */
export function IntroShot({ name }: { name: ShotName }) {
  const Shot = SHOTS[name];
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [own, setOwn] = useState<{ w: number; h: number } | null>(null);
  const scale = box && own ? Math.min((box.w * 0.86) / own.w, (box.h * 0.84) / own.h, 1.35) : 1;
  return (
    <View style={{ flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <View
        onLayout={(e) => setOwn({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        style={{ opacity: box && own ? 1 : 0, transform: [{ scale }] }}
      >
        <Shot />
        {/* The shots carry made up brands and earnings: the tag keeps them from reading as promised pay (App Review). */}
        <View style={{ position: 'absolute', top: -14, alignSelf: 'center', paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: color.grey1 }}>
          <Text style={{ fontSize: 10, fontWeight: '700', color: color.grey4 }}>Example</Text>
        </View>
      </View>
    </View>
  );
}
