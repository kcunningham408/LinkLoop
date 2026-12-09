import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BloomBackground from '../components/BloomBackground';
import TYPE from '../config/typography';
import { useAuth } from '../context/AuthContext';
import { userAPI } from '../services/api';

import { T, themed } from '../config/themeMap';
export default function EmailRequiredScreen() {
  const insets = useSafeAreaInsets();
  const { checkAuth, logout } = useAuth();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const sendCode = async () => {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      Alert.alert('Valid email required', 'Enter an email address you can access.');
      return;
    }
    setLoading(true);
    try {
      await userAPI.requestEmailVerification(normalized);
      setEmail(normalized);
      setCodeSent(true);
      Alert.alert('Check your email', 'We sent you a 6-digit verification code.');
    } catch (err) {
      Alert.alert('Could not send code', err.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async () => {
    if (!/^\d{6}$/.test(code.trim())) {
      Alert.alert('Enter the code', 'Enter the 6-digit code from your email.');
      return;
    }
    setLoading(true);
    try {
      await userAPI.confirmEmailVerification(code);
      await checkAuth();
    } catch (err) {
      Alert.alert('Verification failed', err.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <BloomBackground accent={T("#5EA8E8", 'text')} secondary={T("#9AA3AD", 'text')} variant="login" style={styles.container} contentStyle={styles.container}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.content, { paddingTop: insets.top + 36, paddingBottom: insets.bottom + 24 }]}>
        <Text style={styles.logo}>∞ LinkLoop</Text>
        <View style={styles.card}>
          <Text style={styles.title}>Add your email</Text>
          <Text style={styles.subtitle}>An email is required so you can recover your account and receive important account notices.</Text>
          <Text style={styles.label}>Email address</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            editable={!codeSent && !loading}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            placeholder="you@example.com"
            placeholderTextColor={T("rgba(255,255,255,0.35)", 'text')}
          />
          {codeSent && (
            <>
              <Text style={styles.label}>Verification code</Text>
              <TextInput
                style={[styles.input, styles.codeInput]}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                maxLength={6}
                placeholder="000000"
                placeholderTextColor={T("rgba(255,255,255,0.35)", 'text')}
              />
            </>
          )}
          <TouchableOpacity style={styles.primaryButton} onPress={codeSent ? verifyCode : sendCode} disabled={loading}>
            {loading ? <ActivityIndicator color={T("#fff", 'text')} /> : <Text style={styles.primaryText}>{codeSent ? 'Verify Email' : 'Send Verification Code'}</Text>}
          </TouchableOpacity>
          {codeSent && <TouchableOpacity onPress={() => { setCodeSent(false); setCode(''); }} disabled={loading}><Text style={styles.link}>Use a different email</Text></TouchableOpacity>}
          <TouchableOpacity onPress={logout} disabled={loading}><Text style={styles.signOut}>Sign out</Text></TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </BloomBackground>
  );
}

const styles = themed(StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1, justifyContent: 'center', paddingHorizontal: 22 },
  logo: { color: '#fff', fontSize: 30, fontWeight: TYPE.black, textAlign: 'center', marginBottom: 24 },
  card: { backgroundColor: '#17191C', borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', padding: 24 },
  title: { color: '#fff', fontSize: 26, fontWeight: TYPE.black, textAlign: 'center' },
  subtitle: { color: 'rgba(255,255,255,0.72)', fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10, marginBottom: 24 },
  label: { color: 'rgba(255,255,255,0.75)', fontSize: 13, fontWeight: TYPE.bold, marginBottom: 7 },
  input: { backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 12, color: '#fff', fontSize: 16, paddingHorizontal: 14, paddingVertical: 14, marginBottom: 18 },
  codeInput: { fontSize: 24, letterSpacing: 8, textAlign: 'center' },
  primaryButton: { minHeight: 52, borderRadius: 13, backgroundColor: '#5EA8E8', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: TYPE.bold },
  link: { color: '#74B7FF', textAlign: 'center', fontWeight: TYPE.bold, marginTop: 18 },
  signOut: { color: 'rgba(255,255,255,0.55)', textAlign: 'center', marginTop: 22 },
}));
