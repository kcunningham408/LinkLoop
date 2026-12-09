/**
 * WidgetKit / Google Assistant Bridge — writes glucose data to shared storage
 * so iOS widgets / Lock Screen and Android Assistant / shortcuts can access it.
 *
 * iOS:  UserDefaults(suiteName: "group.com.vibecmd.linkloop.shared")
 * Android: SharedPreferences("linkloop_shared") via LinkLoopAssistantModule
 *
 * On iOS this uses the LinkLoopWidgetBridge NativeModule.
 * On Android this uses the LinkLoopAssistant NativeModule.
 */
import { NativeModules, Platform } from 'react-native';
import { getCachedUser } from './api';
import { buildPumpWidgetPayload } from './pump/pumpWidgetPayload';

/**
 * Write latest glucose data to the widget shared container and trigger
 * a timeline reload so the widget updates immediately.
 *
 * @param {Object} data
 * @param {number}   data.value      - glucose mg/dL (e.g. 120)
 * @param {string}   data.trend      - trend string: rising_fast|rising|stable|falling|falling_fast
 * @param {number}   data.timestamp  - epoch seconds (Date.now() / 1000)
 * @param {number}   data.avg        - 24h average glucose, mg/dL
 * @param {string}   data.source     - data source label (e.g. "Dexcom G7")
 * @param {number}   [data.lowThreshold]  - user's low threshold mg/dL (B7c)
 * @param {number}   [data.highThreshold] - user's high threshold mg/dL (B7c)
 *        When omitted, thresholds are read from the cached user profile so
 *        the iPhone widgets render the user's configured range instead of
 *        hardcoded 70/180 (the watch complication already does this via
 *        the watch App Group).
 */
export async function pushToWidget(data) {
  if (!Number.isFinite(data?.timestamp) || data.timestamp <= 0) {
    console.warn('[WidgetBridge] Skipped glucose with invalid reading timestamp');
    return;
  }
  try {
    if (Platform.OS === 'android') {
      // Android: store in SharedPreferences via LinkLoopAssistant native module
      const Assistant = NativeModules.LinkLoopAssistant;
      if (Assistant?.pushGlucose) {
        await Assistant.pushGlucose(
          data.value || 0,
          data.trend || 'stable',
          data.timestamp || 0,
          data.avg || 0,
          data.source || '',
          data.viewingName || ''
        );
      }
      return;
    }

    // iOS: store in App Group UserDefaults via WidgetBridge native module
    const WidgetBridge = NativeModules.LinkLoopWidgetBridge;
    if (WidgetBridge?.pushGlucose) {
      // B7c: also write the user's configured thresholds to the shared
      // App Group (keys widget_low / widget_high) so the iPhone widgets
      // use them the way the watch complication uses its own App Group.
      let lowThreshold = data.lowThreshold;
      let highThreshold = data.highThreshold;
      if (lowThreshold == null || highThreshold == null) {
        try {
          const cached = await getCachedUser();
          lowThreshold = lowThreshold ?? cached?.settings?.lowThreshold ?? 70;
          highThreshold = highThreshold ?? cached?.settings?.highThreshold ?? 180;
        } catch (e) {
          lowThreshold = lowThreshold ?? 70;
          highThreshold = highThreshold ?? 180;
        }
      }
      await WidgetBridge.pushGlucose(
        data.value || 0,
        data.trend || 'stable',
        data.timestamp || 0,
        data.avg || 0,
        data.source || '',
        data.viewingName || '',
        lowThreshold,
        highThreshold
      );

      // Own-data pushes also go straight to the Watch (the member case,
      // viewingName set, is served by the watch's own fetch) so the
      // complication updates when the phone does instead of waiting for
      // the next 5-minute timer or background wake. A separate method
      // (not an extra pushGlucose argument) keeps JS delivered over the
      // air compatible with older native builds.
      if (!data.viewingName && data.value && WidgetBridge.pushGlucoseToWatch) {
        WidgetBridge.pushGlucoseToWatch(data.value, data.trend || 'stable', data.timestamp || 0).catch(() => {});
      }
    }

    // Trigger WidgetKit reload
    if (WidgetBridge?.reloadTimelines) {
      WidgetBridge.reloadTimelines();
    }
  } catch (err) {
    // Silent fail — widget data is non-critical
    console.log('[WidgetBridge] push error:', err.message);
  }
}

/**
 * Send the latest Tandem pump summary to the Apple Watch (app + complications).
 * iOS only; a no-op elsewhere. Pump data is non-critical, so failures are
 * silent. Pass a pumpService snapshot (source 'tandem'); anything else,
 * including demo data, is ignored.
 */
export async function pushPumpToWidget(snapshot) {
  try {
    if (Platform.OS !== 'ios') return;
    const payload = buildPumpWidgetPayload(snapshot);
    if (!payload) return;
    const WidgetBridge = NativeModules.LinkLoopWidgetBridge;
    if (WidgetBridge?.pushPump) {
      await WidgetBridge.pushPump(JSON.stringify(payload));
    }
  } catch (err) {
    console.log('[WidgetBridge] pump push error:', err.message);
  }
}

/**
 * Recent readings and the pump summary for the Home Screen widgets (iOS).
 * readings: [{t: epoch seconds, v: mg/dL}] covering the last ~3 hours;
 * pump: a pumpService snapshot (Tandem only) or null. Anything the feed
 * did not provide is simply absent; widgets never fill gaps.
 */
export async function pushWidgetDetail({ readings, pump }) {
  try {
    if (Platform.OS !== 'ios') return;
    const WidgetBridge = NativeModules.LinkLoopWidgetBridge;
    if (!WidgetBridge?.pushDetail) return;
    const payload = buildPumpWidgetPayload(pump);
    await WidgetBridge.pushDetail(JSON.stringify(readings || []), payload ? JSON.stringify(payload) : '');
    WidgetBridge.reloadTimelines?.();
  } catch (err) {
    console.log('[WidgetBridge] detail push error:', err.message);
  }
}

/** Remove pump data from the Apple Watch (pump disconnected). iOS only. */
export async function clearPumpOnWatch() {
  try {
    if (Platform.OS !== 'ios') return;
    await NativeModules.LinkLoopWidgetBridge?.clearPump?.();
  } catch (err) {
    console.log('[WidgetBridge] clear pump error:', err.message);
  }
}

/**
 * Fetch and clear any glucose readings logged via Siri (iOS) or Google Assistant (Android).
 * Returns an array of { value, timestamp, source } objects.
 */
export async function getPendingSiriReadings() {
  try {
    if (Platform.OS === 'android') {
      const Assistant = NativeModules.LinkLoopAssistant;
      if (Assistant?.getPendingVoiceReadings) {
        return await Assistant.getPendingVoiceReadings();
      }
      return [];
    }

    // iOS path
    const WidgetBridge = NativeModules.LinkLoopWidgetBridge;
    if (WidgetBridge?.getPendingSiriReadings) {
      return await WidgetBridge.getPendingSiriReadings();
    }
  } catch (err) {
    console.log('[WidgetBridge] getSiriReadings error:', err.message);
  }
  return [];
}

export default { pushToWidget, pushWidgetDetail, pushPumpToWidget, clearPumpOnWatch, getPendingSiriReadings };
