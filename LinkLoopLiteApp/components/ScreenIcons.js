// Hand-crafted premium SVG icons for all app screens
// Each icon has a unique visual identity — NO shared "Wrap" component
import Svg, { Defs, Ellipse, G, Path, RadialGradient, Rect, Stop, Circle as SvgCircle, LinearGradient as SvgGrad } from 'react-native-svg';

import { T } from '../config/themeMap';
function lift(hex, amt = 0.4) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 0xff) + Math.round(255 * amt)));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + Math.round(255 * amt)));
  const b = Math.max(0, Math.min(255, (n & 0xff) + Math.round(255 * amt)));
  return `rgb(${r},${g},${b})`;
}

/* ═══════════════════════════════════════════════════
   ROBOT — AI brain with circuit traces
   Used: AskLoop header, Insights AI card
   ═══════════════════════════════════════════════════ */
export function RobotIcon({ size = 28, tint = '#3E6B8C' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="rob" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Antenna */}
      <Path d="M16 3v4" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      <SvgCircle cx="16" cy="2.5" r="2" fill="url(#rob)" />
      {/* Head */}
      <Rect x="6" y="7" width="20" height="16" rx="5" fill="url(#rob)" fillOpacity={0.2} stroke="url(#rob)" strokeWidth={2} />
      {/* Eyes — glowing dots */}
      <SvgCircle cx="12" cy="14" r="2.5" fill={tint} />
      <SvgCircle cx="12" cy="13.5" r="1" fill={T("#fff", 'text')} opacity={0.7} />
      <SvgCircle cx="20" cy="14" r="2.5" fill={tint} />
      <SvgCircle cx="20" cy="13.5" r="1" fill={T("#fff", 'text')} opacity={0.7} />
      {/* Mouth — LED strip */}
      <Rect x="12" y="19" width="8" height="1.5" rx="0.75" fill={tint} opacity={0.5} />
      {/* Circuit traces */}
      <Path d="M3 13h3" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.35} />
      <Path d="M26 13h3" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.35} />
      {/* Jaw */}
      <Path d="M10 27h12" stroke={tint} strokeWidth={2} strokeLinecap="round" opacity={0.3} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   LOCK — Padlock with keyhole
   Used: AskLoop locked state, Dexcom security
   ═══════════════════════════════════════════════════ */
