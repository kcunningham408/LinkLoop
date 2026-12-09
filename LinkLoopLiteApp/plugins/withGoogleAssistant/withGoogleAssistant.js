/**
 * Expo Config Plugin: withGoogleAssistant
 *
 * Wires up Google Assistant App Actions for LinkLoop on Android:
 * 1. Adds deep-link intent filter (linkloop://) to MainActivity
 * 2. Adds <meta-data> for shortcuts.xml and actions.xml
 * 3. Registers LinkLoopAssistantPackage in MainApplication
 *
 * The actual XML resources (shortcuts.xml + strings) and Kotlin files
 * (LinkLoopAssistantModule, LinkLoopAssistantPackage) live in this plugin's
 * files/ directory and are COPIED into the android/ tree on every prebuild —
 * `expo prebuild --clean` regenerates them (previously they only existed in
 * the generated android/ tree and a clean prebuild broke the build with
 * "resource xml/shortcuts not found").
 */
const { withAndroidManifest, withMainApplication, withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

function withGoogleAssistant(config) {
  // ── 1. Patch AndroidManifest.xml ─────────────────────────────────────
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    const app = manifest.manifest.application?.[0];
    if (!app) return cfg;

    const mainActivity = app.activity?.find(
      (a) => a.$?.['android:name'] === '.MainActivity'
    );

    if (mainActivity) {
      // Add deep-link intent filter if not already present
      const intentFilters = mainActivity['intent-filter'] || [];
      const hasDeepLink = intentFilters.some((f) =>
        f.data?.some((d) => d.$?.['android:scheme'] === 'linkloop')
      );
      if (!hasDeepLink) {
        intentFilters.push({
          $: { 'android:autoVerify': 'true' },
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
            { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
          ],
          data: [{ $: { 'android:scheme': 'linkloop' } }],
        });
        mainActivity['intent-filter'] = intentFilters;
      }

      // Add shortcuts meta-data if not already present
      const metaData = mainActivity['meta-data'] || [];
      const hasShortcuts = metaData.some(
        (m) => m.$?.['android:name'] === 'android.app.shortcuts'
      );
      if (!hasShortcuts) {
        metaData.push({
          $: {
            'android:name': 'android.app.shortcuts',
            'android:resource': '@xml/shortcuts',
          },
        });
        mainActivity['meta-data'] = metaData;
      }
    }

    // NOTE: actions.xml removed — the format is deprecated by Google and was
    // causing repeated Play Store upload rejections. Launcher shortcuts still
    // work via shortcuts.xml. If voice-invoked App Actions are needed later,
    // migrate to <capability> elements inside shortcuts.xml.

    return cfg;
  });

  // ── 2. Patch MainApplication to register the native package ──────────
  config = withMainApplication(config, (cfg) => {
    const contents = cfg.modResults.contents;

    // Add the package import + registration if not already present
    const packageLine = 'add(LinkLoopAssistantPackage())';
    if (!contents.includes(packageLine)) {
      // Insert after the comment about manually adding packages
      cfg.modResults.contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n              add(LinkLoopAssistantPackage())'
      );
    }

    return cfg;
  });

  // ── 3. Copy native source files into the android/ tree ────────────────
  config = withDangerousMod(config, [
    'android',
    (cfg) => {
      const filesDir = path.join(__dirname, 'files');
      const androidMain = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main');
      const pkgDir = path.join(androidMain, 'java', 'com', 'vibecmd', 'linkloop');
      const xmlDir = path.join(androidMain, 'res', 'xml');
      const valuesDir = path.join(androidMain, 'res', 'values');

      fs.mkdirSync(pkgDir, { recursive: true });
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.mkdirSync(valuesDir, { recursive: true });

      fs.copyFileSync(path.join(filesDir, 'LinkLoopAssistantModule.kt'), path.join(pkgDir, 'LinkLoopAssistantModule.kt'));
      fs.copyFileSync(path.join(filesDir, 'LinkLoopAssistantPackage.kt'), path.join(pkgDir, 'LinkLoopAssistantPackage.kt'));
      fs.copyFileSync(path.join(filesDir, 'shortcuts.xml'), path.join(xmlDir, 'shortcuts.xml'));
      fs.copyFileSync(path.join(filesDir, 'shortcuts_strings.xml'), path.join(valuesDir, 'shortcuts_strings.xml'));

      return cfg;
    },
  ]);

  return config;
}

module.exports = withGoogleAssistant;
