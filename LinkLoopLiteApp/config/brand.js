/**
 * LinkLoop Brand System v4 — Master Design Tokens (Charcoal)
 *
 * The 2026-11-29 full-app design redo completed the deep-forest
 * foundation the app chrome already used into one token source:
 * solid #101611 background, solid cards, docked bars, soft lime
 * highlights. Screens and components should take colors from here
 * (or from the ThemeContext palettes, which share these values)
 * instead of hardcoding one-off hexes.
 *
 * Usage:
 *   import { FOREST } from '../config/brand';
 *   <View style={{ backgroundColor: FOREST.card }} />
 */

// ── Canonical Charcoal Tokens (export name kept for compatibility) ──
export const FOREST = {
  bg: '#101214',          // app background
  bar: '#17191C',         // docked nav bar, headers, sheets' chrome
  card: '#1A1D20',        // solid card surface
  cardRaised: '#22262B',  // raised/inner surface on a card
  border: '#2C3136',      // card borders
  borderSoft: '#262B30',  // hairline dividers on the background
  lime: '#5EA8E8',        // primary accent / active highlight
  limeDim: '#3E7CB1',     // mid green for gradients, secondary accents
  fern: '#5EA8E8',        // member accent
  fernDeep: '#2C4A66',    // deep fern (dark member accent)
  pill: '#23272C',        // selected-icon pill behind active tab glyph
  text: '#FFFFFF',        // primary text on forest
  textMuted: '#A7ADB5',   // secondary text / inactive tint
  textFaint: '#6E757D',   // tertiary text, captions
};

// ── Background Palette ─────────────────────────────────────────────
export const BACKGROUND = {
  midnight: FOREST.bg,        // deepest background
  indigo: FOREST.card,        // card backgrounds
  navy: FOREST.bar,           // headers and bars
  navyMid: '#1E2124',         // slightly lighter bar surface
};

// ── Accent Colors ──────────────────────────────────────────────────
export const ACCENT = {
  loopBlue: FOREST.lime,      // primary brand accent (soft lime)
  softSky: '#D6E6F2',         // pale lime tint — gradient ends, washes
  teal: FOREST.fern,          // member accent
};

// ── Glucose State Colors ───────────────────────────────────────────
// Semantic data colors — unchanged by the forest redo.
export const GLUCOSE = {
  inRange: '#4CD964',     // Glucose In-Range Green
  high: '#FFB648',        // Glucose High Amber
  low: '#FF4F4F',         // Glucose Low Red
  urgent: '#CC2222',      // Urgent / critical red (legacy)
};

// ── Surface Colors ─────────────────────────────────────────────────
export const SURFACE = {
  glassLight: 'rgba(255,255,255,0.06)',
  glassDark: 'rgba(16,18,20,0.55)',
  cardDark: FOREST.card,
  cardShadow: 'rgba(0,0,0,0.25)',
  divider: 'rgba(255,255,255,0.08)',
  border: FOREST.border,
};

// ── Gradient Presets ───────────────────────────────────────────────
export const GRADIENTS = {
  loop: [FOREST.lime, FOREST.limeDim],          // primary accent gradient
  loopDeep: [FOREST.card, FOREST.pill],         // deep forest for headers
  healthGlow: ['#4CD964', FOREST.lime],         // Health Glow
  navyCard: [FOREST.bg, FOREST.card],           // card background wash
  inRange: ['#4CD964', '#34C759'],              // In-range state (semantic)
  high: ['#FFB648', '#FF9500'],                 // High glucose state
  low: ['#FF4F4F', '#CC2222'],                  // Low glucose state
};

// ── Shape & Space Scales (2026-11-06 premium pass) ────────────────
// One radius and spacing rhythm for every surface. New components
// should take radii from RADIUS and layout gaps from SPACING instead
// of one-off numbers, so cards, chips and sheets line up app wide.
export const RADIUS = {
  chip: 12,        // small chips, badges, icon tiles
  input: 12,       // text inputs
  row: 14,         // list rows, note boxes
  card: 24,        // primary cards (GlassCard outer)
  cardInner: 23,   // GlassCard inner layer (outer minus border)
  sheet: 22,       // bottom sheets and modals
  pill: 999,       // fully rounded pills and buttons
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
};

// Shared card depth. Softer and tighter than the old per-component
// shadows: a premium card reads as lifted, not floating.
export const ELEVATION = {
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 14 },
    elevation: 7,
  },
};

// ── Trend Context Badges ───────────────────────────────────────────
// Maps CGM trend strings → human label + brand color
export const TREND_CONTEXT = {
  rising_fast: { label: 'Rising Fast',  color: GLUCOSE.high,    icon: '↑↑' },
  rising:      { label: 'Rising',       color: GLUCOSE.high,    icon: '↑'  },
  stable:      { label: 'Stable',       color: GLUCOSE.inRange, icon: '→'  },
  falling:     { label: 'Falling',      color: ACCENT.loopBlue, icon: '↓'  },
  falling_fast:{ label: 'Falling Fast', color: GLUCOSE.low,    icon: '↓↓' },
};

// ── Typography Helpers ─────────────────────────────────────────────
export const FONT = {
  // Use these in tandem with TYPE sizes from config/typography
  glucose:   { fontWeight: '900', letterSpacing: -4 },
  sectionHdr:{ fontWeight: '600', letterSpacing: 1.8, textTransform: 'uppercase' },
  label:     { fontWeight: '500' },
  meta:      { fontWeight: '400', opacity: 0.55 },
};

export const BRAND = {
  FOREST,
  BACKGROUND,
  ACCENT,
  GLUCOSE,
  SURFACE,
  GRADIENTS,
  RADIUS,
  SPACING,
  ELEVATION,
  TREND_CONTEXT,
  FONT,
};

export default BRAND;
