import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { COMPLIANCE_COPY } from '../config/complianceCopy';
import TYPE from '../config/typography';
import { useTheme } from '../context/ThemeContext';

import { themed } from '../config/themeMap';
const DISCLAIMER_KEY = '@linkloop_disclaimer_accepted';
const AI_CONSENT_KEY = '@linkloop_ai_consent_accepted';

export default function HealthDisclaimer() {
  const [visible, setVisible] = useState(false);
  const { palette } = useTheme();
  const accent = palette.warrior;

  useEffect(() => {
    checkDisclaimer();
  }, []);

  const checkDisclaimer = async () => {
    try {
      const accepted = await AsyncStorage.getItem(DISCLAIMER_KEY);
      const aiAccepted = await AsyncStorage.getItem(AI_CONSENT_KEY);
      if (!accepted || !aiAccepted) setVisible(true);
    } catch (err) {
      setVisible(true);
    }
  };

  const handleAccept = async () => {
    try {
      await AsyncStorage.setItem(DISCLAIMER_KEY, 'true');
      await AsyncStorage.setItem(AI_CONSENT_KEY, 'true');
    } catch (err) {}
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="fade" transparent>
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={styles.icon}>💚</Text>
            <Text style={styles.title}>Welcome to LinkLoop</Text>

            <Text style={styles.text}>
              {COMPLIANCE_COPY.APP_LONG}
            </Text>

            <Text style={styles.text}>
              LinkLoop is a personal logging and sharing tool that helps you understand patterns in your own data.
            </Text>

            <Text style={styles.text}>
              • Insights are pattern observations from your own entries{'\n'}
              • This app does not diagnose, treat, or monitor any condition{'\n'}
              • Use your prescribed plan and care team guidance for treatment decisions{'\n'}
              • If symptoms are severe, seek urgent medical care
            </Text>

            <View style={styles.divider} />

            <Text style={styles.sectionTitle}>🤖 AI-Powered Insights</Text>
            <Text style={styles.text}>
              LinkLoop uses <Text style={styles.bold}>AI</Text> to provide personalized glucose insights, trend analysis, and the Ask Loop chat feature. To do this, your glucose readings, mood entries, and threshold settings are sent to <Text style={styles.bold}>Groq</Text> (a third-party inference service currently running <Text style={styles.bold}>OpenAI GPT-OSS</Text>). Your data is used to generate responses and is not used by LinkLoop to train AI models.
            </Text>

            <View style={styles.divider} />

            <Text style={styles.textSmall}>
              By tapping "I Agree" below, you acknowledge that LinkLoop is a personal wellness journal, consent to AI data processing described above, and agree to our{' '}
              <Text
                style={styles.link}
                onPress={() => Linking.openURL('https://vibecmd.com/linkloop/privacy')}
              >
                Privacy Policy
              </Text>
              .
            </Text>

            <TouchableOpacity style={[styles.acceptButton, { backgroundColor: accent }]} onPress={handleAccept}>
              <Text style={styles.acceptButtonText}>I Agree</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = themed(StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { backgroundColor: '#1A1A2E', borderRadius: 16, padding: 25, width: '100%', maxWidth: 400, maxHeight: '85%', borderWidth: 1, borderColor: '#22262B' },
  icon: { fontSize: 48, marginBottom: 15, textAlign: 'center' },
  title: { fontSize: TYPE.xxl, fontWeight: TYPE.bold, color: '#fff', marginBottom: 15, textAlign: 'center' },
  sectionTitle: { fontSize: TYPE.lg, fontWeight: TYPE.bold, color: '#fff', marginBottom: 8 },
  text: { fontSize: TYPE.md, color: '#D0D0D0', lineHeight: 22, marginBottom: 12 },
  textSmall: { fontSize: TYPE.sm, color: '#C8C8C8', lineHeight: 18, marginBottom: 15, textAlign: 'center' },
  bold: { fontWeight: TYPE.bold, color: '#fff' },
  link: { color: '#5EA8E8', textDecorationLine: 'underline' },
  divider: { width: '100%', height: 1, backgroundColor: 'rgba(46,46,72,0.8)', marginVertical: 10 },
  acceptButton: { paddingVertical: 14, paddingHorizontal: 40, borderRadius: 10, alignItems: 'center', marginTop: 5 },
  acceptButtonText: { color: '#fff', fontSize: TYPE.lg, fontWeight: TYPE.bold },
}));
