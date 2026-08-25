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
import { haptic } from '../config/haptics';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { authAPI, circleAPI, pingServer } from '../services/api';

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

  const { login, register, checkAuth } = useAuth();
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
      <View style={styles.logoRow}>
        <Text style={[styles.logoSymbol, { color: accent }]}>∞</Text>
        <Text style={styles.logoText}>LinkLoop</Text>
      </View>
      <Text style={styles.tagline}>Real-time glucose sharing{'\n'}for T1D warriors and the people who care</Text>

      {/* Primary CTAs */}
      <TouchableOpacity style={styles.btnSignIn} onPress={() => resetFields('login')}>
        <LinearGradient
          colors={[accent, accent + 'CC']}
          style={styles.btnSignInGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <Text style={styles.btnSignInText}>Sign In</Text>
        </LinearGradient>
      </TouchableOpacity>

      <TouchableOpacity style={styles.btnJoinCircle} onPress={() => resetFields('join')}>
        <Text style={styles.btnJoinCircleText}>Join a Circle</Text>
      </TouchableOpacity>

      <TouchableOpacity onPress={() => resetFields('register')} style={styles.signUpLink}>
        <Text style={styles.signUpLinkText}>
          New T1D Warrior?{'  '}
          <Text style={[styles.signUpLinkBold, { color: accent }]}>Create an account</Text>
        </Text>
      </TouchableOpacity>
    </View>
  );

  // ── Shared form fields ────────────────────────────────────────────
  const renderForm = () => (
    <View style={styles.formCard}>

      {/* Back button */}
      <TouchableOpacity onPress={() => resetFields('landing')} style={styles.backBtn}>
        <Text style={[styles.backBtnText, { color: accent }]}>←  Back</Text>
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
            placeholderTextColor="#2A6B3A"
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
            placeholderTextColor="#888"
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
            placeholderTextColor="#888"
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
              placeholderTextColor="#888"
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
              placeholderTextColor="#888"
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
                placeholderTextColor="#888"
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
          colors={isJoin ? ['#00D4AA', '#00B895'] : [accent, accent + 'CC']}
          style={styles.submitBtnGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          {isLoading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.submitBtnText}>
              {isLogin ? 'Sign In' : isRegister ? 'Create Account' : isForgot ? 'Send Reset Code' : isReset ? 'Reset Password' : 'Join Circle'}
            </Text>
          )}
        </LinearGradient>
      </TouchableOpacity>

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
      <StatusBar barStyle="light-content" />
      <BloomBackground
        accent={isJoin ? '#00D4AA' : accent}
        secondary={isJoin ? '#4A90D9' : '#00D4AA'}
        variant="login"
        style={styles.gradient}
        contentStyle={styles.gradient}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: 40 + insets.bottom }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <FadeIn delay={200} duration={500}>
          {/* Show small top logo only when a form is open */}
          {(isLogin || isRegister || isJoin || isForgot || isReset) && (
            <View style={styles.topLogo}>
              <Text style={[styles.topLogoSymbol, { color: accent }]}>∞</Text>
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

const styles = StyleSheet.create({
  container: { flex: 1 },
  gradient: { flex: 1 },
  scroll: { flexGrow: 1 },

  // ── Top logo (shown always) ──
  topLogo: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 70,
    paddingBottom: 10,
    gap: 10,
  },
  topLogoSymbol: {
    fontSize: 38,
    fontWeight: TYPE.black,
    color: '#4A90D9',
  },
  topLogoText: {
    fontSize: 34,
    fontWeight: TYPE.extrabold,
    color: '#fff',
    letterSpacing: -0.5,
  },

  // ── Hero / landing ──
  heroSection: {
    paddingHorizontal: 30,
    paddingTop: 30,
    alignItems: 'center',
    backgroundColor: '#0F1F40',
    borderRadius: 28,
    marginHorizontal: 10,
    paddingBottom: 36,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
  },
  logoSymbol: { fontSize: 52, fontWeight: TYPE.black, color: '#4A90D9' },
  logoText: { fontSize: 46, fontWeight: TYPE.extrabold, color: '#fff', letterSpacing: -1 },
  tagline: {
    fontSize: 17,
    color: '#F0F0F0',
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 48,
  },

  btnSignIn: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 14,
  },
  btnSignInGradient: {
    paddingVertical: 18,
    alignItems: 'center',
    borderRadius: 14,
  },
  btnSignInText: { color: '#fff', fontSize: 17, fontWeight: TYPE.bold },

  btnJoinCircle: {
    width: '100%',
    backgroundColor: 'rgba(52,199,89,0.12)',
    borderRadius: 14,
    paddingVertical: 17,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#00D4AA',
    marginBottom: 32,
  },
  btnJoinCircleText: { color: '#00D4AA', fontSize: 17, fontWeight: TYPE.bold },

  signUpLink: { paddingVertical: 8 },
  signUpLinkText: { color: 'rgba(255,255,255,0.70)', fontSize: TYPE.md, textAlign: 'center' },
  signUpLinkBold: { color: '#4A90D9', fontWeight: TYPE.bold },

  // ── Form card ──
  formCard: {
    marginHorizontal: 20,
    marginTop: 16,
    backgroundColor: 'rgba(16,16,28,0.92)',
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  backBtn: { marginBottom: 20 },
  backBtnText: { color: '#4A90D9', fontSize: 15, fontWeight: TYPE.semibold },
  formTitle: { fontSize: TYPE.h3, fontWeight: TYPE.extrabold, color: '#fff', marginBottom: 6 },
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
  methodTabActive: { backgroundColor: '#4A90D9' },
  methodTabText: { fontSize: TYPE.md, color: 'rgba(255,255,255,0.55)', fontWeight: TYPE.semibold },
  methodTabActiveText: { color: '#fff' },

  inputGroup: { marginBottom: 18 },
  inputLabel: { fontSize: 13, fontWeight: TYPE.semibold, color: 'rgba(255,255,255,0.55)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    padding: 15,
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
    color: '#00D4AA',
    borderColor: '#00D4AA',
    borderWidth: 2,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  passwordInput: { flex: 1, padding: 15, fontSize: TYPE.lg, color: '#fff' },
  eyeBtn: { paddingHorizontal: 16, paddingVertical: 12 },
  eyeBtnText: { color: 'rgba(255,255,255,0.40)', fontSize: 13, fontWeight: TYPE.semibold },
  hint: { fontSize: TYPE.sm, color: 'rgba(255,255,255,0.40)', marginTop: 6 },

  submitBtn: {
    borderRadius: 14,
    overflow: 'hidden',
    marginTop: 6,
    marginBottom: 4,
  },
  submitBtnGreen: {},
  submitBtnGradient: {
    padding: 18,
    alignItems: 'center',
    borderRadius: 14,
  },
  submitBtnText: { color: '#fff', fontSize: 17, fontWeight: TYPE.bold },

  crossLink: { paddingTop: 20, alignItems: 'center' },
  crossLinkText: { color: 'rgba(255,255,255,0.40)', fontSize: TYPE.md },
  crossLinkBold: { color: '#4A90D9', fontWeight: TYPE.bold },
});
