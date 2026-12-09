/**
 * themeMap.js — maps the legacy dark-palette colors used across the app's
 * stylesheets and inline props onto the ivory/night design language
 * (config/design.js), by ROLE (text / background / border).
 *
 * Why a mapper: ~14k lines of screens carry hard-coded dark colors. The
 * mapper moves them all at once and keeps them consistent; Today and the
 * new components use the palette directly.
 *
 *   themed(StyleSheet.create({...}))  → styles whose colors follow the
 *                                       active palette at access time
 *   T('#fff', 'text')                 → one inline color
 *
 * The active palette is set by ThemeProvider before children render, and
 * the navigation tree is remounted when the mode changes, so reading it
 * at render time is enough.
 *
 * Pure module (no imports) so the node test suite can load it directly.
 */

let active = null;
export function setActivePalette(p) {
  active = p;
}
export function getActivePalette() {
  return active;
}

// ── color parsing ───────────────────────────────────────────────────
function parse(c) {
  if (typeof c !== 'string') return null;
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) {
    const h = m[1];
    return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16), a: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) {
    const h = m[1];
    return {
      r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
      a: m[2] ? parseInt(m[2], 16) / 255 : 1,
    };
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(s);
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] };
  return null;
}

function hsl({ r, g, b }) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0, sat = 0;
  if (d > 0) {
    sat = d / (1 - Math.abs(2 * l - 1));
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: sat, l };
}

function rgba(hex, a) {
  const c = parse(hex);
  if (!c) return hex;
  const al = Math.max(0, Math.min(1, a));
  return al >= 0.999 ? hex : `rgba(${c.r}, ${c.g}, ${c.b}, ${+al.toFixed(3)})`;
}

/** Hue family of a saturated color. */
function family(c) {
  const { h } = hsl(c);
  if (h >= 345 || h < 15) return 'red';
  if (h < 70) return 'amber';
  if (h < 170) return 'green';
  if (h < 265) return 'blue';
  return 'purple';
}

// ── role maps ───────────────────────────────────────────────────────
const TEXT_KEYS = /^(color|tintColor|placeholderTextColor|textDecorationColor|fill|stroke)$/;
const BORDER_KEYS = /^(border\w*Color|outlineColor)$/;
const BG_KEYS = /^(backgroundColor|overlayColor)$/;

function mapText(p, c, raw) {
  if (c.a === 0) return raw;
  const { s, l } = hsl(c);
  const neutral = s < 0.2;
  if (neutral && l >= 0.9) return rgba(p.ink, c.a);                 // white text
  if (neutral && l >= 0.55) return c.a < 0.999 ? rgba(p.inkSoft, c.a) : p.inkSoft; // light gray
  if (neutral && l >= 0.3) return p.inkFaint;                        // mid gray
  if (neutral) return raw;                                           // dark text on a colored pill stays dark
  switch (family(c)) {
    case 'red': return p.low;
    case 'amber': return p.high;
    case 'green': return p.inRange;
    case 'purple': return p.insulin;
    default: return p.ink;                                           // blue accents become ink links
  }
}

function mapBackground(p, c, raw, keyName) {
  if (c.a === 0) return raw;
  const { s, l } = hsl(c);
  const neutral = s < 0.2;
  const isButton = /btn|button|cta|primary|save|submit|claim|send|connect/i.test(keyName || '');
  if (neutral) {
    if (c.r === 0 && c.g === 0 && c.b === 0) return raw;            // scrims stay black
    if (l >= 0.9) {                                                   // white / white-alpha overlays
      return c.a < 0.999 ? rgba(p.ink, c.a * 0.7) : p.surface;
    }
    if (l < 0.085) return p.bg;
    if (l < 0.2) return p.surface;
    if (l < 0.32) return p.surfaceSunk;
    return c.a < 0.999 ? rgba(p.ink, c.a * 0.5) : p.surfaceSunk;
  }
  const fam = family(c);
  if (c.a < 0.6) {                                                    // soft tints
    switch (fam) {
      case 'red': return p.lowBg;
      case 'amber': return p.highBg;
      case 'green': return p.inRangeBg;
      case 'purple': return rgba(p.insulin, 0.14);
      default: return rgba(p.ink, 0.08);
    }
  }
  switch (fam) {                                                      // solid saturated fills
    case 'red': return p.low;
    case 'amber': return p.high;
    case 'green': return p.inRange;
    case 'purple': return p.insulin;
    default: return isButton ? p.ink : p.surfaceSunk;
  }
}

