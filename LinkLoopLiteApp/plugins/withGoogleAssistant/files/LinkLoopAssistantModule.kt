package com.vibecmd.linkloop

import android.content.Context
import android.content.SharedPreferences
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import org.json.JSONArray

/**
 * LinkLoopAssistant — Android counterpart of the iOS LinkLoopWidgetBridge.
 *
 * Stores the latest glucose snapshot in SharedPreferences("linkloop_shared")
 * so launcher shortcuts / Google Assistant integrations can read it, and
 * relays voice-logged readings back to JS.
 *
 * JS contract (services/widgetBridge.js):
 *   pushGlucose(value, trend, timestamp, avg, source, viewingName) -> Promise
 *   getPendingVoiceReadings() -> Promise<[{ value, timestamp, source }]>
 */
class LinkLoopAssistantModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "LinkLoopAssistant"

    private val prefs: SharedPreferences
        get() = reactApplicationContext.getSharedPreferences("linkloop_shared", Context.MODE_PRIVATE)

    @ReactMethod
    fun pushGlucose(
        value: Double,
        trend: String,
        timestamp: Double,
        avg: Double,
        source: String,
        viewingName: String,
        promise: Promise
    ) {
        try {
            prefs.edit()
                .putInt("glucose_value", value.toInt())
                .putString("glucose_trend", trend)
                .putLong("glucose_timestamp", timestamp.toLong())
                .putInt("glucose_avg", avg.toInt())
                .putString("glucose_source", source)
                .putString("glucose_viewing_name", viewingName)
                .putLong("glucose_updated_at", System.currentTimeMillis() / 1000)
                .apply()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("PUSH_GLUCOSE_ERROR", e.message, e)
        }
    }

    /**
     * Returns readings logged via Google Assistant / voice while the app was
     * closed, then clears the queue. Stored as a JSON array under
     * "pending_voice_readings": [{ "value": 120, "timestamp": 1712345678, "source": "Google Assistant" }]
     */
    @ReactMethod
    fun getPendingVoiceReadings(promise: Promise) {
        try {
            val raw = prefs.getString("pending_voice_readings", "[]") ?: "[]"
            val jsonArray = JSONArray(raw)
            val result: WritableArray = Arguments.createArray()
            for (i in 0 until jsonArray.length()) {
                val item = jsonArray.getJSONObject(i)
                val map = Arguments.createMap()
                map.putDouble("value", item.optDouble("value", 0.0))
                map.putDouble("timestamp", item.optDouble("timestamp", 0.0))
                map.putString("source", item.optString("source", "Google Assistant"))
                result.pushMap(map)
            }
            prefs.edit().putString("pending_voice_readings", "[]").apply()
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("VOICE_READINGS_ERROR", e.message, e)
        }
    }
}
