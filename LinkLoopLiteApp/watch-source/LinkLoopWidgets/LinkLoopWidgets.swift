/**
 * LinkLoopWidgets — iOS home-screen WidgetKit extension.
 *
 * Widget families:
 *   • systemSmall  → Glucose number + trend arrow + color ring
 *   • systemMedium → Glucose + 3h graph + pump strip
 *   • systemLarge  → Glucose + status + 24h average + target range (2026-11-06)
 *   • accessoryCircular/Rectangular → Lock screen widgets (iOS 16+)
 *   • accessoryInline → One-line Lock Screen widget above the clock (2026-11-06)
 *
 * Data flows via App Group shared UserDefaults.
 * The main RN app writes latest glucose data to the shared container.
 * The widget timeline provider reads from the shared container.
 */
import WidgetKit
import SwiftUI

// ─── Shared App Group ──────────────────────────────────────────────

let appGroupId = "group.com.vibecmd.linkloop.shared"

// Urgent bands are fixed clinical thresholds (not user-configured).
// Low/high below come from the user's configured thresholds, written to
// the App Group by the phone app (widget_low / widget_high, B7c) — the
// same pattern the watch complication uses with complication_low/high.
let urgentLowThreshold = 54
let urgentHighThreshold = 250

struct GlucoseData {
    let value: Int
    let trend: String
    let timestamp: Date
    /// 24-hour average glucose in mg/dL from the app's last push; 0 when unknown.
    let avg: Int
    let source: String
    var lowThreshold: Int = 70
    var highThreshold: Int = 180
    /// Last ~3 hours of readings (oldest first), from the app's widget push.
    var recent: [WidgetReading] = []
    /// Tandem summary, display values only; nil when not connected.
    var pump: WidgetPump? = nil

    /// Change vs. the reading ~15 minutes before the latest, or nil when
    /// the history does not reach back that far (never estimated).
    var delta15: Int? {
        let target = timestamp.timeIntervalSince1970 - 15 * 60
        guard let ref = recent.min(by: { abs($0.t - target) < abs($1.t - target) }),
              abs(ref.t - target) <= 7 * 60, ref.t < timestamp.timeIntervalSince1970 else { return nil }
        return value - ref.v
    }

    var trendArrow: String {
        switch trend {
        case "rising_fast": return "⬆️"
        case "rising": return "↗️"
        case "stable": return "→"
        case "falling": return "↘️"
        case "falling_fast": return "⬇️"
        default: return "→"
        }
    }
    
    var color: Color {
        if value < lowThreshold { return .red }
        if value > highThreshold { return Color(red: 1, green: 0.48, blue: 0.58) }
        return .green
    }
    
    var statusLabel: String {
        if value < urgentLowThreshold { return "VERY LOW" }
        if value < lowThreshold { return "LOW" }
        if value > urgentHighThreshold { return "VERY HIGH" }
        if value > highThreshold { return "HIGH" }
        return "IN RANGE"
    }
    
    var minutesAgo: Int {
        Int(Date().timeIntervalSince(timestamp) / 60)
    }
    
    static func load() -> GlucoseData? {
        guard let defaults = UserDefaults(suiteName: appGroupId) else { return nil }
        guard let value = defaults.object(forKey: "latestGlucose") as? Int, value > 0 else { return nil }
        
        let trend = defaults.string(forKey: "latestTrend") ?? "stable"
        let ts = defaults.double(forKey: "latestTimestamp")
        guard ts.isFinite, ts > 0 else {
            print("[Widget] Ignored glucose with invalid reading timestamp")
            return nil
        }
        let timestamp = Date(timeIntervalSince1970: ts)
        let avg = defaults.integer(forKey: "currentAvg")
        let source = defaults.string(forKey: "glucoseSource") ?? ""
        // B7c: user's configured thresholds from the App Group (written by
        // the phone on every glucose push); fall back to 70/180 until the
        // first push after this update.
        let low = defaults.object(forKey: "widget_low") as? Int ?? 70
        let high = defaults.object(forKey: "widget_high") as? Int ?? 180
        
        var data = GlucoseData(value: value, trend: trend, timestamp: timestamp, avg: avg, source: source, lowThreshold: low, highThreshold: high)
        data.recent = WidgetReading.decode(defaults.string(forKey: "widget_recent"))
        data.pump = WidgetPump.decode(defaults.string(forKey: "widget_pump"))
        return data
    }
}

