// Hand-crafted premium SVG icons — each with its own unique visual identity
import Svg, { Defs, Ellipse, G, Path, RadialGradient, Rect, Stop, Circle as SvgCircle, LinearGradient as SvgGrad } from 'react-native-svg';

import { T } from '../config/themeMap';
/* Lighten a hex colour toward white */
function lift(hex, amt = 0.4) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 0xff) + Math.round(255 * amt)));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + Math.round(255 * amt)));
  const b = Math.max(0, Math.min(255, (n & 0xff) + Math.round(255 * amt)));
  return `rgb(${r},${g},${b})`;
}

const SZ = 32; // icon size

/* ═══════════════════════════════════════════════════════════
   1.  CGM — Live pulse monitor with glowing tracking dot
   Style: Thick neon ECG line + radial glow on the peak
   ═══════════════════════════════════════════════════════════ */
export function PulseIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="pls" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={lift(tint, 0.35)} />
          <Stop offset="0.5" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, 0.35)} />
        </SvgGrad>
        <RadialGradient id="plsDot" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={T("#fff", 'text')} />
          <Stop offset="0.4" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      {/* Glow behind the peak */}
      <SvgCircle cx="16" cy="8" r="6" fill="url(#plsDot)" opacity={0.5} />
      {/* ECG line */}
      <Path
        d="M1 18h6l2.5 6 4-16 4 16 2.5-6H31"
        stroke="url(#pls)" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
        fill="none"
      />
      {/* Tracking dot */}
      <SvgCircle cx="20" cy="18" r="2.2" fill={T("#fff", 'text')} />
      <SvgCircle cx="20" cy="18" r="1.2" fill={tint} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   2.  Alerts — Ringing bell with notification pulse rings
   Style: Solid filled bell + animated-looking concentric arcs
   ═══════════════════════════════════════════════════════════ */
export function BellIcon({ size = SZ, tint = '#CC2222' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="bel" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Pulse rings */}
      <Path d="M5 8a11 11 0 0 1 3-5" stroke={tint} strokeWidth={1.4} strokeLinecap="round" opacity={0.25} />
      <Path d="M27 8a11 11 0 0 0-3-5" stroke={tint} strokeWidth={1.4} strokeLinecap="round" opacity={0.25} />
      <Path d="M7 10a8 8 0 0 1 2-4" stroke={tint} strokeWidth={1.4} strokeLinecap="round" opacity={0.45} />
      <Path d="M25 10a8 8 0 0 0-2-4" stroke={tint} strokeWidth={1.4} strokeLinecap="round" opacity={0.45} />
      {/* Bell body — solid gradient fill */}
      <Path
        d="M10 12a6 6 0 0 1 12 0c0 5.5 2.5 7.5 3 8H7c.5-.5 3-2.5 3-8z"
        fill="url(#bel)"
      />
      {/* Clapper */}
      <Path d="M13.5 26a2.8 2.8 0 0 0 5 0" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      {/* Highlight streak */}
      <Path d="M14 9.5c0-1 .9-2 2-2" stroke={T("#fff", 'border')} strokeWidth={1.2} strokeLinecap="round" opacity={0.45} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   3.  Insights — Glowing light bulb with radiating rays
   Style: Bulb with warm radial glow + sunburst rays
   ═══════════════════════════════════════════════════════════ */
export function LightbulbIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <RadialGradient id="bulbGlow" cx="50%" cy="40%" r="50%">
          <Stop offset="0" stopColor={lift(tint, 0.6)} stopOpacity="0.55" />
          <Stop offset="0.7" stopColor={tint} stopOpacity="0.12" />
          <Stop offset="1" stopColor={tint} stopOpacity="0" />
        </RadialGradient>
        <SvgGrad id="bulb" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.55)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Ambient glow */}
      <SvgCircle cx="16" cy="13" r="14" fill="url(#bulbGlow)" />
      {/* Rays */}
      <G stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.4}>
        <Path d="M16 1v3" />
        <Path d="M6.5 5.5l2 2" />
        <Path d="M25.5 5.5l-2 2" />
        <Path d="M3 15h3" />
        <Path d="M26 15h3" />
      </G>
      {/* Bulb glass */}
      <Path
        d="M20 17c.3-1.3 1-2.3 2-3.3A7 7 0 1 0 10 13.7c1 1 1.7 2 2 3.3"
        fill="url(#bulb)" fillOpacity={0.25}
        stroke="url(#bulb)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      />
      {/* Base */}
      <Rect x="11" y="22" width="10" height="2" rx="1" fill={tint} opacity={0.7} />
      <Rect x="12" y="25.5" width="8" height="2" rx="1" fill={tint} opacity={0.5} />
      {/* Filament */}
      <Path d="M13.5 13a3 3 0 0 1 5 0" stroke={T("#fff", 'border')} strokeWidth={1.3} strokeLinecap="round" opacity={0.5} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   4.  Circle — Interconnected people hub
   Style: Three overlapping heads joined by a linking arc
   ═══════════════════════════════════════════════════════════ */
