import Foundation
import UserNotifications
import WatchConnectivity
import WatchKit

/// Low-glucose alert raised ON the watch when the phone is not around.
///
/// Server alerts normally reach the watch through the phone. With the phone
/// away the watch can still receive a reading (complication push, background
/// refresh, direct API poll); this turns an urgent or low reading into a local
/// notification + haptic so it is never missed. It stays quiet while the phone
/// is delivering readings itself (the phone's alerts handle that), and rings at
/// most once per cooldown per episode.
enum LocalLowAlert {
    private static let defaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")
    private static let enabledKey = "local_low_alerts_enabled"
    private static let lastAlertKey = "local_low_alert_last"
    private static let lastLevelKey = "local_low_alert_level"
    static let phoneDeliveryKey = "phone_last_delivery"

    /// On by default.
    static var isEnabled: Bool {
        get { defaults?.object(forKey: enabledKey) as? Bool ?? true }
        set { defaults?.set(newValue, forKey: enabledKey) }
    }

    private static let urgentLow = 55
    private static let urgentCooldown: TimeInterval = 10 * 60
    private static let lowCooldown: TimeInterval = 20 * 60
    /// The phone counts as away when it has not delivered a reading this long.
    private static let phoneAwayAfter: TimeInterval = 12 * 60
    /// A reading older than this is not worth alarming about.
    private static let maxReadingAge: TimeInterval = 10 * 60

    static func requestAuthorizationIfNeeded() {
        guard isEnabled else { return }
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
    }

    static func notePhoneDelivery() {
        defaults?.set(Date().timeIntervalSince1970, forKey: phoneDeliveryKey)
    }

    private static var phoneIsAway: Bool {
        let last = defaults?.double(forKey: phoneDeliveryKey) ?? 0
        return Date().timeIntervalSince1970 - last > phoneAwayAfter
    }

    /// Call whenever a reading is stored. Cheap to call repeatedly.
    static func evaluate(glucose: Int, trend: String, readingDate: Date, low: Int) {
        guard isEnabled else { return }
        let now = Date().timeIntervalSince1970

        // Back in range: the next dip is a new episode and may alert at once.
        if glucose >= low {
            defaults?.removeObject(forKey: lastAlertKey)
            defaults?.removeObject(forKey: lastLevelKey)
            return
        }
        guard now - readingDate.timeIntervalSince1970 <= maxReadingAge, phoneIsAway else { return }

        let urgent = glucose < urgentLow
        let level = urgent ? "urgent" : "low"
        let last = defaults?.double(forKey: lastAlertKey) ?? 0
        let lastLevel = defaults?.string(forKey: lastLevelKey)
        let cooldown = urgent ? urgentCooldown : lowCooldown
        // Escalating from low to urgent is always worth a new alert.
        if now - last < cooldown, !(urgent && lastLevel != "urgent") { return }
        defaults?.set(now, forKey: lastAlertKey)
        defaults?.set(level, forKey: lastLevelKey)

        let arrow = arrowFor(trend)
        let content = UNMutableNotificationContent()
        content.title = urgent ? "Urgent low \(GlucoseUnit.format(glucose))\(arrow)" : "Low \(GlucoseUnit.format(glucose))\(arrow)"
        content.body = "From your watch · phone not nearby"
        content.sound = .default
        let request = UNNotificationRequest(identifier: "local-low-alert", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request)

        // A foreground app shows no banner, so tap the wrist directly too.
        if WKApplication.shared().applicationState == .active {
            WKInterfaceDevice.current().play(urgent ? .failure : .notification)
        }
    }

    private static func arrowFor(_ trend: String) -> String {
        switch trend.lowercased() {
        case "falling", "fallingfast", "falling_fast": return " ↓"
        case "fallingslightly", "falling_slightly": return " ↘"
        default: return ""
        }
    }
}