struct WidgetReading {
    let t: TimeInterval
    let v: Int

    static func decode(_ json: String?) -> [WidgetReading] {
        guard let json = json, let data = json.data(using: .utf8),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return list.compactMap { d in
            guard let t = (d["t"] as? NSNumber)?.doubleValue, let v = (d["v"] as? NSNumber)?.intValue, v > 0 else { return nil }
            return WidgetReading(t: t, v: v)
        }.sorted { $0.t < $1.t }
    }
}

/// Pump summary pushed by the app (pumpWidgetPayload.js). Every field is
/// optional: a value the feed did not provide is never shown.
struct WidgetPump {
    let model: String?
    let battery: Int?
    let iob: Double?
    let basal: Double?
    let ciq: String?
    let uploadAt: Date?

    /// Tandem uploads about hourly; past 90 minutes the numbers are old.
    func isStale(at date: Date) -> Bool {
        guard let uploadAt = uploadAt else { return true }
        return date.timeIntervalSince(uploadAt) > 90 * 60
    }

    static func decode(_ json: String?) -> WidgetPump? {
        guard let json = json, !json.isEmpty, let data = json.data(using: .utf8),
              let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        func num(_ k: String) -> Double? { (d[k] as? NSNumber)?.doubleValue }
        return WidgetPump(
            model: d["model"] as? String,
            battery: num("battery").map { Int($0.rounded()) },
            iob: num("iob"),
            basal: num("basal"),
            ciq: d["ciq"] as? String,
            uploadAt: num("uploadAt").flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0) : nil }
        )
    }
}

// ─── Timeline Entry ────────────────────────────────────────────────

struct GlucoseEntry: TimelineEntry {
    let date: Date
    let glucose: GlucoseData?
}

// ─── Timeline Provider ─────────────────────────────────────────────

struct GlucoseTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> GlucoseEntry {
        GlucoseEntry(date: Date(), glucose: GlucoseData(value: 120, trend: "stable", timestamp: Date(), avg: 128, source: ""))
    }
    
    func getSnapshot(in context: Context, completion: @escaping (GlucoseEntry) -> Void) {
        let entry = GlucoseEntry(date: Date(), glucose: GlucoseData.load())
        completion(entry)
    }
    
    func getTimeline(in context: Context, completion: @escaping (Timeline<GlucoseEntry>) -> Void) {
        let now = Date()
        let data = GlucoseData.load()
        // Extra entries so the views re-evaluate staleness (dimming + age)
        // when the data crosses its threshold, even if refresh is deferred.
        var dates: [Date] = [now]
        if let g = data {
            for mins in [16.0, 46.0] {
                let d = g.timestamp.addingTimeInterval(mins * 60)
                if d > now { dates.append(d) }
            }
            if let up = g.pump?.uploadAt {
                let d = up.addingTimeInterval(90 * 60 + 1)
                if d > now { dates.append(d) }
            }
        }
        let entries = dates.sorted().map { GlucoseEntry(date: $0, glucose: data) }
        // Refresh every 5 minutes (matches CGM cadence)
        let nextUpdate = Calendar.current.date(byAdding: .minute, value: 5, to: now)!
        completion(Timeline(entries: entries, policy: .after(nextUpdate)))
    }
}

// ─── Small Widget View ─────────────────────────────────────────────
// Dark instrument panel (see the medium view): glucose, arrow, change, the
// reading's age, and a mini time-in-range bar. Stale (>15 min) is dimmed with
// its age shown. The average is the app's last-24-hours figure and is labeled so.