function mapBorder(p, c, raw) {
  if (c.a === 0) return raw;
  const { s } = hsl(c);
  if (s < 0.2) {
    if (c.r === 0 && c.g === 0 && c.b === 0) return raw;
    return p.line;
  }
  switch (family(c)) {
    case 'red': return rgba(p.low, Math.min(1, c.a));
    case 'amber': return rgba(p.high, Math.min(1, c.a));
    case 'green': return rgba(p.inRange, Math.min(1, c.a));
    default: return p.line;
  }
}

/** Map one color for a style property key (or a role name). */
export function mapColor(value, key, styleName) {
  const p = active;
  if (!p || typeof value !== 'string') return value;
  const c = parse(value);
  if (!c) return value;
  if (key === 'shadowColor' || key === 'textShadowColor') return value;
  if (key === 'text' || TEXT_KEYS.test(key)) return mapText(p, c, value);
  if (key === 'border' || BORDER_KEYS.test(key)) return mapBorder(p, c, value);
  if (key === 'background' || BG_KEYS.test(key)) return mapBackground(p, c, value, styleName);
  return value;
}

/** Inline color: T('#fff', 'text' | 'background' | 'border'). */
export function T(value, role = 'text') {
  return mapColor(value, role, '');
}

const ON_COLOR_TEXT = /(btn|button|cta|primary|save|submit|claim|send|connect|action)\w*(text|label)|(text|label)\w*(btn|button)/i;

function mapStyle(name, style) {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return style;
  const out = {};
  const bg = typeof style.backgroundColor === 'string' ? style.backgroundColor : null;
  const solidBlueFill = bg && (() => {
    const c = parse(bg);
    return c && c.a >= 0.6 && hsl(c).s >= 0.2 && family(c) === 'blue';
  })();
  const ivory = active && active.mode === 'ivory';
  for (const k of Object.keys(style)) {
    const v = style[k];
    // Dark glows and heavy drop shadows read as smudges on ivory: drop text
    // shadows and keep card shadows soft.
    if (ivory && /^textShadow/.test(k)) continue;
    if (k === 'shadowOpacity' && typeof v === 'number') { out[k] = ivory ? Math.min(v, 0.08) : v; continue; }
    if (typeof v === 'string' && (TEXT_KEYS.test(k) || BORDER_KEYS.test(k) || BG_KEYS.test(k) || k === 'shadowColor')) {
      let mapped = mapColor(v, k, name);
      // White text on a button that becomes an ink fill must flip to the
      // on-ink color, or it vanishes.
      if (k === 'color') {
        const c = parse(v);
        const whiteSolid = c && c.a >= 0.95 && hsl(c).s < 0.2 && hsl(c).l >= 0.9;
        if (whiteSolid && (solidBlueFill || ON_COLOR_TEXT.test(name))) mapped = active ? active.inkOnInk : mapped;
      }
      out[k] = mapped;
    } else {
      out[k] = v;
    }
  }
  return liftCard(out, name);
}

/**
 * Card-sized, opaque surfaces float: a soft ambient shadow in both modes.
 * Small controls (chips, inputs, buttons under 64pt tall) and translucent
 * fills are left flat so they never show a shadow through themselves.
 */
// Styles that already build their own layered shadow (GlassCard's shell/contact).
const OWN_SHADOW = /^(shell|contact)$/;

function liftCard(style, name) {
  if (OWN_SHADOW.test(name) || !active || typeof style.borderRadius !== 'number' || style.borderRadius < 18) return style;
  if (typeof style.backgroundColor !== 'string') return style;
  const h = style.height ?? style.minHeight;
  if (typeof h === 'number' && h <= 64) return style;
  if (typeof style.width === 'number' && style.width <= 64) return style;
  const bg = parse(style.backgroundColor);
  if (!bg || bg.a < 0.92) return style;
  const night = active.mode === 'night';
  return {
    ...style,
    shadowColor: night ? '#000' : '#2A2112',
    shadowOpacity: night ? 0.45 : 0.14,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 11 },
  };
}

/**
 * Wrap a StyleSheet.create() result. Each style is mapped to the active
 * palette when accessed (cached per palette mode).
 */
export function themed(sheet) {
  const cache = new Map();
  return new Proxy(sheet, {
    get(target, name) {
      if (typeof name !== 'string' || !(name in target)) return target[name];
      const mode = active ? active.mode : 'none';
      const hit = cache.get(name);
      if (hit && hit.mode === mode) return hit.value;
      const value = mapStyle(name, target[name]);
      cache.set(name, { mode, value });
      return value;
    },
  });
}

export default { setActivePalette, getActivePalette, mapColor, T, themed };
