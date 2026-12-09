import Foundation
import Security

// MARK: - Self-refreshing complications
//
// The complication used to render only the App Group cache that the watch
// APP writes. When the app was not running (the normal case) and no phone
// push or background refresh landed, nothing updated the cache and the face
// froze on an hours-old reading. The extension now fetches a fresh reading
// itself, straight from the LinkLoop server, whenever WidgetKit asks for a
// timeline and the cache is old. That path needs only the watch's own
// connection (cellular / Wi-Fi), never the phone.
//
// The scoped watch token is read from the shared keychain access group
// (see WatchTokenStore in the watch app). Any failure here is silent: the
// complication just renders the cache it already has.

private enum WidgetKeychain {
    private static let service = "com.vibecmd.linkloop.watchtoken"
    private static let account = "watchScopedToken"

    static func load() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let token = String(data: data, encoding: .utf8),
              !token.isEmpty else { return nil }
        return token
    }

    static func replace(_ previous: String, with token: String) {
        guard let data = token.data(using: .utf8) else { return }
        guard load() == previous else { return }
        let match: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let status = SecItemUpdate(match as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status != errSecSuccess {
            print("[WidgetFreshness] Token update failed: \(status)")
        }
    }

    static func expiry(of token: String) -> Date? {
        let parts = token.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let exp = json["exp"] as? Double else { return nil }
        return Date(timeIntervalSince1970: exp)
    }
}