struct GlucoseSmallView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            let mins = max(0, Int(entry.date.timeIntervalSince(g.timestamp) / 60))
            let stale = mins > 15
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text("Glucose")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(WidgetPalette.inkSoft)
                    Spacer()
                    Text(ageText(mins).replacingOccurrences(of: " ago", with: ""))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(stale ? WidgetPalette.high : WidgetPalette.inkFaint)
                }
                HStack(alignment: .firstTextBaseline, spacing: 3) {
                    Text("\(g.value)")
                        .font(.system(size: 50, weight: .semibold, design: .rounded))
                        .foregroundColor(WidgetPalette.ink)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    Text(g.arrow)
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundColor(g.zoneColor)
                }
                .opacity(stale ? 0.5 : 1)
                .padding(.top, 2)
                HStack(spacing: 4) {
                    Text(g.zoneWord).foregroundColor(g.zoneColor).fontWeight(.semibold)
                    if let d = g.delta15 {
                        Text("\(d > 0 ? "+" : "")\(d)").foregroundColor(WidgetPalette.inkSoft)
                    }
                }
                .font(.system(size: 12))
                Spacer(minLength: 6)
                if g.avg > 0 {
                    Text("Avg \(g.avg) · 24 h")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(WidgetPalette.inkSoft)
                }
            }
        } else {
            VStack(spacing: 6) {
                Text("∞").font(.system(size: 32, weight: .bold)).foregroundColor(WidgetPalette.inkFaint)
                Text("Open LinkLoop").font(.system(size: 12)).foregroundColor(WidgetPalette.inkSoft)
            }
        }
    }
}

// ─── Medium Widget View ────────────────────────────────────────────
// Dark instrument panel, matching the Today hero in the app: glucose with
// zone and change, a 3-hour graph, and a pump strip framed as "last
// upload" (never live). Stale data is dimmed with its age shown.

enum WidgetPalette {
    static let panel = Color(red: 0.090, green: 0.086, blue: 0.067)       // #171611
    static let ink = Color(red: 0.957, green: 0.937, blue: 0.894)         // #F4EFE4
    static let inkSoft = Color(red: 0.710, green: 0.682, blue: 0.620)     // #B5AE9E
    static let inkFaint = Color(red: 0.510, green: 0.486, blue: 0.431)    // #827C6E
    static let line = Color(red: 0.204, green: 0.188, blue: 0.165)        // #34302A
    static let low = Color(red: 1.0, green: 0.478, blue: 0.478)           // #FF7A7A
    static let inRange = Color(red: 0.357, green: 0.820, blue: 0.545)     // #5BD18B
    static let high = Color(red: 1.0, green: 0.714, blue: 0.282)          // #FFB648
}

extension GlucoseData {
    var zoneColor: Color {
        if value < lowThreshold { return WidgetPalette.low }
        if value > highThreshold { return WidgetPalette.high }
        return WidgetPalette.inRange
    }
    var zoneWord: String {
        if value < lowThreshold { return "Low" }
        if value > highThreshold { return "High" }
        return "In range"
    }
    var arrow: String {
        switch trend {
        case "rising_fast": return "↑"
        case "rising": return "↗"
        case "falling": return "↘"
        case "falling_fast": return "↓"
        default: return "→"
        }
    }
}

extension View {
    /// Widget background: containerBackground on iOS 17+, a padded fill on 16.
    @ViewBuilder func widgetPanel() -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(WidgetPalette.panel, for: .widget)
        } else {
            self.padding(14).background(WidgetPalette.panel)
        }
    }
}

func ageText(_ mins: Int) -> String {
    if mins < 1 { return "Just now" }
    if mins < 60 { return "\(mins) min ago" }
    if mins < 24 * 60 { return "\(mins / 60) hr ago" }
    return "\(mins / (24 * 60)) d ago"
}

func trimmed(_ v: Double, _ dp: Int) -> String {
    var s = String(format: "%.\(dp)f", v)
    if s.contains(".") {
        while s.hasSuffix("0") { s.removeLast() }
        if s.hasSuffix(".") { s.removeLast() }
    }
    return s == "-0" ? "0" : s
}