export function PeopleIcon({ size = SZ, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ppl" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.45)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Connecting arc behind */}
      <Path
        d="M5 26c0-4 3-7 7-7h8c4 0 7 3 7 7"
        stroke={tint} strokeWidth={1.4} strokeLinecap="round" opacity={0.18}
        fill={tint} fillOpacity={0.06}
      />
      {/* Back person (right, faded) */}
      <SvgCircle cx="24" cy="10" r="3.2" fill={tint} opacity={0.3} />
      <Path d="M19.5 26v-1c0-2.5 1.8-4.5 4.5-4.5s4.5 2 4.5 4.5v1" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.2} />
      {/* Back person (left, faded) */}
      <SvgCircle cx="8" cy="10" r="3.2" fill={tint} opacity={0.3} />
      <Path d="M3.5 26v-1c0-2.5 1.8-4.5 4.5-4.5s4.5 2 4.5 4.5v1" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.2} />
      {/* Front person (centre, prominent) */}
      <SvgCircle cx="16" cy="8" r="4" fill="url(#ppl)" />
      <Path
        d="M9 26v-1.5c0-3 2.5-5.5 7-5.5s7 2.5 7 5.5V26"
        fill="url(#ppl)" fillOpacity={0.25}
        stroke="url(#ppl)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      />
      {/* Shine on head */}
      <SvgCircle cx="14.5" cy="6.5" r="1.2" fill={T("#fff", 'text')} opacity={0.3} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   5.  Messages — Layered chat bubbles
   Style: Two offset bubbles with typing dots in front one
   ═══════════════════════════════════════════════════════════ */
export function ChatIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="cht" x1="0" y1="0" x2="0.7" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Back bubble (larger, faded) */}
      <Path
        d="M28 8H14a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h1l3 4 3-4h3a4 4 0 0 0 4-4v-6a4 4 0 0 0-4-4z"
        fill={tint} fillOpacity={0.12}
        stroke={tint} strokeWidth={1.2} opacity={0.3}
      />
      {/* Front bubble */}
      <Path
        d="M22 4H8a4 4 0 0 0-4 4v7a4 4 0 0 0 4 4h1l2.5 4L14 19h8a4 4 0 0 0 4-4V8a4 4 0 0 0-4-4z"
        fill="url(#cht)" fillOpacity={0.2}
        stroke="url(#cht)" strokeWidth={2} strokeLinejoin="round"
      />
      {/* Typing indicator dots */}
      <SvgCircle cx="11" cy="11.5" r="1.4" fill="url(#cht)" />
      <SvgCircle cx="15" cy="11.5" r="1.4" fill="url(#cht)" opacity={0.7} />
      <SvgCircle cx="19" cy="11.5" r="1.4" fill="url(#cht)" opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   6.  Mood — Warm sunshine smiley
   Style: Rounded face with blush cheeks + sun-ray corona
   ═══════════════════════════════════════════════════════════ */
