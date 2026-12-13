import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  Linking,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';

import { Screen } from '../../components/layout/Screen';
import { GoogleMark } from '../../components/ui/GoogleMark';
import { PressableScale } from '../../components/ui/PressableScale';
import { BubbleMark } from '../../components/ui/Wordmark';
import { appleSignInAvailable, routeAfterSignIn, signInWithApple, signInWithGoogle } from '../../lib/auth-session';
import { PRIVACY_URL, TERMS_URL } from '../../lib/admin-settings-api';
import { color, radius, space, type } from '../../theme/tokens';
import { dialog } from '../../components/v2/Dialog';

const { width: WIN_W, height: WIN_H } = Dimensions.get('window');
const ROCKET_SIZE = 150;
const INTRO_ROCKET = 116;

export default function LoginScreen() {
  const [busy, setBusy] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    let alive = true;
    void appleSignInAvailable().then((ok) => {
      if (alive) setAppleAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const pop = useRef(new Animated.Value(0)).current;
  const flight = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const intro = Animated.sequence([
      Animated.delay(120),
      Animated.spring(pop, {
        toValue: 1,
        friction: 5,
        tension: 130,
        useNativeDriver: true,
      }),
      Animated.delay(140),
      Animated.parallel([
        Animated.timing(flight, {
          toValue: 1,
          duration: 900,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(reveal, {
          toValue: 1,
          duration: 760,
          delay: 340,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    ]);
    intro.start(({ finished }) => {
      if (finished) setIntroDone(true);
    });
    return () => intro.stop();
  }, [flight, pop, reveal]);

  const flightX = flight.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, WIN_W * 0.16, WIN_W * 0.85],
  });
  const flightY = flight.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, -WIN_H * 0.42, -WIN_H * 0.95],
  });
  const flightTilt = flight.interpolate({
    inputRange: [0, 1],
    outputRange: ['-16deg', '6deg'],
  });
  const rocketOpacity = flight.interpolate({
    inputRange: [0, 0.82, 1],
    outputRange: [1, 1, 0],
  });
  const contentRise = reveal.interpolate({
    inputRange: [0, 1],
    outputRange: [18, 0],
  });

  async function handleGoogle() {
    setBusy(true);
    try {
      const signedIn = await signInWithGoogle();
      if (signedIn) await routeAfterSignIn();
    } catch (e) {
      dialog.alert(
        'Sign in failed',
        e instanceof Error ? e.message : 'Could not sign in with Google',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApple() {
    if (busy) return;
    setBusy(true);
    try {
      // False means the Apple sheet was closed: no message.
      const signedIn = await signInWithApple();
      if (signedIn) await routeAfterSignIn();
    } catch (e) {
      dialog.alert(
        'Sign in failed',
        e instanceof Error ? e.message : 'Could not sign in with Apple',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <Animated.View
        style={[
          styles.flex,
          { opacity: reveal, transform: [{ translateY: contentRise }] },
        ]}
      >
        <View style={styles.bleed} pointerEvents="none" />

        <Screen
          edges={['top', 'left', 'right', 'bottom']}
          bg="transparent"
          contentStyle={styles.content}
        >
          <View style={styles.hero}>
            <BubbleMark size={ROCKET_SIZE} />
            <Text style={styles.welcome}>Welcome to Noni!</Text>
            <Text style={styles.headline}>UGC Made Easy</Text>
          </View>

          {appleAvailable ? (
            <View style={[styles.appleWrap, busy && styles.btnDisabled]} pointerEvents={busy ? 'none' : 'auto'}>
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={26}
                style={styles.appleBtn}
                onPress={() => void handleApple()}
              />
            </View>
          ) : null}

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            disabled={busy}
            onPress={() => void handleGoogle()}
            style={[styles.googleBtn, busy && styles.btnDisabled]}
          >
            {busy ? (
              <ActivityIndicator color={color.ink} />
            ) : (
              <>
                <GoogleMark size={19} />
                <Text style={styles.googleLabel}>Continue with Google</Text>
              </>
            )}
          </PressableScale>

          <View style={styles.links}>
            <Text accessibilityRole="link" onPress={() => router.push('/(auth)/email')} style={styles.link}>
              Email
            </Text>
            <Text accessibilityRole="link" onPress={() => void Linking.openURL(TERMS_URL).catch(() => undefined)} style={styles.link}>
              Terms
            </Text>
            <Text accessibilityRole="link" onPress={() => void Linking.openURL(PRIVACY_URL).catch(() => undefined)} style={styles.link}>
              Privacy
            </Text>
          </View>
        </Screen>
      </Animated.View>

      {!introDone ? (
        <View pointerEvents="none" style={styles.intro}>
          <Animated.View
            style={[
              styles.introRocket,
              {
                opacity: rocketOpacity,
                transform: [
                  { translateX: flightX },
                  { translateY: flightY },
                  { rotate: flightTilt },
                  { scale: pop },
                ],
              },
            ]}
          >
            <BubbleMark size={INTRO_ROCKET} />
          </Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: color.white,
  },
  flex: {
    flex: 1,
  },
  intro: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  introRocket: {
    marginTop: WIN_H * 0.08,
    marginRight: WIN_W * 0.2,
  },
  bleed: {
    position: 'absolute',
    top: -180,
    left: -120,
    width: 420,
    height: 420,
    borderRadius: radius.pill,
    backgroundColor: color.blue50,
  },
  content: {
    flex: 1,
    paddingBottom: space[3],
  },
  hero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcome: {
    marginTop: space[6],
    fontFamily: type.font.rounded,
    fontSize: type.size.action,
    fontWeight: type.weight.heavy,
    letterSpacing: -0.2,
    color: color.blue600,
    textAlign: 'center',
  },
  headline: {
    marginTop: space[2],
    fontSize: 40,
    lineHeight: 40 * type.leading.tight,
    letterSpacing: type.tracking.hero,
    fontWeight: type.weight.heavy,
    color: color.ink,
    textAlign: 'center',
  },
  appleWrap: {
    marginBottom: space[3],
  },
  appleBtn: {
    width: '100%',
    height: 52,
  },
  googleBtn: {
    height: 52,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: color.white,
    borderWidth: 1.5,
    borderColor: color.borderStrong,
  },
  links: {
    marginTop: space[4],
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space[5],
  },
  link: {
    paddingVertical: space[2],
    fontSize: type.size.bodySm,
    fontWeight: type.weight.semibold,
    color: color.slate500,
  },
  btnDisabled: {
    opacity: 0.55,
  },
  googleLabel: {
    color: color.ink,
    fontSize: type.size.body,
    fontWeight: type.weight.bold,
    letterSpacing: -0.1,
  },
});