/// 3-hour glucose line: smooth, colored by zone, broken across gaps, with a
/// soft target band and a ringed marker on the latest reading.
struct WidgetGraph: View {
    let readings: [WidgetReading]
    let low: Int
    let high: Int
    let end: Date
    let dim: Bool

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height
            let start = end.addingTimeInterval(-3 * 3600)
            let pts = readings.filter { $0.t >= start.timeIntervalSince1970 && $0.t <= end.timeIntervalSince1970 }
            let vals = pts.map { $0.v } + [low, high]
            let minV = Double(max(40, ((vals.min() ?? low) - 15) / 10 * 10))
            let maxV = Double(min(400, ((vals.max() ?? high) + 25) / 10 * 10))
            let span = max(maxV - minV, 100)
            let x: (TimeInterval) -> CGFloat = { CGFloat(($0 - start.timeIntervalSince1970) / (3 * 3600)) * w }
            let y: (Int) -> CGFloat = { h - CGFloat((Double($0) - minV) / span) * h }
            let hiStop = Double(y(high) / h)
            let loStop = Double(y(low) / h)

            ZStack {
                RoundedRectangle(cornerRadius: 5)
                    .fill(WidgetPalette.inRange.opacity(0.14))
                    .frame(width: w, height: max(0, y(low) - y(high)))
                    .position(x: w / 2, y: (y(low) + y(high)) / 2)

                if pts.count >= 2 {
                    Path { path in
                        var prev: WidgetReading?
                        for r in pts {
                            let p = CGPoint(x: x(r.t), y: y(r.v))
                            if let pr = prev, r.t - pr.t <= 20 * 60 {
                                let q = CGPoint(x: x(pr.t), y: y(pr.v))
                                let mid = CGPoint(x: (q.x + p.x) / 2, y: (q.y + p.y) / 2)
                                path.addQuadCurve(to: mid, control: q)
                                path.addQuadCurve(to: p, control: mid)
                            } else {
                                path.move(to: p)
                            }
                            prev = r
                        }
                    }
                    .stroke(
                        LinearGradient(stops: [
                            .init(color: WidgetPalette.high, location: 0),
                            .init(color: WidgetPalette.high, location: max(0, min(1, hiStop))),
                            .init(color: WidgetPalette.inRange, location: max(0, min(1, hiStop + 0.001))),
                            .init(color: WidgetPalette.inRange, location: max(0, min(1, loStop))),
                            .init(color: WidgetPalette.low, location: max(0, min(1, loStop + 0.001))),
                            .init(color: WidgetPalette.low, location: 1),
                        ], startPoint: .top, endPoint: .bottom),
                        style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round)
                    )

                    if let last = pts.last {
                        Circle().fill(WidgetPalette.panel).frame(width: 9, height: 9)
                            .overlay(Circle().stroke(zone(last.v), lineWidth: 2.4))
                            .position(x: x(last.t), y: y(last.v))
                    }
                } else {
                    Text("Waiting for readings")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(WidgetPalette.inkFaint)
                }
            }
            .opacity(dim ? 0.5 : 1)
        }
    }

    private func zone(_ v: Int) -> Color {
        v < low ? WidgetPalette.low : (v > high ? WidgetPalette.high : WidgetPalette.inRange)
    }
}