/// One in-flight refresh at a time: WidgetKit asks every placed complication
/// for a timeline at once, and they should share a single request.
actor WidgetFreshness {
    static let shared = WidgetFreshness()

    private static let groupID = "group.com.vibecmd.linkloop.watch"
    private static let apiBase = "https://linkloop-9l3x.onrender.com/api"
    /// A reading newer than this is current — a new one only lands every ~5 min.
    private static let freshWindow: TimeInterval = 4 * 60
    private static let minAttemptGap: TimeInterval = 45
    private static let maxRecent = 36

    private var inflight: Task<Void, Never>?

    func refreshIfNeeded() async {
        if let inflight = inflight {
            await inflight.value
            return
        }
        let task = Task { await Self.performRefresh() }
        inflight = task
        await task.value
        inflight = nil
    }

    private static func performRefresh() async {
        guard let defaults = UserDefaults(suiteName: groupID) else { return }
        let now = Date().timeIntervalSince1970
        let cachedAt = defaults.double(forKey: "complication_timestamp")
        if cachedAt > 0, now - cachedAt < freshWindow { return }
        if now - defaults.double(forKey: "widget_fetch_attempt") < minAttemptGap { return }
        defaults.set(now, forKey: "widget_fetch_attempt")

        guard var token = WidgetKeychain.load() else { return note("No watch token", defaults) }
        token = await renewIfNeeded(token)
        if let expiry = WidgetKeychain.expiry(of: token), expiry <= Date() { return note("Token expired", defaults) }

        let role = defaults.string(forKey: "complication_role") ?? "warrior"
        var path = "/glucose?hours=3&limit=40"
        if role == "member", let owner = defaults.string(forKey: "complication_linkedOwnerId") {
            path = "/glucose/member-view/\(owner)?hours=3&limit=40"
        }
        guard let url = URL(string: apiBase + path) else { return }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 8

        guard let (data, response) = try? await URLSession.shared.data(for: request) else {
            return note("Offline", defaults)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200, let json = try? JSONSerialization.jsonObject(with: data) else {
            return note(status == 401 ? "Signed out (401)" : "Server error \(status)", defaults)
        }

        let rows: [[String: Any]]
        if let list = json as? [[String: Any]] {
            rows = list
        } else if let envelope = json as? [String: Any] {
            rows = (envelope["readings"] as? [[String: Any]]) ?? []
        } else {
            return
        }

        let parsed: [(t: Double, v: Int, trend: String)] = rows.compactMap { row in
            guard let v = row["value"] as? Int,
                  let stamp = row["timestamp"] as? String,
                  let date = parseDate(stamp) else { return nil }
            return (date.timeIntervalSince1970, v, row["trend"] as? String ?? "stable")
        }
        guard !parsed.isEmpty else { return note("No readings", defaults) }
        merge(parsed, defaults: defaults)
        defaults.set(Date().timeIntervalSince1970, forKey: "widget_fetch_ok")
        note("Updated", defaults)
    }

    /// Last outcome, shown on the watch's Sync screen.
    private static func note(_ status: String, _ defaults: UserDefaults) {
        defaults.set(status, forKey: "widget_fetch_status")
    }

    /// Same renewal rule as the watch app: a token with under 3 days left is
    /// exchanged for a fresh one, so the watch stays signed in without the phone.
    private static func renewIfNeeded(_ token: String) async -> String {
        guard let expiry = WidgetKeychain.expiry(of: token),
              expiry.timeIntervalSinceNow < 3 * 24 * 60 * 60,
              let url = URL(string: apiBase + "/watch/refresh") else { return token }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let fresh = json["watchToken"] as? String, !fresh.isEmpty else { return token }
        WidgetKeychain.replace(token, with: fresh)
        return fresh
    }

    private static func parseDate(_ string: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: string) { return d }
        return ISO8601DateFormatter().date(from: string)
    }

    /// Merge fetched readings into glucose_data.json and the cached defaults,
    /// mirroring GlucoseCache.record in the watch app: keep the sparkline,
    /// never rewind to an older reading, recompute the window stats.
    private static func merge(_ readings: [(t: Double, v: Int, trend: String)], defaults: UserDefaults) {
        guard let newest = readings.max(by: { $0.t < $1.t }) else { return }
        let cachedAt = defaults.double(forKey: "complication_timestamp")
        guard newest.t >= cachedAt else { return }

        let low = defaults.object(forKey: "complication_low") as? Int ?? 70
        let high = defaults.object(forKey: "complication_high") as? Int ?? 180

        let fileURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
            .appendingPathComponent("glucose_data.json")
        var json: [String: Any] = [:]
        if let url = fileURL, let data = try? Data(contentsOf: url),
           let existing = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            json = existing
        }

        var recent = (json["recent"] as? [[String: Any]]) ?? []
        for reading in readings where !recent.contains(where: { abs(($0["t"] as? Double ?? 0) - reading.t) < 1 }) {
            recent.append(["t": reading.t, "v": reading.v])
        }
        recent.sort { ($0["t"] as? Double ?? 0) < ($1["t"] as? Double ?? 0) }
        if recent.count > maxRecent { recent.removeFirst(recent.count - maxRecent) }

        let values = recent.compactMap { $0["v"] as? Int }
        json["glucose"] = newest.v
        json["trend"] = newest.trend
        json["timestamp"] = newest.t
        json["lowThreshold"] = low
        json["highThreshold"] = high
        json["recent"] = recent
        json["dataSource"] = "widget"
        json["updatedAt"] = Date().timeIntervalSince1970
        if !values.isEmpty {
            let count = Double(values.count)
            json["average"] = Int((Double(values.reduce(0, +)) / count).rounded())
            json["tir"] = Int((Double(values.filter { $0 >= low && $0 <= high }.count) / count * 100).rounded())
            json["timeLow"] = Int((Double(values.filter { $0 < low }.count) / count * 100).rounded())
            json["timeHigh"] = Int((Double(values.filter { $0 > high }.count) / count * 100).rounded())
            json["count"] = values.count
        }
        if let url = fileURL, let data = try? JSONSerialization.data(withJSONObject: json) {
            try? data.write(to: url, options: .atomic)
        }

        defaults.set(newest.v, forKey: "complication_glucose")
        defaults.set(newest.trend, forKey: "complication_trend")
        defaults.set(newest.t, forKey: "complication_timestamp")
    }
}
