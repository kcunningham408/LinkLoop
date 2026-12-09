import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView, Platform,
    ScrollView, StatusBar,
    StyleSheet, Text,
    TextInput, TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BloomBackground from '../components/BloomBackground';
import { FadeIn } from '../config/animations';
import { ACCENT, SURFACE } from '../config/brand';
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { authAPI, circleAPI, pingServer } from '../services/api';

import { getActivePalette, T, themed } from '../config/themeMap';
// mode: 'landing' | 'login' | 'register' | 'join' | 'forgot' | 'reset'
export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState('landing');
  const [loginMethod, setLoginMethod] = useState('email');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetIdentifier, setResetIdentifier] = useState('');

  const nameRef = useRef(null);
  const identifierRef = useRef(null);
  const passwordRef = useRef(null);
  const inviteRef = useRef(null);
  const resetCodeRef = useRef(null);
  const newPasswordRef = useRef(null);

  const { login, register, checkAuth, enterDemo } = useAuth();
  // B6: if an auth attempt runs long, the Render server is likely cold —
  // show a calm warm-up hint instead of a bare spinner.
  const [showWarming, setShowWarming] = useState(false);
  useEffect(() => {
    if (!isLoading) { setShowWarming(false); return undefined; }
    const t = setTimeout(() => setShowWarming(true), 3000);
    return () => clearTimeout(t);
  }, [isLoading]);
  const { palette } = useTheme();
  const accent = palette.warrior;

  useEffect(() => {
    pingServer();
  }, []);

  const resetFields = (newMode) => {
    haptic.light();
    setMode(newMode);
    setIdentifier('');
    setPassword('');
    setName('');
    setInviteCode('');
    setShowPassword(false);
    setLoginMethod('email');
    setResetCode('');
    setNewPassword('');
    if (newMode !== 'reset') setResetIdentifier('');
  };

  const handleSubmit = async () => {
    haptic.medium();
    if (mode === 'login') {
      if (!identifier || !password) {
        haptic.error();
        Alert.alert('Error', 'Please enter your email/phone and password');
        return;
      }
      setIsLoading(true);
      try {
        await login(identifier, password);
        haptic.success();
      } catch (err) {
        haptic.error();
        Alert.alert('Sign In Failed', err.message || 'Check your credentials and try again');
      } finally {
        setIsLoading(false);
      }

    } else if (mode === 'register') {
      if (!identifier || !password || !name) {
        haptic.error();
        Alert.alert('Error', 'Please fill in all fields');
        return;
      }
      if (password.length < 10) {
        Alert.alert('Error', 'Password must be at least 10 characters');
        return;
      }
      setIsLoading(true);
      try {
        await register(identifier, password, name, 'warrior');
        haptic.success();
      } catch (err) {
        haptic.error();
        Alert.alert('Sign Up Failed', err.message || 'Something went wrong');
      } finally {
        setIsLoading(false);
      }

    } else if (mode === 'join') {
      if (!inviteCode || !name || !identifier || !password) {
        haptic.error();
        Alert.alert('Error', 'Please fill in all fields');
        return;
      }
      if (password.length < 10) {
        Alert.alert('Error', 'Password must be at least 10 characters');
        return;
      }
      setIsLoading(true);
      try {
        await register(identifier, password, name, 'member');
        await circleAPI.joinCircle(inviteCode.trim().toUpperCase());
        // Refresh user profile so activeViewingId + role update immediately
        // Without this, the app shows warrior tabs instead of member tabs
        await checkAuth();
        haptic.success();
      } catch (err) {
        haptic.error();
        Alert.alert('Join Failed', err.message || 'Invalid invite code or sign-up issue');
      } finally {
        setIsLoading(false);
      }

    } else if (mode === 'forgot') {
      if (!identifier) {
        haptic.error();
        Alert.alert('Error', 'Please enter your email address');
        return;
      }
      setIsLoading(true);
      try {
        await authAPI.forgotPassword(identifier);
        setResetIdentifier(identifier);
        setMode('reset');
        Alert.alert('Check Your Email', 'If an account exists, a 6-digit reset code was sent to its email address. It expires in 15 minutes.');
      } catch (err) {
        Alert.alert('Error', err.message || 'Could not send reset code');
      } finally {
        setIsLoading(false);
      }

    } else if (mode === 'reset') {
      if (!resetCode || !newPassword) {
        Alert.alert('Error', 'Please enter the reset code and a new password');
        return;
      }
      if (newPassword.length < 10) {
        Alert.alert('Error', 'Password must be at least 10 characters');
        return;
      }
      setIsLoading(true);
      try {
        const data = await authAPI.resetPassword(resetIdentifier, resetCode.trim(), newPassword);
        if (data.token) await checkAuth();
        Alert.alert('Success', 'Your password has been reset!');
      } catch (err) {
        Alert.alert('Reset Failed', err.message || 'Invalid code or something went wrong');
      } finally {
        setIsLoading(false);
      }
    }
  };

  const isJoin = mode === 'join';
  const isRegister = mode === 'register';
  const isLogin = mode === 'login';
  const isForgot = mode === 'forgot';
  const isReset = mode === 'reset';

  // ── Hero section shown when no form is active (landing) ──────────
  const renderHero = () => (
    <View style={styles.heroSection}>
      <View style={styles.eyebrow}>
        <View style={styles.eyebrowDot} />
        <Text style={styles.eyebrowText}>YOUR CARE CIRCLE, CONNECTED</Text>
      </View>

      <View style={styles.heroMark}>
        <View style={styles.heroMarkGlow} />
        <Text style={[styles.heroMarkSymbol, { color: accent }]}>∞</Text>
      </View>

      <View style={styles.logoRow}>
        <Text style={styles.logoText}>LinkLoop</Text>
      </View>
      <Text style={styles.heroTitle}>Glucose updates that keep{`\n`}everyone close.</Text>
      <Text style={styles.tagline}>A calm, private place for families to follow real-time Dexcom data and support the person they love.</Text>

      <View style={styles.trustRow}>
        <View style={styles.trustItem}><View style={styles.trustDot} /><Text style={styles.trustText}>Live updates</Text></View>
        <View style={styles.trustDivider} />
        <View style={styles.trustItem}><View style={styles.trustDot} /><Text style={styles.trustText}>Private circles</Text></View>
      </View>

      {/* Primary CTAs */}
      <TouchableOpacity style={styles.btnSignIn} onPress={() => resetFields('login')}>
        <LinearGradient
          colors={[accent, accent + 'CC']}
          style={styles.btnSignInGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <Text style={styles.btnSignInText}>Sign in to LinkLoop</Text>
        </LinearGradient>
      </TouchableOpacity>

      <TouchableOpacity style={styles.btnJoinCircle} onPress={() => resetFields('join')}>
        <Text style={styles.btnJoinCircleText}>Join with an invite code</Text>
      </TouchableOpacity>

      <TouchableOpacity onPress={() => resetFields('register')} style={styles.signUpLink}>
        <Text style={styles.signUpLinkText}>
          Setting up glucose sharing?{'  '}
          <Text style={[styles.signUpLinkBold, { color: accent }]}>Create an account</Text>
        </Text>
      </TouchableOpacity>

      {/* B2: demo mode — sample data for a fictional warrior, no account needed */}
      <TouchableOpacity
        style={styles.btnDemo}
        onPress={() => { haptic.light(); enterDemo(); }}
        accessibilityRole="button"
        accessibilityLabel="Explore the demo with sample data"
      >
        <Text style={styles.btnDemoText}>Explore the demo</Text>
        <Text style={styles.btnDemoSub}>Sample data for Alex — no account needed</Text>
      </TouchableOpacity>
    </View>
  );

  // ── Shared form fields ────────────────────────────────────────────
  const renderForm = () => (
    <View style={styles.formCard}>

      {/* Back button */}
      <TouchableOpacity onPress={() => resetFields('landing')} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back to welcome screen">
        <Text style={[styles.backArrow, { color: accent }]}>‹</Text>
        <Text style={styles.backBtnText}>Back</Text>
      </TouchableOpacity>

      {/* Form title */}
      <Text style={styles.formTitle}>
        {isLogin ? 'Welcome back' : isRegister ? 'Create your account' : isForgot ? 'Forgot Password' : isReset ? 'Reset Password' : 'Join a Care Circle'}
      </Text>
      {isLogin && (
        <Text style={styles.formSubtitle}>Sign in to your LinkLoop account</Text>
      )}
      {isRegister && (
        <Text style={styles.formSubtitle}>Start sharing your glucose data with loved ones</Text>
      )}
      {isJoin && (
        <Text style={styles.formSubtitle}>Enter your invite code to get connected automatically</Text>
      )}
      {isForgot && (
        <Text style={styles.formSubtitle}>Enter your email and we'll send you a reset code</Text>
      )}
      {isReset && (
        <Text style={styles.formSubtitle}>Enter the 6-digit code and your new password</Text>
      )}

      {/* Invite code — join only */}
      {isJoin && (
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Invite Code</Text>
          <TextInput
            ref={inviteRef}
            style={[styles.input, styles.inviteInput]}
            placeholder="e.g. A1B2C3D4"
            placeholderTextColor={T("#2A6B3A", 'text')}
            value={inviteCode}
            onChangeText={(t) => setInviteCode(t.toUpperCase())}
            autoCapitalize="characters"
            maxLength={8}
            returnKeyType="next"
            blurOnSubmit={false}
            onSubmitEditing={() => nameRef.current?.focus()}
          />
        </View>
      )}

      {/* Name — register + join */}
      {(isRegister || isJoin) && (
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Your Name</Text>
          <TextInput
            ref={nameRef}
            style={styles.input}
            placeholder="Your name"
            placeholderTextColor={T("#888", 'text')}
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            returnKeyType="next"
            blurOnSubmit={false}
            onSubmitEditing={() => identifierRef.current?.focus()}
          />
        </View>
      )}

      {/* Email / Phone toggle — not shown on reset mode */}
      {!isReset && !isForgot && (
        <View style={styles.methodToggle}>
          <TouchableOpacity
            style={[styles.methodTab, loginMethod === 'email' && [styles.methodTabActive, { backgroundColor: accent }]]}
            onPress={() => { setLoginMethod('email'); setIdentifier(''); }}
          >
            <Text style={[styles.methodTabText, loginMethod === 'email' && styles.methodTabActiveText]}>Email</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.methodTab, loginMethod === 'phone' && [styles.methodTabActive, { backgroundColor: accent }]]}
            onPress={() => { setLoginMethod('phone'); setIdentifier(''); }}
          >
            <Text style={[styles.methodTabText, loginMethod === 'phone' && styles.methodTabActiveText]}>Phone</Text>
          </TouchableOpacity>
        </View>
      )}

      {!isReset && (
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>{isForgot ? 'Email' : loginMethod === 'email' ? 'Email' : 'Phone Number'}</Text>
          <TextInput
            ref={identifierRef}
            style={styles.input}
            placeholder={isForgot || loginMethod === 'email' ? 'your@email.com' : '(555) 123-4567'}
            placeholderTextColor={T("#888", 'text')}
            value={identifier}
            onChangeText={setIdentifier}
            keyboardType={isForgot || loginMethod === 'email' ? 'email-address' : 'phone-pad'}
            autoComplete={isForgot || loginMethod === 'email' ? 'email' : 'tel'}
            textContentType={isForgot || loginMethod === 'email' ? 'emailAddress' : 'telephoneNumber'}
            autoCapitalize="none"
            returnKeyType={isForgot ? 'go' : 'next'}
            blurOnSubmit={isForgot}
            onSubmitEditing={() => isForgot ? handleSubmit() : passwordRef.current?.focus()}
          />
        </View>
      )}

      {/* Password — login, register, join only */}
      {!isForgot && !isReset && (
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              ref={passwordRef}
              style={styles.passwordInput}
              placeholder="Password"
              placeholderTextColor={T("#888", 'text')}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              textContentType="password"
              autoComplete="password"
              returnKeyType="go"
              onSubmitEditing={handleSubmit}
            />
            <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowPassword(!showPassword)}>
              <Text style={styles.eyeBtnText}>{showPassword ? 'Hide' : 'Show'}</Text>
            </TouchableOpacity>
          </View>
          {!isLogin && <Text style={styles.hint}>At least 10 characters</Text>}
        </View>
      )}

      {/* Reset code + new password — reset mode only */}
      {isReset && (
        <>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>6-Digit Reset Code</Text>
            <TextInput
              ref={resetCodeRef}
              style={[styles.input, { textAlign: 'center', letterSpacing: 6, fontSize: TYPE.xxl, fontWeight: TYPE.extrabold }]}
              placeholder="000000"
              placeholderTextColor={T("#888", 'text')}
              value={resetCode}
              onChangeText={setResetCode}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              maxLength={6}
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => newPasswordRef.current?.focus()}
            />
          </View>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>New Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                ref={newPasswordRef}
                style={styles.passwordInput}
                placeholder="New password"
                placeholderTextColor={T("#888", 'text')}
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry={!showPassword}
                textContentType="newPassword"
                autoComplete="password"
                returnKeyType="go"
                onSubmitEditing={handleSubmit}
              />
              <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowPassword(!showPassword)}>
                <Text style={styles.eyeBtnText}>{showPassword ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.hint}>At least 10 characters</Text>
          </View>
        </>
      )}

      {/* Submit */}
      <TouchableOpacity
        style={[
          styles.submitBtn,
          isJoin && styles.submitBtnGreen,
        ]}
        onPress={handleSubmit}
        disabled={isLoading}
      >
        <LinearGradient
          colors={isJoin ? [T('#9AA3AD', 'background'), T('#3E6B8C', 'background')] : [accent, accent + 'CC']}
          style={styles.submitBtnGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          {isLoading ? (
            <ActivityIndicator color={T("#fff", 'text')} />
          ) : (
            <Text style={styles.submitBtnText}>
              {isLogin ? 'Sign In' : isRegister ? 'Create Account' : isForgot ? 'Send Reset Code' : isReset ? 'Reset Password' : 'Join Circle'}
            </Text>
          )}
        </LinearGradient>
      </TouchableOpacity>

      {/* B6: cold-server warm-up hint, appears when sign-in runs >3s */}
      {isLoading && showWarming && (
        <Text style={styles.warmingText}>Waking the server up… The first sign-in of the day can take a few extra seconds.</Text>
      )}

      {/* Sign up / sign in crosslinks */}
      {isLogin && (
        <>
          <TouchableOpacity onPress={() => resetFields('forgot')} style={styles.crossLink}>
            <Text style={styles.crossLinkText}>
              <Text style={[styles.crossLinkBold, { color: accent }]}>Forgot Password?</Text>
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => resetFields('register')} style={styles.crossLink}>
            <Text style={styles.crossLinkText}>
              New here?{'  '}<Text style={[styles.crossLinkBold, { color: accent }]}>Create a free account</Text>
            </Text>
          </TouchableOpacity>
        </>
      )}
      {isRegister && (
        <TouchableOpacity onPress={() => resetFields('login')} style={styles.crossLink}>
          <Text style={styles.crossLinkText}>
            Already have an account?{'  '}<Text style={[styles.crossLinkBold, { color: accent }]}>Sign In</Text>
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );

  // ── Landing mode: no form shown yet ──────────────────────────────

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar barStyle={getActivePalette()?.mode === 'ivory' ? 'dark-content' : 'light-content'} />
      <BloomBackground
        accent={isJoin ? T('#9AA3AD', 'text') : accent}
        secondary={isJoin ? T('#5EA8E8', 'text') : T('#9AA3AD', 'text')}
        variant="login"
        style={styles.gradient}
        contentStyle={styles.gradient}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: Math.max(insets.top + 12, 24), paddingBottom: 40 + insets.bottom }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <FadeIn delay={200} duration={500}>
          {/* Show small top logo only when a form is open */}
          {(isLogin || isRegister || isJoin || isForgot || isReset) && (
            <View style={styles.topLogo}>
              <View style={[styles.topLogoMark, { borderColor: accent + '55' }]}>
                <Text style={[styles.topLogoSymbol, { color: accent }]}>∞</Text>
              </View>
              <Text style={styles.topLogoText}>LinkLoop</Text>
            </View>
          )}

          {/* Landing CTAs or form */}
          {isLogin || isRegister || isJoin || isForgot || isReset ? renderForm() : renderHero()}
          </FadeIn>
        </ScrollView>
      </BloomBackground>
    </KeyboardAvoidingView>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1 },
  gradient: { flex: 1 },
  scroll: { flexGrow: 1 },

  // ── Top logo (shown always) ──
  topLogo: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 24,
    paddingBottom: 4,
    gap: 9,
  },
  topLogoMark: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(94,168,232,0.10)',
    borderWidth: 1,
  },
  topLogoSymbol: {
    fontSize: 29,
    fontWeight: TYPE.black,
    color: '#5EA8E8',
    marginTop: -2,
  },
  topLogoText: {
    fontSize: 26,
    fontWeight: TYPE.extrabold,
    color: '#fff',
    letterSpacing: -0.7,
  },

  // ── Hero / landing ──
  heroSection: {
    flex: 1,
    paddingHorizontal: 26,
    paddingTop: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,15,31,0.91)',
    borderRadius: 32,
    marginHorizontal: 14,
    marginVertical: 10,
    paddingBottom: 30,
    borderWidth: 1,
    borderColor: SURFACE.border,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 16 },
    elevation: 10,
  },
  eyebrow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: 'rgba(190,214,235,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(190,214,235,0.15)',
    marginBottom: 20,
  },
  eyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#4CD964',
    marginRight: 8,
    shadowColor: '#4CD964',
    shadowOpacity: 0.8,
    shadowRadius: 5,
  },
  eyebrowText: {
    color: '#C8D6F8',
    fontSize: 10,
    fontWeight: TYPE.bold,
    letterSpacing: 1.4,
  },
  heroMark: {
    width: 76,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  heroMarkGlow: {
    position: 'absolute',
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(94,168,232,0.13)',
    borderWidth: 1,
    borderColor: 'rgba(190,214,235,0.18)',
  },
  heroMarkSymbol: {
    fontSize: 52,
    fontWeight: TYPE.black,
    marginTop: -5,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  logoText: { fontSize: 38, fontWeight: TYPE.black, color: '#fff', letterSpacing: -1.4 },
  heroTitle: {
    fontSize: 24,
    lineHeight: 31,
    color: '#F7F9FF',
    fontWeight: TYPE.bold,
    textAlign: 'center',
    letterSpacing: -0.5,
    marginBottom: 12,
  },
  tagline: {
    fontSize: 15,
    color: 'rgba(233,239,255,0.67)',
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 330,
    marginBottom: 20,
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 30,
  },
  trustItem: { flexDirection: 'row', alignItems: 'center' },
  trustDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: ACCENT.softSky, marginRight: 7 },
  trustText: { color: 'rgba(225,233,255,0.66)', fontSize: TYPE.sm, fontWeight: TYPE.medium },
  trustDivider: { width: 1, height: 12, backgroundColor: 'rgba(255,255,255,0.14)', marginHorizontal: 14 },

  btnSignIn: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 14,
  },
  btnSignInGradient: {
    minHeight: 56,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 16,
  },
  btnSignInText: { color: '#fff', fontSize: 17, fontWeight: TYPE.bold },

  btnJoinCircle: {
    width: '100%',
    minHeight: 54,
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.045)',
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(190,214,235,0.30)',
    marginBottom: 22,
  },
  btnJoinCircleText: { color: '#E3EBF2', fontSize: 16, fontWeight: TYPE.semibold },

  btnDemo: {
    width: '100%',
    marginTop: 16,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(190,214,235,0.40)',
    backgroundColor: 'rgba(94,168,232,0.07)',
  },
  btnDemoText: { color: '#E3EBF2', fontSize: 15, fontWeight: TYPE.bold },
  btnDemoSub: { color: 'rgba(225,233,255,0.55)', fontSize: TYPE.sm, marginTop: 3 },
  warmingText: {
    color: 'rgba(220,230,255,0.75)',
    fontSize: TYPE.sm,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 12,
    paddingHorizontal: 8,
  },

  signUpLink: { paddingVertical: 8 },
  signUpLinkText: { color: 'rgba(255,255,255,0.70)', fontSize: TYPE.md, textAlign: 'center' },
  signUpLinkBold: { color: '#5EA8E8', fontWeight: TYPE.bold },

  // ── Form card ──
  formCard: {
    marginHorizontal: 20,
    marginTop: 18,
    marginBottom: 12,
    backgroundColor: 'rgba(10,15,31,0.94)',
    borderRadius: 28,
    padding: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  backBtn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginBottom: 12, marginLeft: -4, paddingRight: 12 },
  backArrow: { fontSize: 32, lineHeight: 34, marginRight: 3, marginTop: -2 },
  backBtnText: { color: '#E3EBF2', fontSize: 15, fontWeight: TYPE.semibold },
  formTitle: { fontSize: TYPE.h2, letterSpacing: -0.7, fontWeight: TYPE.extrabold, color: '#fff', marginBottom: 7 },
  formSubtitle: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', marginBottom: 28, lineHeight: 20 },

  methodToggle: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: 10,
    padding: 3,
    marginBottom: 20,
  },
  methodTab: {
    flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center',
  },
  methodTabActive: { backgroundColor: '#5EA8E8' },
  methodTabText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', fontWeight: TYPE.semibold },
  methodTabActiveText: { color: '#fff' },

  inputGroup: { marginBottom: 18 },
  inputLabel: { fontSize: 13, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.55)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    minHeight: 54,
    backgroundColor: 'rgba(255,255,255,0.055)',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: TYPE.lg,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    color: '#fff',
  },
  inviteInput: {
    fontSize: TYPE.xxl,
    textAlign: 'center',
    letterSpacing: 8,
    fontWeight: TYPE.extrabold,
    color: '#9AA3AD',
    borderColor: '#9AA3AD',
    borderWidth: 2,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    backgroundColor: 'rgba(255,255,255,0.055)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  passwordInput: { flex: 1, paddingHorizontal: 16, paddingVertical: 14, fontSize: TYPE.lg, color: '#fff' },
  eyeBtn: { paddingHorizontal: 16, paddingVertical: 12 },
  eyeBtnText: { color: 'rgba(255,255,255,0.40)', fontSize: 13, fontWeight: TYPE.semibold },
  hint: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)', marginTop: 6 },

  submitBtn: {
    borderRadius: 16,
    overflow: 'hidden',
    marginTop: 6,
    marginBottom: 4,
  },
  submitBtnGreen: {},
  submitBtnGradient: {
    minHeight: 56,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 16,
  },
  submitBtnText: { color: '#fff', fontSize: 17, fontWeight: TYPE.bold },

  crossLink: { paddingTop: 20, alignItems: 'center' },
  crossLinkText: { color: 'rgba(255,255,255,0.40)', fontSize: TYPE.md },
  crossLinkBold: { color: '#5EA8E8', fontWeight: TYPE.bold },
}));