struct GlucoseMediumView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            let mins = max(0, Int(entry.date.timeIntervalSince(g.timestamp) / 60))
            let stale = mins > 15
            VStack(spacing: 0) {
                HStack(alignment: .top, spacing: 14) {
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(alignment: .firstTextBaseline, spacing: 3) {
                            Text("\(g.value)")
                                .font(.system(size: 50, weight: .semibold, design: .rounded))
                                .foregroundColor(WidgetPalette.ink)
                                .minimumScaleFactor(0.6)
                                .lineLimit(1)
                            Text(g.arrow)
                                .font(.system(size: 24, weight: .semibold))
                                .foregroundColor(g.zoneColor)
                        }
                        .opacity(stale ? 0.5 : 1)
                        HStack(spacing: 4) {
                            Text(g.zoneWord).foregroundColor(g.zoneColor).fontWeight(.semibold)
                            if let d = g.delta15 {
                                Text("\(d > 0 ? "+" : "")\(d)").foregroundColor(WidgetPalette.inkSoft)
                            }
                        }
                        .font(.system(size: 12))
                        Text(stale ? "Last reading \(ageText(mins))" : ageText(mins))
                            .font(.system(size: 11, weight: .medium))
                            .foregroundColor(stale ? WidgetPalette.high : WidgetPalette.inkFaint)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(width: 118, alignment: .leading)

                    WidgetGraph(readings: g.recent, low: g.lowThreshold, high: g.highThreshold, end: entry.date, dim: stale)
                        .frame(maxWidth: .infinity)
                        .frame(height: 74)
                        .padding(.top, 2)
                }

                Rectangle().fill(WidgetPalette.line).frame(height: 1).padding(.top, 8).padding(.bottom, 7)

                pumpStrip(g)
            }
            .padding(.horizontal, 2)
        } else {
            HStack(spacing: 12) {
                Text("∞").font(.system(size: 34, weight: .bold)).foregroundColor(WidgetPalette.inkFaint)
                VStack(alignment: .leading, spacing: 3) {
                    Text("LinkLoop").font(.system(size: 16, weight: .semibold)).foregroundColor(WidgetPalette.ink)
                    Text("Open the app to see glucose").font(.system(size: 12)).foregroundColor(WidgetPalette.inkSoft)
                }
            }
        }
    }

    @ViewBuilder
    private func pumpStrip(_ g: GlucoseData) -> some View {
        if let pump = g.pump {
            let stale = pump.isStale(at: entry.date)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(pump.model ?? "Pump")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(WidgetPalette.inkSoft)
                    Spacer()
                    Text(pump.uploadAt.map { "Last upload \(ageText(max(0, Int(entry.date.timeIntervalSince($0) / 60))))" } ?? "Upload time unknown")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(stale ? WidgetPalette.high : WidgetPalette.inkFaint)
                }
                HStack(spacing: 0) {
                    stat(pump.iob.map { trimmed($0, 1) + "u" }, "On board")
                    stat(pump.basal.map { trimmed($0, 2) }, "Basal u/hr")
                    stat(pump.battery.map { "\($0)%" }, "Battery", warn: (pump.battery ?? 100) <= 20)
                    stat(pump.ciq.map { $0 == "on" ? "On" : "Off" }, "Control-IQ", tone: pump.ciq == "on" ? WidgetPalette.inRange : nil)
                }
                .opacity(stale ? 0.5 : 1)
            }
        } else {
            HStack {
                Text("Pump").font(.system(size: 11, weight: .semibold)).foregroundColor(WidgetPalette.inkSoft)
                Spacer()
                Text("Connect Tandem in LinkLoop").font(.system(size: 11)).foregroundColor(WidgetPalette.inkFaint)
            }
        }
    }

    private func stat(_ value: String?, _ label: String, warn: Bool = false, tone: Color? = nil) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value ?? "—")
                .font(.system(size: 17, weight: .semibold, design: .rounded))
                .foregroundColor(value == nil ? WidgetPalette.inkFaint : (warn ? WidgetPalette.low : (tone ?? WidgetPalette.ink)))
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            Text(label)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundColor(WidgetPalette.inkSoft)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// ─── Large Widget View ─────────────────────────────────────────────
// Built only from the existing App Group contract (value, trend,
// timestamp, average, source, user thresholds). The native bridge writes
// no reading history, so there is deliberately no sparkline here; a
// chart needs a bridge extension that writes recent readings.

struct GlucoseLargeView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            ZStack {
                ContainerRelativeShape()
                    .fill(Color(red: 0.03, green: 0.06, blue: 0.12))

