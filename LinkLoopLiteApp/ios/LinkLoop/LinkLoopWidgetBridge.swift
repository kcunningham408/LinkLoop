import Foundation
import WidgetKit
import ActivityKit
import WatchConnectivity

// Duplicate ActivityAttributes definition here (main app can't import widget extension module)
@available(iOS 16.1, *)
struct GlucoseActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var glucose: Int
        var trend: String
        var timestamp: Date
        var avg: Int
    }
    var warriorName: String
}

@objc(LinkLoopWidgetBridge)
class LinkLoopWidgetBridge: NSObject {

  private let appGroup = "group.com.vibecmd.linkloop.shared"

  /// One-tap companion pairing. The iPhone is already authenticated and the
  /// installed watch app belongs to this paired device, so no code needs to be
  /// typed. The legacy server code remains available as a recovery fallback.
  @objc
  func connectPairedWatch(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard WCSession.isSupported() else {
      reject("WATCH_UNSUPPORTED", "Apple Watch pairing is not supported on this device.", nil)
      return
    }
    let session = WCSession.default
    guard session.isPaired else {
      reject("WATCH_NOT_PAIRED", "Pair an Apple Watch in the Watch app first.", nil)
      return
    }
    guard session.isWatchAppInstalled else {
      reject("WATCH_APP_MISSING", "Install LinkLoop on your Apple Watch first.", nil)
      return
    }

    WatchSessionManager.shared.activate()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
      WatchSessionManager.shared.pushContextToWatch()
      WatchSessionManager.shared.pushGlucoseToWatch()
      resolve([
        "paired": true,
        "reachable": WCSession.default.isReachable,
        "message": "Approved — LinkLoop is syncing to your Watch."
      ])
    }
  }

  @objc
  func pushGlucose(
    _ value: NSNumber,
    trend: NSString,
    timestamp: NSNumber,
    avg: NSNumber,
    source: NSString,
    viewingName: NSString,
    lowThreshold: NSNumber,
    highThreshold: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let defaults = UserDefaults(suiteName: appGroup) else {
      reject("ERR", "Cannot open App Group", nil)
      return
    }

    defaults.set(value.intValue, forKey: "latestGlucose")
    defaults.set(String(trend), forKey: "latestTrend")
    defaults.set(timestamp.doubleValue, forKey: "latestTimestamp")
    defaults.set(avg.intValue, forKey: "currentAvg")
    defaults.set(String(source), forKey: "glucoseSource")
    defaults.set(String(viewingName), forKey: "viewingName")
    // B7c: user's configured thresholds for the iPhone widgets, mirroring
    // how the watch complication reads complication_low/high from its
    // own App Group.
    defaults.set(lowThreshold.intValue, forKey: "widget_low")
    defaults.set(highThreshold.intValue, forKey: "widget_high")
    defaults.synchronize()

    resolve(true)
  }

  /// Hand a reading the app already holds straight to the paired Watch.
  @objc
  func pushGlucoseToWatch(
    _ value: NSNumber,
    trend: NSString,
    timestamp: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    WatchSessionManager.shared.deliverGlucoseToWatch(
      value: value.intValue,
      trend: String(trend),
      epochSeconds: timestamp.doubleValue
    )
    resolve(true)
  }

  /// Tandem pump summary (JSON from pumpWidgetPayload.js) for the Watch app
  /// and its complications. Display values only.
  @objc
  func pushPump(
    _ payload: NSString,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let data = String(payload).data(using: .utf8),
          let pump = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      reject("ERR_PUMP_PAYLOAD", "Pump payload is not valid JSON", nil)
      return
    }
    WatchSessionManager.shared.deliverPumpToWatch(pump)
    resolve(true)
  }

  /// Pump disconnected: remove pump data from the Watch.
  @objc
  func clearPump(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    WatchSessionManager.shared.clearPumpOnWatch()
    resolve(true)
  }

  /// Account signed out: remove the token and all data from the Watch.
  @objc
  func clearWatch(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    WatchSessionManager.shared.clearWatch()
    resolve(true)
  }

  /// Recent readings (JSON array of {t, v}) and the Tandem pump summary (JSON
  /// object, display values only; empty string clears it) for the Home Screen
  /// widgets. Written to the shared App Group; the widgets render only what
  /// is here and never invent a value.
  @objc
  func pushDetail(
    _ readings: NSString,
    pump: NSString,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let defaults = UserDefaults(suiteName: appGroup) else {
      reject("ERR", "Cannot open App Group", nil)
      return
    }
    defaults.set(String(readings), forKey: "widget_recent")
    if String(pump).isEmpty {
      defaults.removeObject(forKey: "widget_pump")
    } else {
      defaults.set(String(pump), forKey: "widget_pump")
    }
    defaults.synchronize()
    resolve(true)
  }

  @objc
  func reloadTimelines(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 14.0, *) {
      WidgetCenter.shared.reloadAllTimelines()
    }
    resolve(true)
  }

  @objc
  func getPendingSiriReadings(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let defaults = UserDefaults(suiteName: appGroup) else {
      resolve([])
      return
    }

    let pending = defaults.array(forKey: "pendingSiriReadings") as? [[String: Any]] ?? []
    // Clear after fetching
    defaults.removeObject(forKey: "pendingSiriReadings")
    defaults.synchronize()

    // Convert to serializable format
    let result = pending.map { entry -> [String: Any] in
      return [
        "value": entry["value"] as? Int ?? 0,
        "timestamp": entry["timestamp"] as? Double ?? 0,
        "source": entry["source"] as? String ?? "Siri"
      ]
    }
    resolve(result)
  }

  @objc
  static func requiresMainQueueSetup() -> Bool { return false }

  // ─── Live Activity Methods ───────────────────────────────────────

  @objc
  func startLiveActivity(
    _ warriorName: NSString,
    glucose: NSNumber,
    trend: NSString,
    avg: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 16.2, *) {
      let attributes = GlucoseActivityAttributes(warriorName: String(warriorName))
      let state = GlucoseActivityAttributes.ContentState(
        glucose: glucose.intValue,
        trend: String(trend),
        timestamp: Date(),
        avg: avg.intValue
      )

      do {
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(360))
        let activity = try Activity.request(
          attributes: attributes,
          content: content,
          pushType: nil
        )
        resolve(activity.id)
      } catch {
        reject("ERR_LIVE_ACTIVITY", error.localizedDescription, error)
      }
    } else {
      reject("ERR_UNAVAILABLE", "Live Activities require iOS 16.2+", nil)
    }
  }

  @objc
  func updateLiveActivity(
    _ activityId: NSString,
    glucose: NSNumber,
    trend: NSString,
    avg: NSNumber,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 16.2, *) {
      let state = GlucoseActivityAttributes.ContentState(
        glucose: glucose.intValue,
        trend: String(trend),
        timestamp: Date(),
        avg: avg.intValue
      )
      let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(360))

      Task {
        for activity in Activity<GlucoseActivityAttributes>.activities {
          if activity.id == String(activityId) {
            await activity.update(content)
            resolve(true)
            return
          }
        }
        // If not found, update all activities
        for activity in Activity<GlucoseActivityAttributes>.activities {
          await activity.update(content)
        }
        resolve(true)
      }
    } else {
      reject("ERR_UNAVAILABLE", "Live Activities require iOS 16.2+", nil)
    }
  }

  @objc
  func endLiveActivity(
    _ resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 16.2, *) {
      Task {
        for activity in Activity<GlucoseActivityAttributes>.activities {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
        resolve(true)
      }
    } else {
      reject("ERR_UNAVAILABLE", "Live Activities require iOS 16.2+", nil)
    }
  }
}