export function SmileIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <RadialGradient id="faceFill" cx="50%" cy="45%" r="50%">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </RadialGradient>
      </Defs>
      {/* Sun rays */}
      <G stroke={tint} strokeWidth={2} strokeLinecap="round" opacity={0.22}>
        <Path d="M16 2v4" />
        <Path d="M16 26v4" />
        <Path d="M2 16h4" />
        <Path d="M26 16h4" />
        <Path d="M6.1 6.1l2.8 2.8" />
        <Path d="M23.1 23.1l2.8 2.8" />
        <Path d="M25.9 6.1l-2.8 2.8" />
        <Path d="M8.9 23.1l-2.8 2.8" />
      </G>
      {/* Face */}
      <SvgCircle cx="16" cy="16" r="10" fill="url(#faceFill)" fillOpacity={0.2} stroke="url(#faceFill)" strokeWidth={2} />
      {/* Eyes — happy crescents */}
      <Path d="M11 13.5c0-1.3 1-2 1.5-2s1.5.7 1.5 2" stroke={tint} strokeWidth={1.8} strokeLinecap="round" fill="none" />
      <Path d="M18 13.5c0-1.3 1-2 1.5-2s1.5.7 1.5 2" stroke={tint} strokeWidth={1.8} strokeLinecap="round" fill="none" />
      {/* Smile */}
      <Path d="M11 18.5c1.2 2.2 3.5 3 5 3s3.8-.8 5-3" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" />
      {/* Blush cheeks */}
      <Ellipse cx="9.5" cy="18" rx="2" ry="1.2" fill={tint} opacity={0.15} />
      <Ellipse cx="22.5" cy="18" rx="2" ry="1.2" fill={tint} opacity={0.15} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   7.  Ask Loop — Crystal orb with inner magic sparkles
   Style: Glass sphere with crescent highlight + floating stars
   ═══════════════════════════════════════════════════════════ */
export function SparkleIcon({ size = SZ, tint = '#3E6B8C' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <RadialGradient id="orb" cx="40%" cy="35%" r="55%">
          <Stop offset="0" stopColor={lift(tint, 0.6)} stopOpacity="0.35" />
          <Stop offset="0.6" stopColor={tint} stopOpacity="0.15" />
          <Stop offset="1" stopColor={tint} stopOpacity="0.05" />
        </RadialGradient>
        <SvgGrad id="orbStroke" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Glass sphere */}
      <SvgCircle cx="16" cy="14" r="11" fill="url(#orb)" stroke="url(#orbStroke)" strokeWidth={1.8} />
      {/* Crescent reflection */}
      <Path d="M10 8a8 8 0 0 1 5-2" stroke={T("#fff", 'border')} strokeWidth={1.8} strokeLinecap="round" opacity={0.4} />
      {/* Inner sparkles — 4-pointed stars */}
      <Path d="M14 12l.5 2 2 .5-2 .5-.5 2-.5-2-2-.5 2-.5z" fill={T("#fff", 'text')} opacity={0.7} />
      <Path d="M19 9l.4 1.5 1.5.4-1.5.4-.4 1.5-.4-1.5L17 10l1.5-.4z" fill={T("#fff", 'text')} opacity={0.45} />
      <Path d="M11 17l.3 1.2 1.2.3-1.2.3-.3 1.2-.3-1.2-1.2-.3 1.2-.3z" fill={T("#fff", 'text')} opacity={0.35} />
      {/* Pedestal */}
      <Path d="M11 27h10" stroke={tint} strokeWidth={2} strokeLinecap="round" opacity={0.4} />
      <Path d="M13.5 25h5l1 2h-7z" fill={tint} opacity={0.25} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   8.  Story — Storybook / open scroll with text lines
   Style: Unrolled parchment with faint text lines + ribbon
   ═══════════════════════════════════════════════════════════ */
export function BookIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="scrl" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Scroll body */}
      <Path
        d="M8 4c-2 0-3.5 1.5-3.5 3v18c0 1.5 1.5 3 3.5 3h16.5V7c0-1.5-1-3-3-3z"
        fill="url(#scrl)" fillOpacity={0.12}
        stroke="url(#scrl)" strokeWidth={1.8} strokeLinejoin="round"
      />
      {/* Top curl */}
      <Path d="M8 4c-2 0-3.5 1.5-3.5 3s1.5 3 3.5 3h16.5" stroke="url(#scrl)" strokeWidth={1.8} strokeLinecap="round" />
      {/* Text lines */}
      <G stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.35}>
        <Path d="M10 15h12" />
        <Path d="M10 19h9" />
        <Path d="M10 23h6" />
      </G>
      {/* Bookmark ribbon */}
      <Path d="M22 4v8l-1.5-1.5L19 12V4" fill={tint} fillOpacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   9.  Report — 3D bar chart with ascending columns
   Style: Three isometric-ish bars growing upward + sparkle
   ═══════════════════════════════════════════════════════════ */