                VStack(alignment: .leading, spacing: 12) {
                    // Header: status + source
                    HStack {
                        Text(g.statusLabel)
                            .font(.system(size: 10, weight: .heavy))
                            .tracking(1.5)
                            .foregroundColor(g.color.opacity(0.85))
                        Spacer()
                        if !g.source.isEmpty {
                            Text(g.source)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundColor(.white.opacity(0.4))
                        }
                    }

                    // Big value
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text("\(g.value)")
                            .font(.system(size: 64, weight: .black, design: .rounded))
                            .foregroundColor(g.color)
                            .minimumScaleFactor(0.6)
                        Text(g.trendArrow)
                            .font(.system(size: 26))
                        Text("mg/dL")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundColor(.white.opacity(0.3))
                    }

                    // 24-hour average
                    if g.avg > 0 {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("24H AVERAGE")
                                .font(.system(size: 8, weight: .bold))
                                .tracking(1)
                                .foregroundColor(.white.opacity(0.3))
                            Text("\(g.avg) mg/dL")
                                .font(.system(size: 15, weight: .bold, design: .rounded))
                                .foregroundColor(.white.opacity(0.85))
                        }
                    }

                    // Footer: target range + freshness
                    HStack {
                        Text("Target \(g.lowThreshold)-\(g.highThreshold) mg/dL")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundColor(.white.opacity(0.45))
                        Spacer()
                        HStack(spacing: 4) {
                            Circle()
                                .fill(g.minutesAgo < 6 ? Color.green : Color.orange)
                                .frame(width: 6, height: 6)
                            Text(g.minutesAgo <= 1 ? "Just now" : "\(g.minutesAgo)m ago")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundColor(.white.opacity(0.5))
                        }
                    }
                }
                .padding(16)
            }
        } else {
            ZStack {
                ContainerRelativeShape()
                    .fill(Color(red: 0.03, green: 0.06, blue: 0.12))

                VStack(spacing: 8) {
                    Text("∞")
                        .font(.system(size: 40, weight: .bold))
                        .foregroundColor(.white.opacity(0.3))
                    Text("Open LinkLoop to see glucose")
                        .font(.system(size: 13))
                        .foregroundColor(.white.opacity(0.4))
                }
            }
        }
    }
}

// ─── Lock Screen Widgets (iOS 16+) ────────────────────────────────
// Lock Screen widgets render in the system tint, so state is carried by
// shape and words, not color. Stale glucose is dimmed and shows its age in
// place of the trend arrow; the pump is always "upload", never live.

@available(iOS 16.0, *)
struct GlucoseCircularView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            let mins = max(0, Int(entry.date.timeIntervalSince(g.timestamp) / 60))
            let stale = mins > 15
            Gauge(value: Double(min(max(g.value, 40), 300)), in: 40...300) {
                EmptyView()
            } currentValueLabel: {
                VStack(spacing: -1) {
                    Text("\(g.value)")
                        .font(.system(size: 22, weight: .heavy, design: .rounded))
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                    Text(stale ? "\(mins)m" : g.arrow)
                        .font(.system(size: 10, weight: .bold))
                }
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .opacity(stale ? 0.6 : 1)
        } else {
            ZStack {
                AccessoryWidgetBackground()
                Text("∞").font(.system(size: 24, weight: .bold))
            }
        }
    }
}

