import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GlassCard from '../components/GlassCard';
import ScreenHeader from '../components/ScreenHeader';
import { BloodDropIcon, GlobeIcon, LockIcon } from '../components/ScreenIcons';
import { FadeIn, stagger } from '../config/animations';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { dexcomAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
export default function DexcomConnectScreen({ navigation, route }) {
  // B1: when reached from the onboarding funnel, a successful connect (or
  // Cancel) returns to the setup step via goBack — the only behavioral
  // difference is the setup framing in the header/cancel copy below.
  const fromOnboarding = route?.params?.fromOnboarding === true;
  const { user } = useAuth();
  const { getAccent } = useTheme();
  const isMember = user?.role === 'member';
  const accent = getAccent(isMember);
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [region, setRegion] = useState('us');
  const [connecting, setConnecting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Members should not access Dexcom connection
  if (isMember) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 }}>
        <GlassCard accent={accent}>
          <Text style={{ color: T('#fff', 'text'), fontSize: 18, fontWeight: '600', textAlign: 'center' }}>Only warriors can connect a Dexcom account.</Text>
          <TouchableOpacity onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Go Back" style={{ marginTop: 20, paddingVertical: 10, paddingHorizontal: 24, backgroundColor: T('rgba(255,255,255,0.15)', 'background'), borderRadius: 12, alignSelf: 'center' }}>
            <Text style={{ color: T('#fff', 'text'), fontWeight: '600' }}>Go Back</Text>
          </TouchableOpacity>
        </GlassCard>
      </View>
    );
  }

  const handleConnect = async () => {
    if (!username.trim()) {
      Alert.alert('Required', 'Please enter your Dexcom username or email.');
      return;
    }
    if (!password.trim()) {
      Alert.alert('Required', 'Please enter your Dexcom password.');
      return;
    }
    haptic.medium();

    setConnecting(true);
    try {
      await dexcomAPI.connectShare(username.trim(), password, region);
      haptic.success();
      Alert.alert(
        'Connected! 🎉',
        'Dexcom Share is connected. Your glucose readings will sync automatically every 5 minutes.',
        [{ text: 'Got it', onPress: () => navigation.goBack() }]
      );
    } catch (err) {
      const msg = err.message || '';
      if (msg.toLowerCase().includes('account not found') || msg.toLowerCase().includes('invalid')) {
        Alert.alert(
          'Login Failed',
          'Username or password is incorrect. Make sure you\'re using your Dexcom account credentials (not Apple/Google sign-in).'
        );
      } else if (msg.toLowerCase().includes('follower')) {
        Alert.alert(
          'Follower Required',
          'Dexcom Share requires at least one follower set up in the Dexcom app. Open your Dexcom app → Share → Invite Follower, then try again.'
        );
      } else {
        Alert.alert('Connection Failed', msg || 'Could not connect to Dexcom Share. Please check your credentials and try again.');
      }
    } finally {
      setConnecting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom }]} keyboardShouldPersistTaps="handled">
        {/* Header */}
        <FadeIn delay={stagger(0, 100)} slideY={0}>
        <ScreenHeader
          title="Connect Dexcom CGM"
          icon={<BloodDropIcon size={26} tint={T("#FF4D6A", 'text')} />}
          subtitle={fromOnboarding ? 'Step 2 of setup · Same feed as the Follow app' : 'Real-time glucose · Same feed as the Follow app'}
        />
        </FadeIn>

        <FadeIn delay={stagger(1, 100)}>
        <View style={{ paddingHorizontal: 16 }}>
        <GlassCard accent={T("#9AA3AD", 'text')}>
          {/* How it works */}
          <View style={styles.infoBox}>
            <Text style={styles.infoTitle}>How it works</Text>
            <Text style={styles.infoText}>
              LinkLoop connects to the same real-time feed used by the Dexcom Follow app. 
              Enter your Dexcom account credentials below — your glucose readings will appear 
              within seconds of each sensor update.
            </Text>
          </View>

          {/* Username */}
          <Text style={styles.label}>Dexcom Username or Email</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            accessibilityLabel="Dexcom Username or Email"
            placeholder="e.g. john.doe or john@email.com"
            placeholderTextColor={T("#888", 'text')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
          />

          {/* Password */}
          <Text style={styles.label}>Dexcom Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              value={password}
              onChangeText={setPassword}
              accessibilityLabel="Dexcom Password"
              placeholder="Your Dexcom password"
              placeholderTextColor={T("#888", 'text')}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
            />
            <TouchableOpacity
              style={styles.eyeButton}
              onPress={() => setShowPassword(v => !v)}
              accessibilityRole="button"
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              accessibilityState={{ expanded: showPassword }}
            >
              <Text style={styles.eyeIcon}>{showPassword ? '🙈' : '👁'}</Text>
            </TouchableOpacity>
          </View>

          {/* Region */}
          <Text style={styles.label}>Account Region</Text>
          <View style={styles.regionRow}>
            <TouchableOpacity
              style={[styles.regionBtn, region === 'us' && styles.regionBtnActive]}
              onPress={() => setRegion('us')}
              accessibilityRole="button"
              accessibilityState={{ selected: region === 'us' }}
              accessibilityLabel="Account region USA"
            >
              <Text style={styles.regionFlag}>🇺🇸</Text>
              <Text style={[styles.regionBtnText, region === 'us' && styles.regionBtnTextActive]}>USA</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.regionBtn, region === 'ous' && styles.regionBtnActive]}
              onPress={() => setRegion('ous')}
              accessibilityRole="button"
              accessibilityState={{ selected: region === 'ous' }}
              accessibilityLabel="Account region Outside USA"
            >
              <View style={styles.regionFlag}><GlobeIcon size={20} tint={T("#5EA8E8", 'text')} /></View>
              <Text style={[styles.regionBtnText, region === 'ous' && styles.regionBtnTextActive]}>Outside USA</Text>
            </TouchableOpacity>
          </View>

          {/* Connect button */}
          <TouchableOpacity
            style={[styles.connectButton, connecting && styles.connectButtonDisabled]}
            onPress={handleConnect}
            disabled={connecting}
            accessibilityRole="button"
            accessibilityLabel={connecting ? 'Connecting to Dexcom' : 'Connect Dexcom'}
            accessibilityState={{ disabled: connecting, busy: connecting }}
          >
            <LinearGradient
              colors={[T('#9AA3AD', 'background'), T('#0099CC', 'background')]}
              style={styles.connectButtonGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
            >
              {connecting ? (
                <View style={styles.connectButtonInner}>
                  <ActivityIndicator color={T("#fff", 'text')} size="small" />
                  <Text style={styles.connectButtonText}>Connecting…</Text>
                </View>
              ) : (
                <Text style={styles.connectButtonText}>Connect Dexcom →</Text>
              )}
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity style={styles.cancelLink} onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Cancel">
            <Text style={styles.cancelLinkText}>{fromOnboarding ? 'Back to setup' : 'Cancel'}</Text>
          </TouchableOpacity>
        </GlassCard>
        </View>
        </FadeIn>

        {/* Security note */}
        <View style={{ paddingHorizontal: 16 }}>
        <GlassCard>
          <View style={styles.securityNote}>
            <View style={styles.securityIcon}><LockIcon size={22} tint={T("#9AA3AD", 'text')} /></View>
            <Text style={styles.securityText}>
              Your Dexcom credentials are encrypted before storage and never shared. 
              LinkLoop only reads glucose data — it cannot modify your Dexcom account.
            </Text>
          </View>
        </GlassCard>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themed(StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  scrollContent: {
    flexGrow: 1,
  },
  infoBox: {
    backgroundColor: 'rgba(94, 168, 232, 0.1)',
    borderRadius: 10,
    padding: 14,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: 'rgba(94, 168, 232, 0.3)',
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: TYPE.bold,
    color: '#9AA3AD',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  infoText: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.55)',
    lineHeight: 20,
  },
  label: {
    fontSize: TYPE.md,
    fontWeight: TYPE.semibold,
    color: 'rgba(255,255,255,0.70)',
    marginBottom: 8,
    marginTop: 16,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 10,
    padding: 14,
    fontSize: TYPE.lg,
    color: '#fff',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  passwordRow: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 52,
  },
  eyeButton: {
    position: 'absolute',
    right: 14,
    top: 12,
    padding: 2,
  },
  eyeIcon: {
    fontSize: 20,
  },
  regionRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  regionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  regionBtnActive: {
    backgroundColor: 'rgba(94, 168, 232, 0.15)',
    borderColor: '#9AA3AD',
  },
  regionFlag: {
    fontSize: TYPE.xl,
  },
  regionBtnText: {
    fontSize: TYPE.md,
    color: 'rgba(255,255,255,0.55)',
    fontWeight: TYPE.semibold,
  },
  regionBtnTextActive: {
    color: '#9AA3AD',
  },
  connectButton: {
    borderRadius: 12,
    overflow: 'hidden',
    marginTop: 28,
  },
  connectButtonDisabled: {
    opacity: 0.6,
  },
  connectButtonGradient: {
    paddingVertical: 16,
    alignItems: 'center',
    borderRadius: 12,
  },
  connectButtonInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  connectButtonText: {
    fontSize: 17,
    fontWeight: TYPE.bold,
    color: '#fff',
  },
  cancelLink: {
    alignItems: 'center',
    marginTop: 16,
    paddingVertical: 8,
  },
  cancelLinkText: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.40)',
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  securityIcon: {
    fontSize: TYPE.lg,
    marginTop: 1,
  },
  securityText: {
    flex: 1,
    fontSize: TYPE.sm,
    color: 'rgba(255,255,255,0.40)',
    lineHeight: 18,
  },
}));
