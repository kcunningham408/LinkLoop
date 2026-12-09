/**
 * Live Activity Bridge — start/update/stop Dynamic Island + Lock Screen
 * Live Activities for real-time glucose monitoring.
 *
 * Requires iOS 16.1+. No-op on Android / older iOS.
 */
import { NativeModules, Platform } from 'react-native';

const bridge = () => NativeModules.LinkLoopWidgetBridge;

/**
 * Start a Live Activity showing glucose on the Dynamic Island + Lock Screen.
 * Returns the activityId string (needed for updates).
 */
export async function startLiveActivity({ warriorName, glucose, trend, avg }) {
  if (Platform.OS !== 'ios') return null;
  try {
    const b = bridge();
    if (!b?.startLiveActivity) return null;
    return await b.startLiveActivity(
      warriorName || 'Warrior',
      glucose || 0,
      trend || 'stable',
      avg || 0
    );
  } catch (err) {
    console.log('[LiveActivity] start error:', err.message);
    return null;
  }
}

/**
 * Update a running Live Activity with new glucose data.
 */
export async function updateLiveActivity({ activityId, glucose, trend, avg }) {
  if (Platform.OS !== 'ios') return;
  try {
    const b = bridge();
    if (!b?.updateLiveActivity) return;
    await b.updateLiveActivity(
      activityId || '',
      glucose || 0,
      trend || 'stable',
      avg || 0
    );
  } catch (err) {
    console.log('[LiveActivity] update error:', err.message);
  }
}

/**
 * End all running Live Activities.
 */
export async function endLiveActivity() {
  if (Platform.OS !== 'ios') return;
  try {
    const b = bridge();
    if (!b?.endLiveActivity) return;
    await b.endLiveActivity();
  } catch (err) {
    console.log('[LiveActivity] end error:', err.message);
  }
}

export default { startLiveActivity, updateLiveActivity, endLiveActivity };