@available(iOS 16.0, *)
struct GlucoseRectangularView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            let mins = max(0, Int(entry.date.timeIntervalSince(g.timestamp) / 60))
            let stale = mins > 15
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text("\(g.value)")
                        .font(.system(size: 28, weight: .heavy, design: .rounded))
                    Text(g.arrow).font(.system(size: 15, weight: .bold))
                    Spacer(minLength: 4)
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(g.zoneWord).font(.system(size: 11, weight: .semibold))
                        if let d = g.delta15 {
                            Text("\(d > 0 ? "+" : "")\(d)").font(.system(size: 11)).opacity(0.7)
                        }
                    }
                }
                .opacity(stale ? 0.6 : 1)
                if let pump = g.pump, let iob = pump.iob {
                    let up = pump.uploadAt.map { max(0, Int(entry.date.timeIntervalSince($0) / 60)) }
                    Text("IOB \(trimmed(iob, 1))u · upload \(up.map { ageText($0).replacingOccurrences(of: " ago", with: "") } ?? "?")")
                        .font(.system(size: 11, weight: .medium))
                        .opacity(pump.isStale(at: entry.date) ? 0.6 : 0.85)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                } else {
                    Text(stale ? "Last reading \(ageText(mins))" : ageText(mins))
                        .font(.system(size: 11, weight: .medium))
                        .opacity(0.7)
                }
            }
        } else {
            HStack {
                Text("∞ LinkLoop").font(.system(size: 14, weight: .semibold))
                Spacer()
                Text("No data").font(.system(size: 12)).opacity(0.5)
            }
        }
    }
}

@available(iOS 16.0, *)
struct GlucoseInlineView: View {
    let entry: GlucoseEntry

    var body: some View {
        if let g = entry.glucose {
            let mins = max(0, Int(entry.date.timeIntervalSince(g.timestamp) / 60))
            Text("\(g.value) \(g.arrow) \(g.zoneWord)\(mins > 15 ? " · \(mins)m" : "")")
        } else {
            Text("LinkLoop · No data")
        }
    }
}

// ─── Widget Configurations ─────────────────────────────────────────

struct GlucoseWidget: Widget {
    let kind = "GlucoseWidget"
    
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseSmallView(entry: entry)
                .widgetPanel()
        }
        .configurationDisplayName("Glucose")
        .description("Current glucose reading at a glance")
        .supportedFamilies([.systemSmall])
    }
}

struct GlucoseDetailWidget: Widget {
    let kind = "GlucoseDetailWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseMediumView(entry: entry)
                .widgetPanel()
        }
        .configurationDisplayName("Glucose + Pump")
        .description("3-hour graph, glucose, and the pump's last upload")
        .supportedFamilies([.systemMedium])
    }
}

struct GlucoseLargeWidget: Widget {
    let kind = "GlucoseLargeWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseLargeView(entry: entry)
        }
        .configurationDisplayName("Glucose + Stats")
        .description("Glucose reading with status, 24-hour average and target range")
        .supportedFamilies([.systemLarge])
    }
}

@available(iOS 16.0, *)
struct GlucoseInlineWidget: Widget {
    let kind = "GlucoseInlineWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            if #available(iOS 16.0, *) {
                GlucoseInlineView(entry: entry)
            }
        }
        .configurationDisplayName("Glucose Inline")
        .description("Glucose in one line on lock screen")
        .supportedFamilies([.accessoryInline])
    }
}

@available(iOS 16.0, *)
struct GlucoseLockScreenWidget: Widget {
    let kind = "GlucoseLockScreenWidget"
    
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            if #available(iOS 16.0, *) {
                GlucoseCircularView(entry: entry)
            }
        }
        .configurationDisplayName("Glucose")
        .description("Glucose on lock screen")
        .supportedFamilies([.accessoryCircular])
    }
}

@available(iOS 16.0, *)
struct GlucoseRectLockWidget: Widget {
    let kind = "GlucoseRectLockWidget"
    
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            if #available(iOS 16.0, *) {
                GlucoseRectangularView(entry: entry)
            }
        }
        .configurationDisplayName("Glucose Detail")
        .description("Glucose + status on lock screen")
        .supportedFamilies([.accessoryRectangular])
    }
}

// ─── Widget Bundle ─────────────────────────────────────────────────

@main
struct LinkLoopWidgets: WidgetBundle {
    var body: some Widget {
        GlucoseWidget()
        GlucoseDetailWidget()
        GlucoseLargeWidget()
        if #available(iOS 16.0, *) {
            GlucoseLockScreenWidget()
            GlucoseRectLockWidget()
            GlucoseInlineWidget()
        }
        if #available(iOS 16.1, *) {
            GlucoseLiveActivity()
        }
    }
}
