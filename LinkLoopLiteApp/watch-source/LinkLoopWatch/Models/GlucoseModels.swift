import Foundation

struct GlucoseReading: Codable, Identifiable {
    let id: String?
    let value: Int
    let trend: String?
    let source: String?
    let timestamp: String?
    let createdAt: String?

    var date: Date? {
        Self.parseTimestamp(timestamp)
    }

    static func parseTimestamp(_ dateString: String?) -> Date? {
        guard let dateString = dateString, !dateString.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: dateString) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: dateString)
    }

    var trendArrow: String {
        switch trend?.lowercased() {
        case "rising", "risingfast", "rising_fast":
            return "↑"
        case "risingslightly", "rising_slightly":
            return "↗"
        case "falling", "fallingfast", "falling_fast":
            return "↓"
        case "fallingslightly", "falling_slightly":
            return "↘"
        case "stable", "flat":
            return "→"
        default:
            return "→"
        }
    }

    var minutesAgo: Int {
        guard let date = date else { return 0 }
        return Int(Date().timeIntervalSince(date) / 60)
    }
}

struct GlucoseStats: Codable {
    let average: Double?
    let min: Int?
    let max: Int?
    let count: Int?
    let timeInRange: Double?
    let timeLow: Double?
    let timeHigh: Double?
}

struct GlucoseLatestResponse: Codable {
    let value: Int?
    let trend: String?
    let source: String?
    let timestamp: String?
    let createdAt: String?
}

struct GlucoseStatsResponse: Codable {
    let stats: GlucoseStats?
    let readings: [GlucoseReading]?
}

struct MemberViewResponse: Codable {
    let readings: [GlucoseReading]?
    let latest: GlucoseReading?
    let stats: GlucoseStats?
    let ownerName: String?
}

// MARK: - Alerts

struct WatchAlertAck: Codable {
    let userName: String?
    let userEmoji: String?
    let message: String?
}

struct WatchAlert: Codable, Identifiable {
    let _id: String
    let type: String
    let severity: String?
    let title: String?
    let message: String?
    let glucoseValue: Int?
    let status: String?
    let createdAt: String?
    let acknowledgments: [WatchAlertAck]?

    var id: String { _id }

    var date: Date? {
        guard let createdAt = createdAt else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = formatter.date(from: createdAt) { return d }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: createdAt)
    }

    var isAcknowledged: Bool {
        status == "acknowledged" || !(acknowledgments?.isEmpty ?? true)
    }

    var emoji: String {
        switch type {
        case "urgent_low", "predicted_low": return "🚨"
        case "low": return "📉"
        case "urgent_high": return "🚨"
        case "high", "predicted_high": return "📈"
        case "rapid_drop": return "⬇️"
        case "rapid_rise": return "⬆️"
        case "no_data": return "📡"
        default: return "⚠️"
        }
    }

    var shortLabel: String {
        switch type {
        case "urgent_low": return "URGENT LOW"
        case "low": return "Low"
        case "predicted_low": return "Low predicted"
        case "predicted_high": return "High predicted"
        case "urgent_high": return "URGENT HIGH"
        case "high": return "High"
        case "rapid_drop": return "Falling fast"
        case "rapid_rise": return "Rising fast"
        case "no_data": return "No data"
        default: return type
        }
    }
}

// MARK: - Pump (Tandem)

/// Tandem pump summary for the watch app and complications. Display values
/// only. Timestamps are epoch seconds; any field can be nil.
struct PumpData: Equatable {
    var model: String?
    var battery: Int?
    var iob: Double?
    var iobAt: TimeInterval?
    var basal: Double?
    var ciq: String?          // "on" | "off"
    var ciqMode: String?      // "Sleep" | "Exercise" | nil
    var lastBolus: Double?
    var lastBolusAt: TimeInterval?
    var uploadAt: TimeInterval?
    var updatedAt: TimeInterval?

