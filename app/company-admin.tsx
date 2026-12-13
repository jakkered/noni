import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Redirect } from 'expo-router';

import { AccountSwitcherSheet } from '../components/AccountSwitcherSheet';
import { LoadingScreen, Screen } from '../components/layout/Screen';
import { Button } from '../components/ui/Button';
import { profileIsCompanyAdmin } from '../lib/active-mode';
import { useAuth } from '../lib/auth';
import { destinationForProfile } from '../lib/profile';
import { color, space, type } from '../theme/tokens';

/** Company admins run their company from the noni website, not the app. No link and no billing words here: App Review reads a link to where companies pay as steering buyers out of the app. */
export default function CompanyAdminScreen() {
  const { session, profile, loading, activeMode, signOut } = useAuth();
  const [switcherVisible, setSwitcherVisible] = useState(false);

  if (loading) return <LoadingScreen />;
  if (!session || !profile || !profileIsCompanyAdmin(profile)) {
    return <Redirect href={destinationForProfile(profile, !!session, activeMode)} />;
  }

  return (
    <Screen>
      <View style={styles.body}>
        <Text style={styles.title}>Your company lives on the web</Text>
        <Button block variant="ghost" onPress={() => setSwitcherVisible(true)}>
          Switch account
        </Button>
        <Button block variant="ghost" onPress={() => void signOut()}>
          Sign out
        </Button>
      </View>
      <AccountSwitcherSheet
        visible={switcherVisible}
        onClose={() => setSwitcherVisible(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    justifyContent: 'center',
    gap: space[5],
  },
  title: {
    color: color.ink,
    fontSize: type.size.title,
    fontWeight: type.weight.heavy,
    letterSpacing: type.tracking.title,
    textAlign: 'center',
  },
});