export function ChartIcon({ size = SZ, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="bar1" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={tint} stopOpacity="0.5" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
        <SvgGrad id="bar2" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.2)} stopOpacity="0.6" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
        <SvgGrad id="bar3" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.45)} stopOpacity="0.7" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Baseline */}
      <Path d="M4 27h24" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.2} />
      {/* Bar 1 — short */}
      <Rect x="5" y="19" width="6" height="8" rx="2" fill="url(#bar1)" />
      {/* Bar 2 — medium */}
      <Rect x="13" y="13" width="6" height="14" rx="2" fill="url(#bar2)" />
      {/* Bar 3 — tall */}
      <Rect x="21" y="6" width="6" height="21" rx="2" fill="url(#bar3)" />
      {/* Sparkle at the top of tallest bar */}
      <Path d="M24 4l.4 1.5 1.5.4-1.5.4-.4 1.5-.4-1.5L22 5l1.5-.4z" fill={T("#fff", 'text')} opacity={0.7} />
      {/* Trend arrow */}
      <Path d="M8 17l8-6 5 3" stroke={T("#fff", 'border')} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" opacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════════════
   10. Challenges — Trophy with star medallion
   Style: Cup silhouette with handles + star center
   ═══════════════════════════════════════════════════════════ */
export function TargetIcon({ size = SZ, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="tfy" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.55)} />
          <Stop offset="0.5" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, -0.15)} />
        </SvgGrad>
      </Defs>
      {/* Cup body */}
      <Path
        d="M8 4h16v2c0 6-3 11-8 13-5-2-8-7-8-13z"
        fill="url(#tfy)" fillOpacity={0.3}
        stroke="url(#tfy)" strokeWidth={2} strokeLinejoin="round"
      />
      {/* Left handle */}
      <Path d="M8 7H6a3 3 0 0 0 0 6h2" stroke="url(#tfy)" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      {/* Right handle */}
      <Path d="M24 7h2a3 3 0 0 1 0 6h-2" stroke="url(#tfy)" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      {/* Stem + base */}
      <Path d="M16 19v4" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      <Path d="M11 27h10" stroke={tint} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M12 25h8" stroke={tint} strokeWidth={1.8} strokeLinecap="round" opacity={0.5} />
      {/* Star medal */}
      <Path
        d="M16 8l1.2 2.4 2.7.4-2 1.9.5 2.7L16 14l-2.4 1.4.5-2.7-2-1.9 2.7-.4z"
        fill={T("#fff", 'text')} opacity={0.55}
      />
      {/* Shine */}
      <Path d="M11 6c0-1 1-2 2-2" stroke={T("#fff", 'border')} strokeWidth={1.2} strokeLinecap="round" opacity={0.35} />
    </Svg>
  );
}

