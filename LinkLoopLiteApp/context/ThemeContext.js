import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import { DEFAULT_MODE, PALETTES, paletteFor } from '../config/design';
import { setActivePalette } from '../config/themeMap';

const THEME_KEY = '@linkloop_theme';
const DESIGN_MODE_KEY = '@linkloop_design_mode';

// ── Preset Palettes ────────────────────────────────────────────────
// Forest design system (2026-11-29 full-app redo). Every palette is a
// member of the deep-forest family: lime/fern accents over the shared
// #101611 background, so switching palettes never leaves the system.
// Palette ids are unchanged from the old blue system so a saved user
// preference still resolves — it now lands on its forest counterpart.
export const THEME_PALETTES = [
  {
    id: 'loop',
    name: 'Charcoal',
    warrior: '#5EA8E8',
    warriorDark: '#2C4A66',
    member: '#5EA8E8',
    memberDark: '#2C4A66',
    gradient: ['#5EA8E8', '#3E7CB1'],
    memberGradient: ['#5EA8E8', '#3E7CB1'],
  },
  {
    id: 'ocean',
    name: 'Slate',
    warrior: '#8FA6B8',
    warriorDark: '#44525E',
    member: '#8FA6B8',
    memberDark: '#44525E',
    gradient: ['#8FA6B8', '#5E7484'],
    memberGradient: ['#8FA6B8', '#5E7484'],
  },
  {
    id: 'teal',
    name: 'Graphite',
    warrior: '#C9CDD2',
    warriorDark: '#5A6068',
    member: '#C9CDD2',
    memberDark: '#5A6068',
    gradient: ['#C9CDD2', '#8E949B'],
    memberGradient: ['#C9CDD2', '#8E949B'],
  },
  {
    id: 'navy',
    name: 'Midnight',
    warrior: '#7EA2FF',
    warriorDark: '#3A4A7A',
    member: '#7EA2FF',
    memberDark: '#3A4A7A',
    gradient: ['#7EA2FF', '#5468B8'],
    memberGradient: ['#7EA2FF', '#5468B8'],
  },
];

const DEFAULT_PALETTE_ID = 'loop';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [paletteId, setPaletteId] = useState(DEFAULT_PALETTE_ID);
  // Saved preference: ivory | night | auto (follow the system). See config/design.js.
  const [preference, setPreference] = useState(DEFAULT_MODE);
  const system = useColorScheme();
  const designMode = preference === 'auto' ? (system === 'dark' ? 'night' : 'ivory') : preference;

  useEffect(() => {
    AsyncStorage.getItem(THEME_KEY).then((val) => {
      if (val && THEME_PALETTES.find((p) => p.id === val)) {
        setPaletteId(val);
      }
    });
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(DESIGN_MODE_KEY).then((val) => {
      if (val && (PALETTES[val] || val === 'auto')) setPreference(val);
    }).catch(() => {});
  }, []);

  function setDesignMode(mode) {
    if (!PALETTES[mode] && mode !== 'auto') return;
    setPreference(mode);
    AsyncStorage.setItem(DESIGN_MODE_KEY, mode).catch(() => {});
  }

  // Keep native chrome (keyboard, alerts, status bar) in step with the palette;
  // Auto hands control back to the system.
  useEffect(() => {
    try { Appearance.setColorScheme(preference === 'auto' ? null : preference === 'night' ? 'dark' : 'light'); } catch (e) { /* older runtimes */ }
  }, [preference]);

  const palette = THEME_PALETTES.find((p) => p.id === paletteId) || THEME_PALETTES[0];
  // Legacy-color mapping (config/themeMap.js) reads the active palette at
  // render time, so it must be current before any child renders.
  setActivePalette(paletteFor(designMode));

  function setTheme(id) {
    if (THEME_PALETTES.find((p) => p.id === id)) {
      setPaletteId(id);
      AsyncStorage.setItem(THEME_KEY, id);
    }
  }

  // In the ivory/night design language the accent is ink: interactive
  // elements are ink on the canvas, and color is reserved for glucose
  // state. (The legacy palettes remain for the saved-preference list.)
  const design = paletteFor(designMode);
  function getAccent() {
    return design.ink;
  }

  function getAccentDark() {
    return design.inkSoft;
  }

  function getGradient() {
    return [design.ink, design.ink];
  }

  return (
    <ThemeContext.Provider value={{
      paletteId,
      palette: { ...palette, warrior: design.ink, member: design.ink, warriorDark: design.inkSoft, memberDark: design.inkSoft, gradient: [design.ink, design.ink], memberGradient: [design.ink, design.ink] },
      setTheme,
      getAccent,
      getAccentDark,
      getGradient,
      palettes: THEME_PALETTES,
      designMode,
      designPreference: preference,
      setDesignMode,
      design,
    }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

/** The ivory/night design palette for the current mode. */
export function useDesign() {
  const { design, designMode, designPreference, setDesignMode } = useTheme();
  return { p: design, mode: designMode, preference: designPreference, setMode: setDesignMode };
}