export function LockIcon({ size = 48, tint = '#888' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="lck" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Shackle */}
      <Path d="M10 14V10a6 6 0 0 1 12 0v4" stroke="url(#lck)" strokeWidth={2.5} strokeLinecap="round" fill="none" />
      {/* Body */}
      <Rect x="7" y="14" width="18" height="14" rx="3" fill="url(#lck)" fillOpacity={0.25} stroke="url(#lck)" strokeWidth={2} />
      {/* Keyhole */}
      <SvgCircle cx="16" cy="20" r="2.5" fill={tint} />
      <Path d="M16 22v3" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      {/* Shine */}
      <Path d="M11 17c0-.5.5-1 1-1" stroke={T("#fff", 'border')} strokeWidth={1} strokeLinecap="round" opacity={0.3} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   LOOP INFINITY — Brand mark ∞
   Used: AskLoop welcome
   ═══════════════════════════════════════════════════ */
export function LoopIcon({ size = 48, tint = '#3E6B8C' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="lop" x1="0" y1="0.5" x2="1" y2="0.5">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="0.5" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, 0.5)} />
        </SvgGrad>
        <RadialGradient id="lopGlow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={tint} stopOpacity="0.2" />
          <Stop offset="1" stopColor={tint} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <SvgCircle cx="16" cy="16" r="15" fill="url(#lopGlow)" />
      <Path
        d="M16 12c-2.5-4-7-4-8.5-1.5S6 17 9.5 19s5 0 6.5-3c1.5 3 3 5 6.5 3s3-6 1.5-8.5S18.5 8 16 12z"
        stroke="url(#lop)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none"
      />
      {/* Center glow dot */}
      <SvgCircle cx="16" cy="16" r="2" fill={tint} opacity={0.5} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   BLOOD DROP — Dexcom / glucose source
   Used: DexcomConnect header, CGM source chip
   ═══════════════════════════════════════════════════ */
export function BloodDropIcon({ size = 28, tint = '#FF4D6A' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="bld" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="0.6" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, -0.2)} />
        </SvgGrad>
      </Defs>
      <Path
        d="M16 3C13 9 6 15 6 20a10 10 0 0 0 20 0C26 15 19 9 16 3z"
        fill="url(#bld)" fillOpacity={0.3}
        stroke="url(#bld)" strokeWidth={2} strokeLinejoin="round"
      />
      {/* Specular highlight */}
      <Ellipse cx="12.5" cy="18" rx="2.5" ry="4" fill={T("#fff", 'text')} opacity={0.2} transform="rotate(-15 12.5 18)" />
      <SvgCircle cx="11" cy="15" r="1.5" fill={T("#fff", 'text')} opacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   GLOBE — Nightscout / international
   Used: CGM Nightscout source, Dexcom region
   ═══════════════════════════════════════════════════ */
export function GlobeIcon({ size = 24, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="glb" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <SvgCircle cx="16" cy="16" r="12" stroke="url(#glb)" strokeWidth={2} fill="url(#glb)" fillOpacity={0.08} />
      <Ellipse cx="16" cy="16" rx="6" ry="12" stroke={tint} strokeWidth={1.5} fill="none" opacity={0.4} />
      <Path d="M4 16h24" stroke={tint} strokeWidth={1.5} opacity={0.3} />
      <Path d="M6 10h20" stroke={tint} strokeWidth={1} opacity={0.2} />
      <Path d="M6 22h20" stroke={tint} strokeWidth={1} opacity={0.2} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   PHONE — Manual entry / device
   Used: CGM manual device row
   ═══════════════════════════════════════════════════ */
export function PhoneIcon({ size = 24, tint = '#8E8E93' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="phn" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Rect x="8" y="2" width="16" height="28" rx="4" fill="url(#phn)" fillOpacity={0.12} stroke="url(#phn)" strokeWidth={2} />
      <Path d="M13 4h6" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.4} />
      <SvgCircle cx="16" cy="25" r="2" stroke={tint} strokeWidth={1.5} fill="none" opacity={0.4} />
      {/* Screen highlight */}
      <Rect x="10.5" y="8" width="11" height="13" rx="1" fill={tint} fillOpacity={0.06} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   BOLT — Sync / lightning action
   Used: CGM sync button, WatchSync live push
   ═══════════════════════════════════════════════════ */
export function BoltIcon({ size = 16, tint = '#FFD60A' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="blt" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M18 3L7 18h7l-2 11 11-15h-7z" fill="url(#blt)" />
      <Path d="M12 11l2-5" stroke={T("#fff", 'border')} strokeWidth={1.2} strokeLinecap="round" opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   SPARKLE STARS — AI / magic
   Used: Insights header, empty states
   ═══════════════════════════════════════════════════ */
export function SparkleStarsIcon({ size = 28, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="spk" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Large star */}
      <Path d="M14 2l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" fill="url(#spk)" />
      {/* Medium star */}
      <Path d="M24 14l1.2 4.2 4.2 1.2-4.2 1.2-1.2 4.2-1.2-4.2L18.6 19.4l4.2-1.2z" fill={tint} opacity={0.6} />
      {/* Small star */}
      <Path d="M8 22l.8 2.8 2.8.8-2.8.8-.8 2.8-.8-2.8L4.4 25.6l2.8-.8z" fill={tint} opacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   PARTY — Celebration / all clear
   Used: Alerts empty (all clear), challenge complete
   ═══════════════════════════════════════════════════ */
export function PartyIcon({ size = 50, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="pty" x1="0" y1="1" x2="0.6" y2="0">
          <Stop offset="0" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, 0.5)} />
        </SvgGrad>
      </Defs>
      {/* Popper cone */}
      <Path d="M4 28L14 10l4 4z" fill="url(#pty)" fillOpacity={0.3} stroke="url(#pty)" strokeWidth={1.5} strokeLinejoin="round" />
      {/* Confetti bursts */}
      <SvgCircle cx="18" cy="6" r="1.8" fill={T("#CC2222", 'text')} />
      <SvgCircle cx="24" cy="10" r="1.5" fill={T("#5EA8E8", 'text')} />
      <SvgCircle cx="22" cy="5" r="1.2" fill={T("#9AA3AD", 'text')} />
      <Rect x="25" y="7" width="3" height="1.5" rx="0.75" fill={T("#5EA8E8", 'text')} transform="rotate(30 26 8)" />
      <Rect x="15" y="3" width="2.5" height="1.2" rx="0.6" fill={T("#5EA8E8", 'text')} transform="rotate(-20 16 4)" />
      <Path d="M20 13l2-1" stroke={T("#CC2222", 'border')} strokeWidth={1.5} strokeLinecap="round" />
      <Path d="M26 14l1.5-.5" stroke={T("#5EA8E8", 'border')} strokeWidth={1.5} strokeLinecap="round" />
      {/* Streamers */}
      <Path d="M17 8c2-3 5-2 6 0" stroke={tint} strokeWidth={1.2} strokeLinecap="round" fill="none" opacity={0.5} />
      <Path d="M21 12c1-2 4-1.5 4.5 0" stroke={T("#CC2222", 'border')} strokeWidth={1} strokeLinecap="round" fill="none" opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   WARNING TRIANGLE — Stale data / error
   Used: Alerts empty (error), CGM stale
   ═══════════════════════════════════════════════════ */
export function WarningIcon({ size = 50, tint = '#FF9500' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="wrn" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M16 3L2 28h28z" fill="url(#wrn)" fillOpacity={0.15} stroke="url(#wrn)" strokeWidth={2} strokeLinejoin="round" />
      <Path d="M16 12v8" stroke={tint} strokeWidth={2.5} strokeLinecap="round" />
      <SvgCircle cx="16" cy="24" r="1.5" fill={tint} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   CLIPBOARD — Past / history
   Used: Alerts past tab, Challenges past section
   ═══════════════════════════════════════════════════ */
export function ClipboardIcon({ size = 16, tint = '#8E8E93' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="clp" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Clip */}
      <Rect x="11" y="2" width="10" height="5" rx="2" stroke="url(#clp)" strokeWidth={2} fill="url(#clp)" fillOpacity={0.1} />
      {/* Board */}
      <Rect x="5" y="5" width="22" height="24" rx="3" fill="url(#clp)" fillOpacity={0.1} stroke="url(#clp)" strokeWidth={2} />
      {/* Lines */}
      <G stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.4}>
        <Path d="M10 14h12" />
        <Path d="M10 19h8" />
        <Path d="M10 24h5" />
      </G>
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   FIRE — Active / streak
   Used: Challenges active section
   ═══════════════════════════════════════════════════ */
export function FireIcon({ size = 16, tint = '#CC2222' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="fir" x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={tint} />
          <Stop offset="0.5" stopColor={lift(tint, 0.3)} />
          <Stop offset="1" stopColor={lift(tint, 0.6)} />
        </SvgGrad>
      </Defs>
      <Path
        d="M16 2c0 4-6 8-6 14a8 8 0 0 0 4 7c-1-2 0-5 2-7 0 3 2 5 3 6a6 6 0 0 0 3-5c1 1.5 1 3 .5 4.5A8 8 0 0 0 26 16C26 8 16 2 16 2z"
        fill="url(#fir)" fillOpacity={0.35}
        stroke="url(#fir)" strokeWidth={1.8} strokeLinejoin="round"
      />
      {/* Inner flame */}
      <Path d="M14 22c0-2 2-4 2-6 1 2 2 3 2 6" stroke={lift(tint, 0.6)} strokeWidth={1.2} strokeLinecap="round" opacity={0.5} fill="none" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   GEAR — Settings / configuration
   Used: Alerts settings, WatchSync config
   ═══════════════════════════════════════════════════ */
export function GearIcon({ size = 16, tint = '#8E8E93' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ger" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path
        d="M13.7 3.2l-.7 2.5a9.3 9.3 0 0 0-3 1.7L7.6 6.5l-2.3 4 2.1 1.5a9.5 9.5 0 0 0 0 3.4L5.3 17l2.3 4 2.4-.9a9.3 9.3 0 0 0 3 1.7l.7 2.5h4.6l.7-2.5a9.3 9.3 0 0 0 3-1.7l2.4.9 2.3-4-2.1-1.5a9.5 9.5 0 0 0 0-3.4l2.1-1.5-2.3-4-2.4.9a9.3 9.3 0 0 0-3-1.7l-.7-2.5z"
        fill="url(#ger)" fillOpacity={0.15}
        stroke="url(#ger)" strokeWidth={1.8} strokeLinejoin="round"
      />
      <SvgCircle cx="16" cy="14.3" r="4" stroke="url(#ger)" strokeWidth={2} fill="none" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   SIGNAL — Broadcast / test alert
   Used: Alerts test button
   ═══════════════════════════════════════════════════ */
export function SignalIcon({ size = 16, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="sig" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Tower */}
      <Path d="M16 18v10" stroke="url(#sig)" strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M12 28h8" stroke="url(#sig)" strokeWidth={2} strokeLinecap="round" />
      {/* Waves */}
      <Path d="M10 14a8 8 0 0 1 12 0" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" />
      <Path d="M6 10a14 14 0 0 1 20 0" stroke={tint} strokeWidth={1.8} strokeLinecap="round" fill="none" opacity={0.5} />
      <Path d="M2 6a20 20 0 0 1 28 0" stroke={tint} strokeWidth={1.5} strokeLinecap="round" fill="none" opacity={0.25} />
      <SvgCircle cx="16" cy="18" r="2.5" fill="url(#sig)" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   ACTIVE DOT — Red pulsing dot
   Used: Alerts active tab
   ═══════════════════════════════════════════════════ */
export function ActiveDotIcon({ size = 14, tint = '#CC2222' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <SvgCircle cx="16" cy="16" r="10" fill={tint} fillOpacity={0.2} />
      <SvgCircle cx="16" cy="16" r="6" fill={tint} />
      <SvgCircle cx="14" cy="14" r="2" fill={T("#fff", 'text')} opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   TROPHY — Achievement / challenges
   Used: Challenges header, empty, Achievements
   ═══════════════════════════════════════════════════ */
export function TrophyIcon({ size = 28, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="trp" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.55)} />
          <Stop offset="0.5" stopColor={tint} />
          <Stop offset="1" stopColor={lift(tint, -0.15)} />
        </SvgGrad>
      </Defs>
      <Path d="M8 4h16v2c0 6-3 11-8 13-5-2-8-7-8-13z" fill="url(#trp)" fillOpacity={0.3} stroke="url(#trp)" strokeWidth={2} strokeLinejoin="round" />
      <Path d="M8 7H6a3 3 0 0 0 0 6h2" stroke="url(#trp)" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      <Path d="M24 7h2a3 3 0 0 1 0 6h-2" stroke="url(#trp)" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      <Path d="M16 19v4" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      <Path d="M11 27h10" stroke={tint} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M12 25h8" stroke={tint} strokeWidth={1.8} strokeLinecap="round" opacity={0.5} />
      <Path d="M16 8l1.2 2.4 2.7.4-2 1.9.5 2.7L16 14l-2.4 1.4.5-2.7-2-1.9 2.7-.4z" fill={T("#fff", 'text')} opacity={0.55} />
      <Path d="M11 6c0-1 1-2 2-2" stroke={T("#fff", 'border')} strokeWidth={1.2} strokeLinecap="round" opacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   OPEN BOOK — Story / glucose story
   Used: GlucoseStory header & empty
   ═══════════════════════════════════════════════════ */
export function OpenBookIcon({ size = 28, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="obk" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M8 4c-2 0-3.5 1.5-3.5 3v18c0 1.5 1.5 3 3.5 3h16.5V7c0-1.5-1-3-3-3z" fill="url(#obk)" fillOpacity={0.12} stroke="url(#obk)" strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M8 4c-2 0-3.5 1.5-3.5 3s1.5 3 3.5 3h16.5" stroke="url(#obk)" strokeWidth={1.8} strokeLinecap="round" />
      <G stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.35}>
        <Path d="M10 15h12" />
        <Path d="M10 19h9" />
        <Path d="M10 23h6" />
      </G>
      <Path d="M22 4v8l-1.5-1.5L19 12V4" fill={tint} fillOpacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   BAR CHART — Weekly report
   Used: WeeklyReport header & empty
   ═══════════════════════════════════════════════════ */
export function BarChartIcon({ size = 28, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="bc1" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={tint} stopOpacity="0.5" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
        <SvgGrad id="bc2" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.2)} stopOpacity="0.6" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
        <SvgGrad id="bc3" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.45)} stopOpacity="0.7" />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M4 27h24" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.2} />
      <Rect x="5" y="19" width="6" height="8" rx="2" fill="url(#bc1)" />
      <Rect x="13" y="13" width="6" height="14" rx="2" fill="url(#bc2)" />
      <Rect x="21" y="6" width="6" height="21" rx="2" fill="url(#bc3)" />
      <Path d="M24 4l.4 1.5 1.5.4-1.5.4-.4 1.5-.4-1.5L22 5l1.5-.4z" fill={T("#fff", 'text')} opacity={0.7} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   HEART SHIELD — Care circle hero
   Used: CareCircle hero (warrior view)
   ═══════════════════════════════════════════════════ */
export function HeartShieldIcon({ size = 36, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="hrt" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Shield */}
      <Path d="M16 2L4 7v9c0 7 5.3 13 12 15 6.7-2 12-8 12-15V7z" fill="url(#hrt)" fillOpacity={0.12} stroke="url(#hrt)" strokeWidth={2} strokeLinejoin="round" />
      {/* Heart inside */}
      <Path
        d="M16 24l-5.5-5.5A3.5 3.5 0 0 1 16 14a3.5 3.5 0 0 1 5.5 4.5z"
        fill={tint} fillOpacity={0.6}
      />
      <SvgCircle cx="12.5" cy="12" r="1" fill={T("#fff", 'text')} opacity={0.3} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   HEART BLUE — Care circle hero (member view)
   Used: CareCircle hero (member view)
   ═══════════════════════════════════════════════════ */
export function HeartBlueIcon({ size = 36, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="hbl" x1="0" y1="0" x2="0.5" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path
        d="M16 28S4 20 4 12a6.5 6.5 0 0 1 12-3.5A6.5 6.5 0 0 1 28 12C28 20 16 28 16 28z"
        fill="url(#hbl)" fillOpacity={0.25}
        stroke="url(#hbl)" strokeWidth={2} strokeLinejoin="round"
      />
      <SvgCircle cx="11" cy="12" r="1.5" fill={T("#fff", 'text')} opacity={0.35} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   LINK CHAIN — Join / connect
   Used: CareCircle join section
   ═══════════════════════════════════════════════════ */
export function LinkChainIcon({ size = 36, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="lnk" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M13 19l6-6" stroke="url(#lnk)" strokeWidth={2} strokeLinecap="round" />
      <Path d="M9 15l-2 2a5 5 0 0 0 7 7l2-2" stroke="url(#lnk)" strokeWidth={2.5} strokeLinecap="round" fill="none" />
      <Path d="M23 17l2-2a5 5 0 0 0-7-7l-2 2" stroke="url(#lnk)" strokeWidth={2.5} strokeLinecap="round" fill="none" />
      {/* Sparkle at junction */}
      <SvgCircle cx="16" cy="16" r="1.5" fill={T("#fff", 'text')} opacity={0.5} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   KEY — Invite code / access
   Used: CareCircle invite code button
   ═══════════════════════════════════════════════════ */
export function KeyIcon({ size = 16, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ky" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.5)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <SvgCircle cx="21" cy="11" r="7" fill="url(#ky)" fillOpacity={0.15} stroke="url(#ky)" strokeWidth={2} />
      <SvgCircle cx="21" cy="11" r="3" stroke="url(#ky)" strokeWidth={1.5} fill="none" />
      <Path d="M14 18L4 28" stroke="url(#ky)" strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M4 28l4-1 1-4" stroke="url(#ky)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M8 22l3 1" stroke="url(#ky)" strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   TRASH — Clear / delete
   Used: AskLoop clear button
   ═══════════════════════════════════════════════════ */
export function TrashIcon({ size = 18, tint = '#CC2222' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="trs" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.3)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <Path d="M5 8h22" stroke="url(#trs)" strokeWidth={2} strokeLinecap="round" />
      <Path d="M12 4h8" stroke="url(#trs)" strokeWidth={2} strokeLinecap="round" />
      <Path d="M8 8l1.5 19a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2L24 8" fill="url(#trs)" fillOpacity={0.1} stroke="url(#trs)" strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M13 14v8" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.4} />
      <Path d="M19 14v8" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   WATCH — Apple Watch features
   Used: WatchSync complication feature
   ═══════════════════════════════════════════════════ */
export function WatchIcon({ size = 18, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="wch" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Band top */}
      <Path d="M11 2h10v6H11z" fill={tint} fillOpacity={0.15} stroke="url(#wch)" strokeWidth={1.5} />
      {/* Face */}
      <Rect x="8" y="8" width="16" height="16" rx="4" fill="url(#wch)" fillOpacity={0.15} stroke="url(#wch)" strokeWidth={2} />
      {/* Band bottom */}
      <Path d="M11 24h10v6H11z" fill={tint} fillOpacity={0.15} stroke="url(#wch)" strokeWidth={1.5} />
      {/* Watch face content — mini pulse */}
      <Path d="M12 16h2l1.5-3 3 6 1.5-3H22" stroke={tint} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   CHART LINE — Trend graph
   Used: WatchSync trend feature
   ═══════════════════════════════════════════════════ */
export function ChartLineIcon({ size = 18, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="chl" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Grid lines */}
      <G stroke={tint} strokeWidth={0.8} opacity={0.15}>
        <Path d="M4 8h24" />
        <Path d="M4 16h24" />
        <Path d="M4 24h24" />
      </G>
      {/* Line */}
      <Path d="M4 20l5-4 4 3 5-8 4 2 6-5" stroke="url(#chl)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {/* Data points */}
      <SvgCircle cx="9" cy="16" r="2" fill={tint} />
      <SvgCircle cx="18" cy="11" r="2" fill={tint} />
      <SvgCircle cx="28" cy="8" r="2" fill={tint} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   BELL SMALL — Haptic alerts
   Used: WatchSync haptic alerts feature
   ═══════════════════════════════════════════════════ */
export function BellSmallIcon({ size = 18, tint = '#CC2222' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Path d="M10 12a6 6 0 0 1 12 0c0 5.5 2.5 7.5 3 8H7c.5-.5 3-2.5 3-8z" fill={tint} fillOpacity={0.25} stroke={tint} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M13.5 26a2.8 2.8 0 0 0 5 0" stroke={tint} strokeWidth={2} strokeLinecap="round" />
      {/* Vibration waves */}
      <Path d="M5 10a3 3 0 0 1 1.5-2" stroke={tint} strokeWidth={1.3} strokeLinecap="round" opacity={0.3} />
      <Path d="M27 10a3 3 0 0 0-1.5-2" stroke={tint} strokeWidth={1.3} strokeLinecap="round" opacity={0.3} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   NOTEPAD — Mood journal
   Used: MoodScreen notes
   ═══════════════════════════════════════════════════ */
export function NotepadIcon({ size = 16, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ntd" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Page */}
      <Path d="M6 4h14l6 6v18a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="url(#ntd)" fillOpacity={0.12} stroke="url(#ntd)" strokeWidth={1.8} strokeLinejoin="round" />
      {/* Fold */}
      <Path d="M20 4v6h6" stroke="url(#ntd)" strokeWidth={1.5} fill={tint} fillOpacity={0.1} />
      {/* Lines */}
      <G stroke={tint} strokeWidth={1.3} strokeLinecap="round" opacity={0.35}>
        <Path d="M10 16h12" />
        <Path d="M10 20h8" />
        <Path d="M10 24h5" />
      </G>
      {/* Pencil */}
      <Path d="M21 19l3.5-3.5a1 1 0 0 1 1.4 0l1.1 1.1a1 1 0 0 1 0 1.4L23.5 21.5z" fill={tint} opacity={0.4} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   REFRESH — Circular arrows
   Used: Insights refresh
   ═══════════════════════════════════════════════════ */
export function RefreshIcon({ size = 14, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Path d="M26 16A10 10 0 0 1 8.4 22.5" stroke={tint} strokeWidth={2.5} strokeLinecap="round" fill="none" />
      <Path d="M6 16A10 10 0 0 1 23.6 9.5" stroke={tint} strokeWidth={2.5} strokeLinecap="round" fill="none" />
      <Path d="M23.6 4v5.5H29" stroke={tint} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M8.4 28v-5.5H3" stroke={tint} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   SHARE — Export / share
   Used: WeeklyReport share button
   ═══════════════════════════════════════════════════ */
export function ShareIcon({ size = 16, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Path d="M16 20V4" stroke={tint} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M10 10l6-6 6 6" stroke={tint} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M6 20v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   PEOPLE GROUP — Empty circle placeholder
   Used: CareCircle empty state
   ═══════════════════════════════════════════════════ */
export function PeopleGroupIcon({ size = 36, tint = '#9AA3AD' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ppg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.45)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      <SvgCircle cx="16" cy="8" r="4" fill="url(#ppg)" />
      <Path d="M9 26v-1.5c0-3 2.5-5.5 7-5.5s7 2.5 7 5.5V26" fill="url(#ppg)" fillOpacity={0.25} stroke="url(#ppg)" strokeWidth={2} strokeLinecap="round" />
      <SvgCircle cx="24" cy="10" r="3" fill={tint} opacity={0.3} />
      <Path d="M22 26v-1c0-2.5 1-4 3-4.5" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.25} />
      <SvgCircle cx="8" cy="10" r="3" fill={tint} opacity={0.3} />
      <Path d="M10 26v-1c0-2.5-1-4-3-4.5" stroke={tint} strokeWidth={1.5} strokeLinecap="round" opacity={0.25} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   EMPTY CHART — No data placeholder
   Used: CGM empty chart
   ═══════════════════════════════════════════════════ */
export function EmptyChartIcon({ size = 36, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="ech" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.4)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
      </Defs>
      {/* Axes */}
      <Path d="M4 4v22h24" stroke="url(#ech)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {/* Dashed placeholder line */}
      <Path d="M8 18l4-2 4 3 4-6 4 2" stroke={tint} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3 3" opacity={0.3} />
      {/* Question mark */}
      <Path d="M17 10a3 3 0 1 0-1 5.8" stroke={tint} strokeWidth={2} strokeLinecap="round" fill="none" opacity={0.5} />
      <SvgCircle cx="16" cy="19" r="1" fill={tint} opacity={0.5} />
    </Svg>
  );
}

/* ═══════════════════════════════════════════════════
   STAR GRADE — Weekly report grade
   Used: WeeklyReport grade display
   ═══════════════════════════════════════════════════ */
export function StarGradeIcon({ size = 60, tint = '#5EA8E8' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <SvgGrad id="stg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lift(tint, 0.55)} />
          <Stop offset="1" stopColor={tint} />
        </SvgGrad>
        <RadialGradient id="stgGlow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={tint} stopOpacity="0.3" />
          <Stop offset="1" stopColor={tint} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <SvgCircle cx="16" cy="16" r="15" fill="url(#stgGlow)" />
      <Path
        d="M16 3l3.5 7 7.7 1.1-5.6 5.4 1.3 7.7L16 20.5l-6.9 3.7 1.3-7.7L4.8 11.1 12.5 10z"
        fill="url(#stg)" fillOpacity={0.3} stroke="url(#stg)" strokeWidth={1.5} strokeLinejoin="round"
      />
      <Path d="M13 10l1.5-3" stroke={T("#fff", 'border')} strokeWidth={1} strokeLinecap="round" opacity={0.4} />
    </Svg>
  );
}
