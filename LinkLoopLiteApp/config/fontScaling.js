/**
 * Caps system font scaling app-wide.
 *
 * Text and inputs still grow with the user's Dynamic Type setting, but only
 * up to MAX_SCALE. Beyond that the dense cards (glucose hero, pump tiles, tab
 * bar) overflow and clip. Individual elements can opt out or tighten the cap
 * with their own `maxFontSizeMultiplier`; a prop passed on the element always
 * wins over this default.
 *
 * React 19 ignores `defaultProps` on function components, so this wraps the
 * components instead. Import it before any screen (first import in App.js).
 */
import React from 'react';
import * as RN from 'react-native';

const MAX_SCALE = 1.25;

function capped(Component, name) {
  const Wrapped = React.forwardRef((props, ref) => (
    <Component ref={ref} maxFontSizeMultiplier={MAX_SCALE} {...props} />
  ));
  Wrapped.displayName = name;
  return Wrapped;
}

const RNModule = require('react-native');
const originals = { Text: RN.Text, TextInput: RN.TextInput };

for (const key of Object.keys(originals)) {
  try {
    const Wrapped = capped(originals[key], key);
    Object.defineProperty(RNModule, key, { get: () => Wrapped, configurable: true });
  } catch (e) {
    // If the runtime freezes the module, fall back to uncapped text.
  }
}
