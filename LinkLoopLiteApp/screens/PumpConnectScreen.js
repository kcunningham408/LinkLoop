/**
 * PumpConnectScreen — Tandem sign-in.
 *
 * Tandem has no refresh token, so its session token expires and the
 * pump used to drop out. "Stay connected" (on by default) keeps the
 * password in this iPhone's Keychain and on the LinkLoop server, so the app can
 * sign in again by itself. Turned off, only the session token is kept
 * and the user signs in again when it expires. The disclosure below
 * says exactly that before the form.
 *
 * While TANDEM_LIVE_ENABLED is false the form renders and validates,
 * but the submit button is replaced by the not-switched-on state and
 * no network call can be made (tandemClient also refuses).
 *
 * Error surfaces: wrong password, expired session, network failure,
 * and no pump data on the account, all mapped from tandemClient error
 * codes to plain copy.
 */
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import TYPE from '../config/typography';
import { pumpAPI } from '../services/api';
import { TANDEM_LIVE_ENABLED } from '../services/pump/featureFlag';
import { getPumpSelection, getPumpSnapshot, invalidatePumpSnapshot } from '../services/pump/pumpService';
import { signIn } from '../services/pump/tandemClient';

import { T, themed } from '../config/themeMap';
const ACCENT = '#5EA8E8';

const ERROR_COPY = {
  invalid_credentials:
    'Tandem did not accept that email or password. Check both and try again.',
  session_expired: 'Your Tandem session has expired. Sign in again to reconnect.',
  network: 'Could not reach Tandem. Check your connection and try again.',
  no_pump_data:
    'This Tandem account has no pump data yet. Once the pump app uploads, data will appear here.',
};

export function validatePumpForm(email, password) {
  if (!email || !email.trim()) return 'Enter your Tandem account email.';
  if (!password) return 'Enter your Tandem account password.';
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  if (!ok) return 'That email does not look complete. Check it and try again.';
  return null;
}

