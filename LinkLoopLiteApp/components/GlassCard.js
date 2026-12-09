import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { RADIUS } from '../config/brand';
import { getActivePalette, themed } from '../config/themeMap';

// Layout keys belong to the floating shell; everything else styles the card face.
const SHELL_KEYS = /^(margin|flex|alignSelf|position|top|left|right|bottom|width|zIndex)/;

/**
 * A floating card: ambient shadow, contact shadow, a light top sheen and a
 * hairline edge. Two nested shadow layers are what make it read as lifted.
 */
export default function GlassCard({
  children,
  accent = '#5EA8E8',
  glow = false,
  style,
  noPadding = false,
}) {
  const night = getActivePalette()?.mode === 'night';
  const shade = night ? '#000' : '#2A2112';
  const flat = StyleSheet.flatten(style) || {};
  const shell = {};
  const face = {};
  for (const k of Object.keys(flat)) (SHELL_KEYS.test(k) ? shell : face)[k] = flat[k];
  return (
    <View
      style={[
        styles.shell,
        { shadowColor: shade, shadowOpacity: night ? 0.5 : 0.15 },
        shell,
      ]}
    >
      <View style={[styles.contact, { shadowColor: shade, shadowOpacity: night ? 0.55 : 0.12 }]}>
        <View style={[styles.card, glow && { borderColor: accent + '66' }, face]}>
          <LinearGradient
            colors={night ? ['rgba(255,255,255,0.07)', 'rgba(255,255,255,0)'] : ['rgba(255,255,255,0.9)', 'rgba(255,255,255,0)']}
            style={styles.sheen}
            pointerEvents="none"
          />
          <View style={!noPadding && styles.padding}>{children}</View>
        </View>
      </View>
    </View>
  );
}

const styles = themed(StyleSheet.create({
  shell: {
    marginBottom: 16,
    borderRadius: RADIUS.card,
    backgroundColor: '#1A1D20',
    shadowOffset: { width: 0, height: 14 },
    shadowRadius: 24,
  },
  contact: {
    borderRadius: RADIUS.card,
    backgroundColor: '#1A1D20',
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 5,
  },
  card: {
    backgroundColor: '#1A1D20',
    borderColor: '#2C3136',
    borderRadius: RADIUS.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  sheen: { position: 'absolute', top: 0, left: 0, right: 0, height: '40%' },
  padding: { padding: 20 },
}));