    init(json: [String: Any]) {
        func num(_ key: String) -> Double? {
            if let v = json[key] as? Double { return v }
            if let v = json[key] as? Int { return Double(v) }
            if let v = json[key] as? NSNumber { return v.doubleValue }
            return nil
        }
        model = json["model"] as? String
        battery = num("battery").map { Int($0.rounded()) }
        iob = num("iob")
        iobAt = num("iobAt")
        basal = num("basal")
        ciq = json["ciq"] as? String
        ciqMode = json["ciqMode"] as? String
        lastBolus = num("lastBolus")
        lastBolusAt = num("lastBolusAt")
        uploadAt = num("uploadAt")
        updatedAt = num("updatedAt")
    }

    var uploadDate: Date? { uploadAt.map { Date(timeIntervalSince1970: $0) } }

    /// Tandem uploads about hourly; past 90 minutes the numbers are old.
    var isStale: Bool {
        guard let date = uploadDate else { return true }
        return Date().timeIntervalSince(date) > 90 * 60
    }
}

/// Server `GET /api/pump/status` (the same shared snapshot the Care Circle
/// sees). Converted to the compact PumpData JSON shape by PumpCache.
struct PumpStatusResponse: Decodable {
    struct Timed: Decodable {
        let unitsPerHour: Double?
        let units: Double?
        let enabled: Bool?
        let timestamp: String?
    }
    struct Status: Decodable {
        let pumpModel: String?
        let batteryPercent: Double?
        let basalRate: Timed?
        let iob: Timed?
        let controlIQ: Timed?
        let lastUploadAt: String?
    }
    let status: Status?
}

/// Pump cache shared with the complications through the watch App Group
/// (pump_data.json). The widget extension reads the same file.
enum PumpCache {
    private static let groupID = "group.com.vibecmd.linkloop.watch"

    private static var fileURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
            .appendingPathComponent("pump_data.json")
    }

    static func load() -> PumpData? {
        guard let url = fileURL, let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return PumpData(json: json)
    }

    static func iso(_ string: String?) -> TimeInterval? {
        guard let string = string, !string.isEmpty else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: string) { return d.timeIntervalSince1970 }
        return ISO8601DateFormatter().date(from: string)?.timeIntervalSince1970
    }

    /// Compact JSON shape (same keys the phone sends) from the server status.
    static func json(from status: PumpStatusResponse.Status) -> [String: Any] {
        var out: [String: Any] = ["updatedAt": Date().timeIntervalSince1970]
        if let m = status.pumpModel { out["model"] = m }
        if let b = status.batteryPercent { out["battery"] = Int(b.rounded()) }
        if let u = status.iob?.units { out["iob"] = u }
        if let t = iso(status.iob?.timestamp) { out["iobAt"] = t }
        if let r = status.basalRate?.unitsPerHour { out["basal"] = r }
        if let e = status.controlIQ?.enabled { out["ciq"] = e ? "on" : "off" }
        if let t = iso(status.lastUploadAt) { out["uploadAt"] = t }
        return out
    }

    /// Store a pump summary unless it is older than what is cached (a late
    /// context or an old server copy must not rewind a newer phone push).
    /// Returns true when the cache changed.
    @discardableResult
    static func save(_ json: [String: Any], requireNewer: Bool = false) -> Bool {
        guard let url = fileURL else { return false }
        let incoming = PumpData(json: json)
        if let current = load() {
            if let cu = current.uploadAt, let nu = incoming.uploadAt {
                if nu < cu { return false }
                if requireNewer && nu == cu { return false }
            }
            // Re-delivered contexts repeat the same summary; only a real
            // change should rewrite the file and spend a widget reload.
            var a = current, b = incoming
            a.updatedAt = nil
            b.updatedAt = nil
            if a == b { return false }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: json) else { return false }
        do {
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }

    static func clear() {
        if let url = fileURL { try? FileManager.default.removeItem(at: url) }
    }
}