export default function PumpConnectScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const passwordInput = useRef(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [stage, setStage] = useState('form'); // form | signing | loading | done
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const [stayConnected, setStayConnected] = useState(true);

  const onSubmit = async () => {
    const problem = validatePumpForm(email, password);
    if (problem) {
      setError(problem);
      return;
    }
    if (!TANDEM_LIVE_ENABLED) return; // Button is not rendered in this state.
    setError(null);
    setBusy(true);
    setStage('signing');
    try {
      await signIn(email.trim(), password, { remember: stayConnected });
      invalidatePumpSnapshot();
      // Stay connected also hands the sign-in to the LinkLoop server so
      // pump data keeps flowing to the Circle and the watch while this
      // phone is closed. The server verifies with Tandem before storing;
      // a failure here leaves the phone-only connection working.
      if (stayConnected) {
        const selection = await getPumpSelection();
        await pumpAPI.saveTandemCredentials(email.trim(), password, selection).catch((err) => {
          console.log('[PumpConnect] server sync not enabled:', err.message);
        });
      }
      setPassword('');
    } catch (err) {
      setPassword('');
      setError(ERROR_COPY[err && err.code] || ERROR_COPY.network);
      setStage('form');
      setBusy(false);
      return;
    }
    // Signed in: fetch the first snapshot so Today opens with pump data
    // already there, then go straight to Today. A slow or empty first
    // fetch never traps the user here; Today loads it on arrival.
    setStage('loading');
    await Promise.race([
      getPumpSnapshot({ force: true }).catch(() => null),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
    if (!mounted.current) return;
    setStage('done');
    setDone(true);
    setBusy(false);
    setTimeout(() => {
      if (mounted.current) navigation.navigate('Main', { screen: 'Home' });
    }, 900);
  };

  return (
    <ScrollView
      style={styles.container}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: 24 + insets.bottom }}
    >
      <ScreenHeader
        title="Connect Tandem"
        subtitle="Sign in with your Tandem Source account"
      />
      <View style={styles.content}>
        <GlassCard accent={ACCENT}>
          <Text style={styles.cardTitle}>Before you sign in</Text>
          <Text style={styles.body}>
            This connection is read-only. LinkLoop can view pump data; it
            cannot change pump settings or deliver insulin.
          </Text>
          <Text style={styles.body}>
            Your sign-in goes to Tandem. With Stay connected on, LinkLoop
            keeps your password encrypted in this iPhone's Keychain and on
            the LinkLoop server, so pump data stays current for you, your
            Care Circle and your watch even when this app is closed. Turn
            it off and only a session token is kept on this phone.
          </Text>
          <Text style={styles.body}>
            Pump web data is delayed. Uploads happen about once an hour,
            so the Pump view always shows the age of the last upload
            instead of pretending the numbers are live.
          </Text>
          <Text style={styles.body}>
            Disconnecting erases the token, the password and the cached
            pump data from this phone and from the LinkLoop server.
          </Text>
          <Text style={styles.body}>
            Do not make treatment decisions from pump data shown here.
            Use your pump and its own app for treatment decisions.
          </Text>
          <Text style={styles.body}>
            Tandem does not offer an approved way for apps like LinkLoop
            to connect to Tandem Source, and its terms restrict automated
            access. Connecting carries a risk that Tandem could suspend
            web access to your account.
          </Text>
        </GlassCard>

        <GlassCard accent={ACCENT}>
          <Text style={styles.cardTitle}>Tandem account</Text>
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={T("rgba(255,255,255,0.35)", 'text')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordInput.current?.focus()}
          />
          <Text style={styles.label}>Password</Text>
          <TextInput
            ref={passwordInput}
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Tandem account password"
            placeholderTextColor={T("rgba(255,255,255,0.35)", 'text')}
            secureTextEntry
            textContentType="password"
          />
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={styles.switchLabel}>Stay connected</Text>
              <Text style={styles.switchHint}>Keep pump data flowing to your Circle and watch when this app is closed</Text>
            </View>
            <Switch value={stayConnected} onValueChange={setStayConnected} trackColor={{ true: T(ACCENT, 'background') }} />
          </View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {done ? (
            <Text style={styles.success}>Connected. Opening Today…</Text>
          ) : stage === 'signing' || stage === 'loading' ? (
            <View style={styles.progressRow}>
              <ActivityIndicator color={ACCENT} />
              <Text style={styles.progressText}>
                {stage === 'signing' ? 'Signing in to Tandem…' : 'Loading your pump data…'}
              </Text>
            </View>
          ) : TANDEM_LIVE_ENABLED ? (
            <TouchableOpacity
              style={[styles.button, { backgroundColor: T(ACCENT, 'background'), opacity: busy ? 0.6 : 1 }]}
              onPress={onSubmit}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator color={T("#fff", 'text')} />
              ) : (
                <Text style={styles.buttonText}>Sign in to Tandem</Text>
              )}
            </TouchableOpacity>
          ) : (
            <View style={styles.offBox}>
              <Text style={styles.offTitle}>Tandem connection is not switched on yet</Text>
              <Text style={styles.body}>
                The app owner is still deciding a terms question about
                automated access to Tandem Source, so sign-in stays off
                until that decision is made. You can still explore the
                Pump view with the demo account.
              </Text>
            </View>
          )}
        </GlassCard>
      </View>
    </ScrollView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 16, gap: 14 },
  cardTitle: { fontSize: TYPE.md, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8 },
  body: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.65)', lineHeight: 19, marginBottom: 8 },
  label: { fontSize: TYPE.sm, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.8)', marginTop: 10, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#fff',
    fontSize: TYPE.md,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 12 },
  switchText: { flex: 1 },
  switchLabel: { fontSize: TYPE.sm, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.8)' },
  switchHint: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.5)', marginTop: 2 },
  error: { color: '#FF8A8A', fontSize: TYPE.sm, marginTop: 12, lineHeight: 18 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 18 },
  progressText: { color: 'rgba(255,255,255,0.8)', fontSize: TYPE.md },
  success: { color: '#7BD88F', fontSize: TYPE.sm, marginTop: 12, lineHeight: 18 },
  button: { borderRadius: 999, paddingVertical: 13, alignItems: 'center', marginTop: 16 },
  buttonText: { color: '#fff', fontSize: TYPE.md, fontWeight: TYPE.bold },
  offBox: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,209,102,0.45)',
    backgroundColor: 'rgba(255,209,102,0.08)',
    borderRadius: 12,
    padding: 14,
  },
  offTitle: { color: '#FFD166', fontSize: TYPE.md, fontWeight: TYPE.bold, marginBottom: 6 },
}));
