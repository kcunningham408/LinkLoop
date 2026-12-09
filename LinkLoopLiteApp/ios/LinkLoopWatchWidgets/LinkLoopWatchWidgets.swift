import SwiftUI
import WidgetKit
import AppIntents

// MARK: - Shared Defaults
// Thresholds + the glucose cache live in the App Group. No credential is
// stored there (audit P0-2): the scoped, read-only watch token lives in the
// keychain group shared with the watch app, which WidgetFreshness uses to
// refresh the cache when it is old.
let sharedDefaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch") ?? UserDefaults.standard

// MARK: - Timeline Entry

/// One point of the sparkline (epoch seconds + mg/dL).
struct SparkPoint {
    let t: TimeInterval
    let v: Int
}

struct GlucoseComplicationEntry: TimelineEntry {
    let date: Date
    let glucose: Int?
    let trend: String
    let readingDate: Date?
    let lowThreshold: Int
    let highThreshold: Int
    var recent: [SparkPoint] = []
    var average: Int? = nil
    var tir: Int? = nil
    var timeLow: Int? = nil
    var timeHigh: Int? = nil
    var readingCount: Int = 0
    var relevance: TimelineEntryRelevance? = nil
    var configStyle: GlucoseDisplayStyle = .valueTrend
    var configTheme: GlucoseColorTheme = .clinical
    var pump: PumpComplicationData? = nil

    /// Same data at another timeline date. Copies EVERY field: the old
    /// timeline builder re-created entries by hand and silently dropped the
    /// user's chosen style and theme from the configurable complication.
    func rebased(to newDate: Date) -> GlucoseComplicationEntry {
        GlucoseComplicationEntry(
            date: newDate, glucose: glucose, trend: trend, readingDate: readingDate,
            lowThreshold: lowThreshold, highThreshold: highThreshold, recent: recent,
            average: average, tir: tir, timeLow: timeLow, timeHigh: timeHigh,
            readingCount: readingCount, relevance: relevance,
            configStyle: configStyle, configTheme: configTheme, pump: pump)
    }
}

/// Tandem pump summary the watch app caches in the App Group
/// (pump_data.json). Display values only; any field can be nil.
struct PumpComplicationData {
    let model: String?
    let battery: Int?
    let iob: Double?
    let basal: Double?
    let ciq: String?
    let ciqMode: String?
    let lastBolus: Double?
    let lastBolusAt: Date?
    let uploadDate: Date?

    /// Tandem uploads about hourly; past 90 minutes the numbers are old.
    func isStale(at date: Date) -> Bool {
        guard let uploadDate = uploadDate else { return true }
        return date.timeIntervalSince(uploadDate) > 90 * 60
    }
}

private func loadPump() -> PumpComplicationData? {
    guard let containerURL = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: "group.com.vibecmd.linkloop.watch"
    ) else { return nil }
    let fileURL = containerURL.appendingPathComponent("pump_data.json")
    guard let data = try? Data(contentsOf: fileURL),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }

    func number(_ key: String) -> Double? { (json[key] as? NSNumber)?.doubleValue }
    func date(_ key: String) -> Date? { number(key).flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0) : nil } }
    return PumpComplicationData(
        model: json["model"] as? String,
        battery: number("battery").map { Int($0.rounded()) },
        iob: number("iob"),
        basal: number("basal"),
        ciq: json["ciq"] as? String,
        ciqMode: json["ciqMode"] as? String,
        lastBolus: number("lastBolus"),
        lastBolusAt: date("lastBolusAt"),
        uploadDate: date("uploadAt")
    )
}

// MARK: - User-configurable options

enum GlucoseDisplayStyle: String, AppEnum {
    case value
    case valueTrend
    case valueTime
    case valueTIR
    case graph
    case delta
    case tir
    case stats
    case glucosePump

    static var typeDisplayRepresentation: TypeDisplayRepresentation = TypeDisplayRepresentation(name: "Display")
    static var caseDisplayRepresentations: [GlucoseDisplayStyle: DisplayRepresentation] = [
        .value: DisplayRepresentation(title: "Glucose number"),
        .valueTrend: DisplayRepresentation(title: "Number + trend"),
        .valueTime: DisplayRepresentation(title: "Number + time"),
        .valueTIR: DisplayRepresentation(title: "Number + average"),
        .graph: DisplayRepresentation(title: "Glucose graph"),
        .delta: DisplayRepresentation(title: "Number + change"),
        .tir: DisplayRepresentation(title: "24-hour average"),
        .stats: DisplayRepresentation(title: "Summary stats"),
        .glucosePump: DisplayRepresentation(title: "Glucose + pump"),
    ]
}

enum GlucoseColorTheme: String, AppEnum {
    case clinical
    case brand
    case monochrome
    case vivid

    static var typeDisplayRepresentation: TypeDisplayRepresentation = TypeDisplayRepresentation(name: "Color")
    static var caseDisplayRepresentations: [GlucoseColorTheme: DisplayRepresentation] = [
        .clinical: DisplayRepresentation(title: "Clinical", subtitle: "Red / green / orange by range"),
        .brand: DisplayRepresentation(title: "Loop blue", subtitle: "Always brand blue"),
        .monochrome: DisplayRepresentation(title: "Monochrome", subtitle: "White on black"),
        .vivid: DisplayRepresentation(title: "Vivid", subtitle: "High-contrast range colors"),
    ]
}

struct GlucoseWidgetConfiguration: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Glucose Complication"
    static var description = IntentDescription("Choose what the complication shows and how it is colored.")

    @Parameter(title: "Show", default: .valueTrend)
    var style: GlucoseDisplayStyle

    @Parameter(title: "Color", default: .clinical)
    var theme: GlucoseColorTheme
}

// MARK: - Smart Stack relevance

/// How strongly this moment deserves a spot at the top of the watch Smart
/// Stack, evaluated per timeline entry so it also changes as the reading ages.
/// Highest first: a dangerous value, a low projected within 20 minutes, any
/// out-of-range value, rapid change, a coming high or low, a data gap (so a
/// silent sensor is noticed), the rebound after a low, then edges and arrows.
private func relevance(for entry: GlucoseComplicationEntry, duration: TimeInterval) -> TimelineEntryRelevance? {
    guard let g = entry.glucose else { return nil }
    let low = entry.lowThreshold, high = entry.highThreshold
    let ageMinutes = entry.readingDate.map { entry.date.timeIntervalSince($0) / 60 } ?? .infinity
    let projection = outlook(entry)
    let fastTrend = entry.trend.lowercased().contains("fast")

    let score: Float
    if g < 55 || g > 300 {
        score = 100
    } else if let m = projection?.minutesToLow, m <= 20 {
        score = 95
    } else if g < low || g > high {
        score = 80
    } else if let slope = projection?.slope, abs(slope) >= 2 {
        score = 75
    } else if projection?.minutesToLow != nil || projection?.minutesToHigh != nil {
        score = 60
    } else if ageMinutes > 10 {
        score = 55
    } else if recoveringFromLow(entry) {
        score = 50
    } else if fastTrend || g < low + 15 || g > high - 20 {
        score = 40
    } else {
        score = 10
    }
    return TimelineEntryRelevance(score: score, duration: max(duration, 60))
}

/// In range now, but below range within the last 30 minutes.
private func recoveringFromLow(_ entry: GlucoseComplicationEntry) -> Bool {
    guard let g = entry.glucose, g >= entry.lowThreshold,
          let latest = entry.readingDate?.timeIntervalSince1970 else { return false }
    return entry.recent.contains { $0.v < entry.lowThreshold && latest - $0.t <= 30 * 60 }
}

// MARK: - Cache access
//
// The widget renders the glucose cache in the App Group. The watch app,
// complication pushes, background refreshes AND the widget itself (via
// WidgetFreshness, when the cache is old) all write to it.

private func cachedEntry() -> GlucoseComplicationEntry {
    var entry = cachedGlucoseEntry()
    entry.pump = loadPump()
    return entry
}

private func cachedGlucoseEntry() -> GlucoseComplicationEntry {
    if let fileEntry = cachedEntryFromFile() {
        return fileEntry
    }

    let glucose = sharedDefaults.object(forKey: "complication_glucose") as? Int
    let trend = sharedDefaults.string(forKey: "complication_trend") ?? "stable"
    let low = sharedDefaults.object(forKey: "complication_low") as? Int ?? 70
    let high = sharedDefaults.object(forKey: "complication_high") as? Int ?? 180
    let ts = sharedDefaults.double(forKey: "complication_timestamp")
    let readingDate = ts > 0 ? Date(timeIntervalSince1970: ts) : nil

    return GlucoseComplicationEntry(
        date: Date(),
        glucose: glucose,
        trend: trend,
        readingDate: readingDate,
        lowThreshold: low,
        highThreshold: high,
        average: sharedDefaults.object(forKey: "complication_average") as? Int,
        tir: sharedDefaults.object(forKey: "complication_tir") as? Int,
        timeLow: sharedDefaults.object(forKey: "complication_time_low") as? Int,
        timeHigh: sharedDefaults.object(forKey: "complication_time_high") as? Int,
        readingCount: sharedDefaults.integer(forKey: "complication_count")
    )
}

private func cachedEntryFromFile() -> GlucoseComplicationEntry? {
    guard let containerURL = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: "group.com.vibecmd.linkloop.watch"
    ) else { return nil }

    let fileURL = containerURL.appendingPathComponent("glucose_data.json")
    guard let data = try? Data(contentsOf: fileURL),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        return nil
    }

    let glucose = json["glucose"] as? Int
    let trend = json["trend"] as? String ?? "stable"
    let low = json["lowThreshold"] as? Int ?? 70
    let high = json["highThreshold"] as? Int ?? 180
    let ts = json["timestamp"] as? Double ?? 0
    let readingDate = ts > 0 ? Date(timeIntervalSince1970: ts) : nil
    let recent: [SparkPoint] = (json["recent"] as? [[String: Any]] ?? []).compactMap { dict in
        guard let t = dict["t"] as? Double, let v = dict["v"] as? Int else { return nil }
        return SparkPoint(t: t, v: v)
    }

    return GlucoseComplicationEntry(
        date: Date(),
        glucose: glucose,
        trend: trend,
        readingDate: readingDate,
        lowThreshold: low,
        highThreshold: high,
        recent: recent,
        average: json["average"] as? Int,
        tir: json["tir"] as? Int,
        timeLow: json["timeLow"] as? Int,
        timeHigh: json["timeHigh"] as? Int,
        readingCount: json["count"] as? Int ?? recent.count
    )
}

// MARK: - Refresh scheduling

/// When WidgetKit should ask for the next timeline. Driven by the shared
/// reload ledger: the routine floor is 10 minutes while the day's budget is
/// healthy and stretches as builds pile up. The watch app, the phone and the
/// server all restart this clock when they deliver a new reading, so the
/// face is never more than one floor interval behind whichever source
/// moved first — and never freezes for hours on an exhausted budget.
private func nextRefreshDate(readingDate: Date?) -> Date {
    ReloadLedger.nextTimelineDate()
}

/// Extra entries exist solely so the views re-evaluate staleness (dimming)
/// if watchOS defers our next refresh. The "Xm ago" counters use
/// Text(date, style: .relative), which updates live with no timeline help.
private func timelineEntries(from entry: GlucoseComplicationEntry) -> [GlucoseComplicationEntry] {
    var dates: [Date] = [Date()]
    if let readingDate = entry.readingDate {
        let staleAt = readingDate.addingTimeInterval(10 * 60)
        // The next-reading countdown flips to "late" 5 min after a reading.
        for candidate in [readingDate.addingTimeInterval(5 * 60 + 1), staleAt, staleAt.addingTimeInterval(10 * 60), staleAt.addingTimeInterval(25 * 60)] {
            if candidate > Date() {
                dates.append(candidate)
            }
        }
    }
    // The pump line dims once its last upload is 90 minutes old.
    if let uploadDate = entry.pump?.uploadDate {
        let pumpStaleAt = uploadDate.addingTimeInterval(90 * 60 + 1)
        if pumpStaleAt > Date() { dates.append(pumpStaleAt) }
    }
    let sorted = dates.sorted()
    return sorted.enumerated().map { index, entryDate in
        var copy = entry.rebased(to: entryDate)
        let until = index + 1 < sorted.count ? sorted[index + 1] : entryDate.addingTimeInterval(15 * 60)
        copy.relevance = relevance(for: copy, duration: until.timeIntervalSince(entryDate))
        return copy
    }
}

private func makeTimeline(for entry: GlucoseComplicationEntry) -> Timeline<GlucoseComplicationEntry> {
    // A timeline build is one real reload against the day's budget.
    ReloadLedger.noteTimelineBuilt()
    return Timeline(entries: timelineEntries(from: entry), policy: .after(nextRefreshDate(readingDate: entry.readingDate)))
}

struct GlucoseTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> GlucoseComplicationEntry {
        GlucoseComplicationEntry(
            date: Date(),
            glucose: 120,
            trend: "stable",
            readingDate: Date(),
            lowThreshold: 70,
            highThreshold: 180,
            average: 128,
            tir: 78,
            timeLow: 6,
            timeHigh: 16,
            readingCount: 12,
            pump: PumpComplicationData(
                model: "Tandem Mobi", battery: 62, iob: 1.8, basal: 0.85,
                ciq: "on", ciqMode: nil, lastBolus: 4.5,
                lastBolusAt: Date().addingTimeInterval(-90 * 60),
                uploadDate: Date().addingTimeInterval(-20 * 60))
        )
    }

    func getSnapshot(in context: Context, completion: @escaping (GlucoseComplicationEntry) -> Void) {
        completion(cachedEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<GlucoseComplicationEntry>) -> Void) {
        // Fetch a fresh reading first when the cache is old (see
        // WidgetFreshness) so the face never depends on the watch app or
        // the phone having run recently.
        Task {
            await WidgetFreshness.shared.refreshIfNeeded()
            completion(makeTimeline(for: cachedEntry()))
        }
    }
}

struct ConfigurableGlucoseTimelineProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> GlucoseComplicationEntry {
        GlucoseTimelineProvider().placeholder(in: context)
    }

    func snapshot(for configuration: GlucoseWidgetConfiguration, in context: Context) async -> GlucoseComplicationEntry {
        configured(cachedEntry(), with: configuration)
    }

    func timeline(for configuration: GlucoseWidgetConfiguration, in context: Context) async -> Timeline<GlucoseComplicationEntry> {
        await WidgetFreshness.shared.refreshIfNeeded()
        return makeTimeline(for: configured(cachedEntry(), with: configuration))
    }

    func recommendations() -> [AppIntentRecommendation<GlucoseWidgetConfiguration>] {
        [AppIntentRecommendation(intent: GlucoseWidgetConfiguration(), description: "Number, trend and color of your choice")]
    }

    private func configured(
        _ entry: GlucoseComplicationEntry,
        with configuration: GlucoseWidgetConfiguration
    ) -> GlucoseComplicationEntry {
        var copy = entry
        copy.configStyle = configuration.style
        copy.configTheme = configuration.theme
        return copy
    }
}

// MARK: - Units

/// mg/dL or mmol/L, as chosen on the phone and stored in the App Group.
/// Readings stay mg/dL everywhere; only what is drawn is converted.
private var isMmol: Bool { sharedDefaults.string(forKey: "complication_unit") == "mmol" }
private var unitLabel: String { isMmol ? "mmol/L" : "mg/dL" }
private func gl(_ mgdl: Int) -> String {
    isMmol ? String(format: "%.1f", (Double(mgdl) / 18.0182 * 10).rounded() / 10) : String(mgdl)
}


// MARK: - Accessibility

private var unitWords: String { isMmol ? "millimoles per liter" : "milligrams per deciliter" }

private func spokenTrend(_ trend: String) -> String? {
    switch trend.lowercased() {
    case "rising", "risingfast", "rising_fast": return "rising fast"
    case "risingslightly", "rising_slightly": return "rising"
    case "falling", "fallingfast", "falling_fast": return "falling fast"
    case "fallingslightly", "falling_slightly": return "falling"
    case "stable", "flat": return "steady"
    default: return nil
    }
}

/// One sentence VoiceOver reads for a complication, whatever its layout.
private func spokenSummary(_ entry: GlucoseComplicationEntry, extra: String? = nil) -> String {
    guard let glucose = entry.glucose else { return "LinkLoop glucose, no data" }
    var parts = ["Glucose \(gl(glucose)) \(unitWords)"]
    if let trend = spokenTrend(entry.trend) { parts.append(trend) }
    parts.append(rangeLabel(entry).lowercased())
    let minutes = minutesAgo(entry.readingDate, at: entry.date)
    parts.append(minutes < 1 ? "just now" : "\(minutes) minutes ago")
    if isStale(entry) { parts.append("reading is old") }
    if let extra = extra { parts.append(extra) }
    if let iob = entry.pump?.iob { parts.append("insulin on board \(fmtUnits(iob)) units") }
    return parts.joined(separator: ", ")
}

extension View {
    fileprivate func complicationAccessibility(_ entry: GlucoseComplicationEntry, extra: String? = nil) -> some View {
        accessibilityElement(children: .ignore)
            .accessibilityLabel(spokenSummary(entry, extra: extra))
    }
}

// MARK: - Helpers

private let brandBlue = Color(red: 0.29, green: 0.49, blue: 1.0)

private func glucoseColor(_ value: Int, low: Int, high: Int) -> Color {
    if value < low { return .red }
    if value > high { return .orange }
    return .green
}

private func vividColor(_ value: Int, low: Int, high: Int) -> Color {
    if value < 54 { return Color(red: 0.85, green: 0.0, blue: 0.25) }
    if value < low { return Color(red: 1.0, green: 0.23, blue: 0.19) }
    if value > 250 { return Color(red: 1.0, green: 0.58, blue: 0.0) }
    if value > high { return Color(red: 1.0, green: 0.78, blue: 0.0) }
    return Color(red: 0.0, green: 0.85, blue: 0.4)
}

private func themedColor(_ value: Int, low: Int, high: Int, theme: GlucoseColorTheme) -> Color {
    switch theme {
    case .clinical: return glucoseColor(value, low: low, high: high)
    case .brand: return brandBlue
    case .monochrome: return .white
    case .vivid: return vividColor(value, low: low, high: high)
    }
}

private func trendArrow(_ trend: String) -> String {
    switch trend.lowercased() {
    case "rising", "risingfast", "rising_fast": return "↑"
    case "risingslightly", "rising_slightly": return "↗"
    case "falling", "fallingfast", "falling_fast": return "↓"
    case "fallingslightly", "falling_slightly": return "↘"
    case "stable", "flat": return "→"
    default: return ""
    }
}

private func minutesAgo(_ date: Date?, at entryDate: Date) -> Int {
    // Compute against the ENTRY date, not Date(): WidgetKit pre-renders all
    // timeline entries at creation time, so Date() would freeze the counter.
    guard let date = date else { return 0 }
    return max(0, Int(entryDate.timeIntervalSince(date) / 60))
}

/// A reading older than 10 minutes is "stale" — views dim it so an old value
/// never masquerades as current.
private func isStale(_ entry: GlucoseComplicationEntry) -> Bool {
    guard let readingDate = entry.readingDate else { return true }
    return entry.date.timeIntervalSince(readingDate) > 10 * 60
}

/// Gauge gradient with stops placed at the user's low/high thresholds on a
/// fixed 40–300 mg/dL scale: red below low, green in range, orange above high.
private func gaugeGradient(low: Int, high: Int) -> Gradient {
    let minG = 40.0, maxG = 300.0
    let lowPos = min(max((Double(low) - minG) / (maxG - minG), 0.05), 0.9)
    let highPos = min(max((Double(high) - minG) / (maxG - minG), lowPos + 0.05), 0.95)
    return Gradient(stops: [
        .init(color: .red, location: 0.0),
        .init(color: .red, location: lowPos - 0.02),
        .init(color: .green, location: lowPos + 0.02),
        .init(color: .green, location: highPos - 0.02),
        .init(color: .orange, location: highPos + 0.02),
        .init(color: .orange, location: 1.0),
    ])
}

private func themeGradient(low: Int, high: Int, theme: GlucoseColorTheme) -> Gradient {
    switch theme {
    case .clinical, .vivid:
        return gaugeGradient(low: low, high: high)
    case .brand:
        return Gradient(colors: [brandBlue.opacity(0.35), brandBlue])
    case .monochrome:
        return Gradient(colors: [.gray, .white])
    }
}

/// Change (mg/dL) versus the reading closest to `minutes` before the latest.
private func delta(_ entry: GlucoseComplicationEntry, minutes: Int) -> Int? {
    guard let glucose = entry.glucose, entry.recent.count >= 2 else { return nil }
    let latest = entry.readingDate?.timeIntervalSince1970 ?? entry.recent.last?.t ?? 0
    let cutoff = latest - Double(minutes * 60)
    guard let past = entry.recent.last(where: { $0.t <= cutoff }) else { return nil }
    return glucose - past.v
}

private func rangeLabel(_ entry: GlucoseComplicationEntry) -> String {
    guard let glucose = entry.glucose else { return "" }
    if glucose < 54 { return "VERY LOW" }
    if glucose < entry.lowThreshold { return "LOW" }
    if glucose > 250 { return "VERY HIGH" }
    if glucose > entry.highThreshold { return "HIGH" }
    return "IN RANGE"
}

private func tbarColor(_ percent: Int) -> Color {
    if percent >= 70 { return .green }
    if percent >= 50 { return .yellow }
    return .orange
}

private func sparkColor(_ entry: GlucoseComplicationEntry) -> Color {
    entry.glucose.map { glucoseColor($0, low: entry.lowThreshold, high: entry.highThreshold) } ?? .gray
}

// MARK: - Circular: gauge + number (kind: GlucoseCircular)

struct GlucoseCircularComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            let arrow = trendArrow(entry.trend)
            let gaugeValue = min(max(Double(glucose), 40), 300)
            Gauge(value: gaugeValue, in: 40...300) {
                Text(isMmol ? "mmol" : "mg/dL")
            } currentValueLabel: {
                VStack(spacing: -2) {
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 20, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                    if !arrow.isEmpty {
                        Text(arrow)
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(color)
                    }
                }
            }
            .gaugeStyle(.accessoryCircular)
            .tint(stale
                ? Gradient(colors: [.gray])
                : gaugeGradient(low: entry.lowThreshold, high: entry.highThreshold))
            .opacity(stale ? 0.6 : 1.0)
            .accessibilityLabel("Glucose \(gl(glucose)) \(unitWords), \(rangeLabel(entry))")
        } else {
            Text("--")
                .font(.system(size: 22, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

// MARK: - Circular: big number only (kind: GlucoseBig)

struct GlucoseBigComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            VStack(spacing: -4) {
                Text("\(gl(glucose))").widgetAccentable()
                    .font(.system(size: 26, weight: .black, design: .rounded))
                    .foregroundColor(color)
                    .minimumScaleFactor(0.4)
                    .lineLimit(1)
                if !trendArrow(entry.trend).isEmpty {
                    Text(trendArrow(entry.trend))
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(color)
                }
            }
            .opacity(stale ? 0.6 : 1.0)
        } else {
            Text("--")
                .font(.system(size: 24, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

// MARK: - Circular: trend arrow first (kind: GlucoseTrend)

struct GlucoseTrendComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        let stale = isStale(entry)
        let color = stale ? Color.gray : sparkColor(entry)
        let arrow = trendArrow(entry.trend)
        VStack(spacing: -2) {
            Text(arrow.isEmpty ? "→" : arrow)
                .font(.system(size: 26, weight: .black, design: .rounded))
                .foregroundColor(color)
                .minimumScaleFactor(0.5)
            if let glucose = entry.glucose {
                Text("\(gl(glucose))").widgetAccentable()
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .foregroundColor(color.opacity(0.9))
                    .minimumScaleFactor(0.5)
            }
        }
        .opacity(stale ? 0.6 : 1.0)
    }
}

// MARK: - Circular: range badge (kind: GlucoseRange)

struct GlucoseRangeComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            Gauge(value: min(max(Double(glucose), 40), 300), in: 40...300) {
                EmptyView()
            } currentValueLabel: {
                Text("\(gl(glucose))").widgetAccentable()
                    .font(.system(size: 21, weight: .black, design: .rounded))
                    .foregroundColor(color)
                    .minimumScaleFactor(0.4)
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(stale ? Color.gray : color)
            .opacity(stale ? 0.6 : 1.0)
            .widgetLabel {
                Text("\(rangeLabel(entry)) · \(gl(glucose))")
                    .foregroundColor(color)
            }
        } else {
            Text("--")
                .font(.system(size: 22, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

// MARK: - Circular: mini sparkline ring (kind: GlucoseSpark)

struct GlucoseSparkComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose, entry.recent.count >= 2 {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            ZStack {
                SparkRing(
                    points: entry.recent,
                    low: entry.lowThreshold,
                    high: entry.highThreshold,
                    color: color
                )
                VStack(spacing: -3) {
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 18, weight: .black, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.4)
                    if !trendArrow(entry.trend).isEmpty {
                        Text(trendArrow(entry.trend))
                            .font(.system(size: 9, weight: .bold))
                            .foregroundColor(color)
                    }
                }
            }
            .opacity(stale ? 0.6 : 1.0)
        } else {
            GlucoseBigComplication(entry: entry)
        }
    }
}

struct SparkRing: View {
    let points: [SparkPoint]
    let low: Int
    let high: Int
    let color: Color

    var body: some View {
        GeometryReader { geo in
            let size = min(geo.size.width, geo.size.height)
            let values = points.map { $0.v }
            let minVal = Double(max((values.min() ?? 40) - 20, 30))
            let maxVal = Double(min((values.max() ?? 300) + 20, 420))
            let range = max(maxVal - minVal, 1)
            let minT = points.first?.t ?? 0
            let maxT = points.last?.t ?? 1
            let tRange = max(maxT - minT, 1)
            let inset: CGFloat = size * 0.14

            let pos: (SparkPoint) -> CGPoint = { p in
                let x = CGFloat((p.t - minT) / tRange)
                let y = CGFloat((Double(p.v) - minVal) / range)
                // Sweep the ring clockwise, starting at the top.
                let angle = Angle(degrees: -90 + 360 * Double(x))
                let radius = (size / 2) - inset - (y * (size * 0.16))
                return CGPoint(
                    x: size / 2 + CGFloat(cos(angle.radians)) * radius,
                    y: size / 2 + CGFloat(sin(angle.radians)) * radius
                )
            }

            ZStack {
                Circle()
                    .stroke(Color.white.opacity(0.12), lineWidth: 2)
                Path { path in
                    for (i, p) in points.enumerated() {
                        let pt = pos(p)
                        if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
                    }
                }
                .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                if let last = points.last {
                    Circle()
                        .fill(color)
                        .frame(width: 3.5, height: 3.5)
                        .position(pos(last))
                }
            }
            .frame(width: size, height: size)
        }
    }
}

// MARK: - Circular: 24-hour average (kind: GlucoseTIR; the kind id is kept so placed complications survive)

struct GlucoseTIRComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let avg = entry.average {
            let color = glucoseColor(avg, low: entry.lowThreshold, high: entry.highThreshold)
            Gauge(value: min(max(Double(avg), 40), 300), in: 40...300) {
                Text("AVG")
            } currentValueLabel: {
                Text("\(gl(avg))")
                    .font(.system(size: 17, weight: .black, design: .rounded))
                    .foregroundColor(color)
                    .minimumScaleFactor(0.4)
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(color)
            .widgetLabel {
                Text("24h average \(gl(avg))")
                    .foregroundColor(color)
            }
            .accessibilityLabel("24 hour average \(gl(avg)) \(unitWords)")
        } else {
            Gauge(value: 0, in: 0...1) { Text("AVG") } currentValueLabel: { Text("--").foregroundColor(.gray) }
                .gaugeStyle(.accessoryCircularCapacity)
        }
    }
}

// MARK: - Corner: number with gauge label (kind: GlucoseCorner)

struct GlucoseCornerComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            let arrow = trendArrow(entry.trend)
            Text("\(gl(glucose))\(arrow)")
                .font(.system(size: 20, weight: .heavy, design: .rounded))
                .foregroundColor(color)
                .opacity(stale ? 0.6 : 1.0)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .widgetLabel {
                    Gauge(value: min(max(Double(glucose), 40), 300), in: 40...300) {
                        EmptyView()
                    }
                    .tint(stale
                        ? Gradient(colors: [.gray])
                        : gaugeGradient(low: entry.lowThreshold, high: entry.highThreshold))
                }
        } else {
            Text("--")
                .font(.system(size: 20, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

// MARK: - Rectangular: detail (kind: GlucoseRectangular)

struct GlucoseRectangularComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            let arrow = trendArrow(entry.trend)
            HStack(spacing: 4) {
                Text("\(gl(glucose))").widgetAccentable()
                    .font(.system(size: 28, weight: .heavy, design: .rounded))
                    .foregroundColor(color)
                    .opacity(stale ? 0.6 : 1.0)
                    .minimumScaleFactor(0.6)

                VStack(alignment: .leading, spacing: 1) {
                    if !arrow.isEmpty {
                        Text(arrow)
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(color)
                    }
                    if let readingDate = entry.readingDate {
                        Text(readingDate, style: .relative)
                            .font(.system(size: 11, weight: .medium, design: .rounded))
                            .foregroundColor(stale ? .orange : .gray)
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                    }
                }

                Spacer()

                let range = glucose < entry.lowThreshold ? "LOW" : (glucose > entry.highThreshold ? "HIGH" : "")
                if !range.isEmpty {
                    Text(range)
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .foregroundColor(color)
                }
            }
        } else {
            HStack {
                Text("--")
                    .font(.system(size: 28, weight: .heavy, design: .rounded))
                    .foregroundColor(.gray)
                Spacer()
                Text("No data")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.gray)
            }
        }
    }
}

// MARK: - Rectangular: graph (kind: GlucoseGraph)

struct GlucoseGraphComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose, entry.recent.count >= 2 {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            HStack(spacing: 6) {
                ComplicationSparkline(
                    points: entry.recent,
                    low: entry.lowThreshold,
                    high: entry.highThreshold
                )
                .opacity(stale ? 0.5 : 1.0)

                VStack(alignment: .trailing, spacing: 0) {
                    Text("\(gl(glucose))\(trendArrow(entry.trend))")
                        .font(.system(size: 20, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    if let readingDate = entry.readingDate {
                        Text(readingDate, style: .relative)
                            .font(.system(size: 10, weight: .medium, design: .rounded))
                            .foregroundColor(stale ? .orange : .gray)
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                    }
                }
                .frame(width: 52)
            }
        } else if entry.glucose != nil {
            GlucoseRectangularComplication(entry: entry)
        } else {
            HStack {
                Text("--")
                    .font(.system(size: 28, weight: .heavy, design: .rounded))
                    .foregroundColor(.gray)
                Spacer()
                Text("No data")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.gray)
            }
        }
    }
}

/// The rectangular complication's glucose trace.
///
/// The old version stretched the cached points across whatever span they
/// happened to cover (first point at the left edge, last at the right) and
/// joined every pair with one straight line. When sync had been broken and
/// only two or three points were cached — spread over hours — the "graph"
/// collapsed into two long straight segments that looked nothing like a
/// glucose curve, and a multi-hour data hole was drawn as if readings had
/// existed all along.
///
/// This version plots a fixed 3-hour window ending at the newest reading,
/// breaks the line across gaps longer than two missed readings (12 min),
/// and colors every point and segment by that point's zone — red low,
/// green in range, orange high — the way the phone graph does. The scale
/// always contains the full target band so a small move can never fill
/// the whole height and masquerade as a cliff.
struct ComplicationSparkline: View {
    let points: [SparkPoint]
    let low: Int
    let high: Int

    /// Two missed Dexcom cycles: beyond this, drawing a connecting line
    /// would invent data.
    private static let gapBreak: TimeInterval = 12 * 60
    private static let window: TimeInterval = 3 * 60 * 60

    /// Vertical domain for the trace: the data plus the FULL target band,
    /// padded, with a 120 mg/dL minimum span. (A plain function, not view
    /// code, so it may adjust the values before returning them.)
    private static func domain(values: [Int], low: Int, high: Int) -> (min: Double, max: Double) {
        var minVal = min(Double(values.min() ?? low), Double(low)) - 10
        var maxVal = max(Double(values.max() ?? high), Double(high)) + 10
        if maxVal - minVal < 120 {
            let mid = (maxVal + minVal) / 2
            minVal = mid - 60
            maxVal = mid + 60
        }
        return (max(minVal, 30), min(maxVal, 420))
    }

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height

            // Fixed 3h window ending at the newest reading; older cached
            // points (the cache can span a long sync outage) are not drawn.
            let endT = points.last?.t ?? 0
            let startT = endT - Self.window
            let visible = points.filter { $0.t >= startT }

            let d = Self.domain(values: visible.map { $0.v }, low: low, high: high)
            let minVal = d.min
            let maxVal = d.max
            let range = max(maxVal - minVal, 1)

            let pos: (SparkPoint) -> CGPoint = { p in
                CGPoint(
                    x: w * CGFloat((p.t - startT) / Self.window),
                    y: h * (1 - CGFloat((Double(p.v) - minVal) / range))
                )
            }
            let yFor: (Int) -> CGFloat = { v in
                h * (1 - CGFloat((Double(v) - minVal) / range))
            }

            ZStack {
                // Target-range band.
                let bandTop = max(yFor(high), 0)
                let bandBottom = min(yFor(low), h)
                Rectangle()
                    .fill(Color.green.opacity(0.15))
                    .frame(width: w, height: max(0, bandBottom - bandTop))
                    .position(x: w / 2, y: (bandTop + bandBottom) / 2)

                // One segment per pair of readings, colored by the zone of
                // the reading it leads to; a gap over 12 minutes breaks the
                // line instead of faking a slope across missing data.
                ForEach(Array(zip(visible, visible.dropFirst()).enumerated()), id: \.offset) { _, pair in
                    if pair.1.t - pair.0.t <= Self.gapBreak {
                        Path { path in
                            path.move(to: pos(pair.0))
                            path.addLine(to: pos(pair.1))
                        }
                        .stroke(
                            glucoseColor(pair.1.v, low: low, high: high),
                            style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)
                        )
                    }
                }

                // A dot at every reading, zone-colored like the phone graph.
                ForEach(Array(visible.enumerated()), id: \.offset) { _, p in
                    Circle()
                        .fill(glucoseColor(p.v, low: low, high: high))
                        .frame(width: 3, height: 3)
                        .position(pos(p))
                }

                // The newest reading gets the marker.
                if let last = visible.last {
                    Circle()
                        .fill(glucoseColor(last.v, low: low, high: high))
                        .frame(width: 6, height: 6)
                        .overlay(Circle().stroke(Color.white, lineWidth: 1.2))
                        .position(pos(last))
                }
            }
        }
    }
}

// MARK: - Rectangular: change vs 15 minutes ago (kind: GlucoseDelta)

struct GlucoseDeltaComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            let change = delta(entry, minutes: 15)
            HStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 0) {
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 28, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.6)
                    if let change = change {
                        HStack(spacing: 2) {
                            Image(systemName: change > 0 ? "arrow.up" : (change < 0 ? "arrow.down" : "minus"))
                                .font(.system(size: 9, weight: .bold))
                            Text("\(gl(abs(change))) \(unitLabel) · 15m")
                                .font(.system(size: 10, weight: .semibold, design: .rounded))
                        }
                        .foregroundColor(stale ? .gray : color.opacity(0.85))
                    } else if let readingDate = entry.readingDate {
                        Text(readingDate, style: .relative)
                            .font(.system(size: 10, weight: .medium, design: .rounded))
                            .foregroundColor(.gray)
                    }
                }
                Spacer()
                Text(trendArrow(entry.trend).isEmpty ? "→" : trendArrow(entry.trend))
                    .font(.system(size: 22, weight: .black, design: .rounded))
                    .foregroundColor(color)
            }
            .opacity(stale ? 0.7 : 1.0)
        } else {
            HStack {
                Text("--")
                    .font(.system(size: 28, weight: .heavy, design: .rounded))
                    .foregroundColor(.gray)
                Spacer()
                Text("No data")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.gray)
            }
        }
    }
}

// MARK: - Rectangular: summary stats (kind: GlucoseStats)

struct GlucoseStatsComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                if let glucose = entry.glucose {
                    let color = isStale(entry)
                        ? Color.gray
                        : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 22, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                }
                Text(entry.trend.isEmpty ? "" : trendArrow(entry.trend))
                    .font(.system(size: 12, weight: .bold))
                    .foregroundColor(isStale(entry) ? .gray : sparkColor(entry))
                Spacer()
                Text(entry.average.map { "AVG \($0)" } ?? "AVG --")
                    .font(.system(size: 12, weight: .bold, design: .rounded))
                    .foregroundColor(.white)
            }
            Text(summaryLine)
                .font(.system(size: 10, weight: .medium, design: .rounded))
                .foregroundColor(.gray)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
    }

    private var summaryLine: String {
        entry.readingCount > 0 ? "24h average · \(entry.readingCount) readings" : "24h average"
    }
}

// MARK: - Rectangular: 24-hour average (kind: GlucoseTIRBar; the kind id is kept so placed complications survive)

struct GlucoseTIRBarComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let avg = entry.average {
            let color = glucoseColor(avg, low: entry.lowThreshold, high: entry.highThreshold)
            let f = CGFloat((min(max(Double(avg), 40), 300) - 40) / 260)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text("24H AVERAGE")
                        .font(.system(size: 8, weight: .bold, design: .rounded))
                        .foregroundColor(.gray)
                    Spacer()
                    Text("\(gl(avg))")
                        .font(.system(size: 17, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                }
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.12))
                        Capsule().fill(color).frame(width: max(2, geo.size.width * f))
                    }
                }
                .frame(height: 6)
                if entry.readingCount > 0 {
                    Text("\(entry.readingCount) readings")
                        .font(.system(size: 8, weight: .semibold, design: .rounded))
                        .foregroundColor(.gray)
                }
            }
        } else {
            Text("24h average unavailable").font(.system(size: 11)).foregroundColor(.gray)
        }
    }
}

// MARK: - Rectangular: compact one-liner (kind: GlucoseCompact)

struct GlucoseCompactComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            HStack(spacing: 4) {
                Text("\(gl(glucose))").widgetAccentable()
                    .font(.system(size: 24, weight: .black, design: .rounded))
                    .foregroundColor(color)
                Text(trendArrow(entry.trend))
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(color)
                Text(unitLabel)
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundColor(.gray)
                Spacer()
                if let readingDate = entry.readingDate {
                    Text(readingDate, style: .relative)
                        .font(.system(size: 10, weight: .medium, design: .rounded))
                        .foregroundColor(stale ? .orange : .gray)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                }
            }
            .opacity(stale ? 0.7 : 1.0)
        } else {
            Text("-- \(unitLabel)")
                .font(.system(size: 18, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

// MARK: - Inline complications

struct GlucoseInlineComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let arrow = trendArrow(entry.trend)
            let mins = minutesAgo(entry.readingDate, at: entry.date)
            let staleMark = isStale(entry) ? " ⚠︎" : ""
            let timeStr = mins < 1 ? "now" : "\(mins)m"
            Text("\(gl(glucose))\(arrow) \(unitLabel) · \(timeStr)\(staleMark)")
        } else {
            Text("-- \(unitLabel)")
        }
    }
}

struct GlucoseInlineTrendComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            Text("\(gl(glucose)) \(trendArrow(entry.trend).isEmpty ? "→" : trendArrow(entry.trend)) \(rangeLabel(entry))")
        } else {
            Text("LinkLoop · no data")
        }
    }
}

struct GlucoseInlineTIRComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let avg = entry.average {
            Text("AVG \(gl(avg)) · 24h")
        } else {
            Text("AVG --")
        }
    }
}

// MARK: - Pump (Tandem) complications

/// One decimal, trimmed: 1.78 -> "1.8", 3.0 -> "3".
private func fmtUnits(_ v: Double) -> String { trimmedNumber(v, 1) }
/// Two decimals, trimmed: 0.85 -> "0.85", 1.0 -> "1".
private func fmtRate(_ v: Double) -> String { trimmedNumber(v, 2) }

private func trimmedNumber(_ v: Double, _ dp: Int) -> String {
    var s = String(format: "%.\(dp)f", v)
    if s.contains(".") {
        while s.hasSuffix("0") { s.removeLast() }
        if s.hasSuffix(".") { s.removeLast() }
    }
    return s == "-0" ? "0" : s
}

/// "IOB 1.8u · 0.85/h · 62%", skipping values the pump has not reported.
private func pumpSummary(_ pump: PumpComplicationData) -> String {
    var parts: [String] = []
    if let iob = pump.iob { parts.append("IOB \(fmtUnits(iob))u") }
    if let basal = pump.basal { parts.append("\(fmtRate(basal))/h") }
    if let battery = pump.battery { parts.append("\(battery)%") }
    return parts.isEmpty ? "No pump data" : parts.joined(separator: " · ")
}

private func batteryColor(_ percent: Int?) -> Color {
    guard let p = percent else { return .gray }
    if p <= 20 { return .red }
    if p <= 40 { return .orange }
    return .green
}

// Rectangular: glucose, mini graph, then IOB and basal (kind: PumpGlucose)

/// "59m" / "2h": age of the pump's last upload, for the dimmed state.
private func shortAge(_ date: Date?, at now: Date) -> String {
    guard let date = date else { return "?" }
    let mins = max(0, Int(now.timeIntervalSince(date) / 60))
    return mins < 60 ? "\(mins)m" : "\(mins / 60)h"
}

struct PumpGlucoseComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        let stale = isStale(entry)
        let color: Color = {
            guard let glucose = entry.glucose, !stale else { return .gray }
            return glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
        }()
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(entry.glucose.map { gl($0) } ?? "--")
                        .font(.system(size: 30, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    if entry.glucose != nil {
                        // A stale reading shows its age instead of a trend arrow.
                        Text(stale ? shortAge(entry.readingDate, at: entry.date) : trendArrow(entry.trend))
                            .font(.system(size: stale ? 12 : 14, weight: .bold, design: .rounded))
                            .foregroundColor(stale ? .orange : color)
                    }
                }
                if entry.recent.count >= 2 {
                    ComplicationSparkline(points: entry.recent, low: entry.lowThreshold, high: entry.highThreshold)
                        .frame(maxWidth: .infinity)
                        .frame(height: 30)
                        .opacity(stale ? 0.5 : 1)
                } else {
                    Spacer(minLength: 0)
                }
            }
            .opacity(stale ? 0.7 : 1.0)
            if let pump = entry.pump {
                let pumpStale = pump.isStale(at: entry.date)
                HStack(spacing: 3) {
                    Image(systemName: "cross.vial.fill").font(.system(size: 9))
                    Text(pumpLine(pump, stale: pumpStale))
                        .font(.system(size: 11, weight: .semibold, design: .rounded))
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                }
                .foregroundColor(pumpStale ? .gray : .white)
            } else {
                Text("Pump not synced")
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundColor(.gray)
            }
        }
    }

    /// "IOB 0.3u · 0.63/h", plus the upload age once the numbers are old.
    private func pumpLine(_ pump: PumpComplicationData, stale: Bool) -> String {
        var parts: [String] = []
        if let iob = pump.iob { parts.append("IOB \(fmtUnits(iob))u") }
        if let basal = pump.basal { parts.append("\(fmtRate(basal))/h") }
        if parts.isEmpty { return "No pump data" }
        if stale { parts.append("\(shortAge(pump.uploadDate, at: entry.date)) old") }
        return parts.joined(separator: " · ")
    }
}

// Rectangular: pump only (kind: PumpDetail)

struct PumpDetailComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let pump = entry.pump {
            let stale = pump.isStale(at: entry.date)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "cross.vial.fill").font(.system(size: 10))
                    Text(pump.model ?? "Pump")
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .lineLimit(1)
                    Spacer()
                    if pump.ciq == "on" {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(.green)
                    }
                    if let uploadDate = pump.uploadDate {
                        Text("Upload \(shortAge(uploadDate, at: entry.date))")
                            .font(.system(size: 10, weight: .medium, design: .rounded))
                            .foregroundColor(stale ? .orange : .gray)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                    }
                }
                HStack(spacing: 0) {
                    pumpStat(pump.iob.map { "\(fmtUnits($0))u" }, "IOB", .white)
                    pumpStat(pump.basal.map { "\(fmtRate($0))" }, "U/HR", .white)
                    pumpStat(pump.battery.map { "\($0)%" }, "BATT", batteryColor(pump.battery))
                }
            }
            .opacity(stale ? 0.7 : 1.0)
        } else {
            HStack {
                Image(systemName: "cross.vial.fill").foregroundColor(.gray)
                Text("Pump not synced")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.gray)
                Spacer()
            }
        }
    }

    private func pumpStat(_ value: String?, _ label: String, _ color: Color) -> some View {
        VStack(spacing: 0) {
            Text(value ?? "--")
                .font(.system(size: 19, weight: .heavy, design: .rounded))
                .foregroundColor(value == nil ? .gray : color)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            Text(label)
                .font(.system(size: 8, weight: .bold))
                .foregroundColor(.gray)
        }
        .frame(maxWidth: .infinity)
    }
}

// Circular: insulin on board, battery as the ring (kind: PumpCircular)

struct PumpCircularComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let pump = entry.pump {
            let stale = pump.isStale(at: entry.date)
            Gauge(value: Double(min(max(pump.battery ?? 0, 0), 100)), in: 0...100) {
                EmptyView()
            } currentValueLabel: {
                VStack(spacing: -2) {
                    Text(pump.iob.map { fmtUnits($0) } ?? "--")
                        .font(.system(size: 19, weight: .black, design: .rounded))
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                    Text(stale ? shortAge(pump.uploadDate, at: entry.date) : "IOB")
                        .font(.system(size: 8, weight: .bold))
                }
                .foregroundColor(stale ? .gray : .white)
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(stale ? Color.gray : batteryColor(pump.battery))
            .opacity(stale ? 0.6 : 1.0)
        } else {
            VStack(spacing: 0) {
                Image(systemName: "cross.vial.fill").foregroundColor(.gray)
                Text("--")
                    .font(.system(size: 14, weight: .heavy, design: .rounded))
                    .foregroundColor(.gray)
            }
        }
    }
}

// Corner: pump IOB with the battery as the curved gauge (kind: PumpCornerIOB)

struct PumpCornerIOBComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let pump = entry.pump, let iob = pump.iob {
            let stale = pump.isStale(at: entry.date)
            Text("\(fmtUnits(iob))u")
                .font(.system(size: 20, weight: .heavy, design: .rounded))
                .foregroundColor(stale ? .gray : .white)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .widgetLabel {
                    if let battery = pump.battery {
                        Gauge(value: Double(min(max(battery, 0), 100)), in: 0...100) { EmptyView() }
                            .tint(stale ? Gradient(colors: [.gray]) : Gradient(colors: [batteryColor(battery)]))
                    } else {
                        Text(stale ? "\(shortAge(pump.uploadDate, at: entry.date)) old" : "IOB")
                    }
                }
        } else {
            Text("--").font(.system(size: 20, weight: .heavy, design: .rounded)).foregroundColor(.gray)
        }
    }
}

// Corner: pump battery percent with its level as the curved gauge (kind: PumpCornerBattery)

struct PumpCornerBatteryComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let pump = entry.pump, let battery = pump.battery {
            let stale = pump.isStale(at: entry.date)
            Text("\(battery)%")
                .font(.system(size: 18, weight: .heavy, design: .rounded))
                .foregroundColor(stale ? .gray : batteryColor(battery))
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .widgetLabel {
                    Gauge(value: Double(min(max(battery, 0), 100)), in: 0...100) { EmptyView() }
                        .tint(stale ? Gradient(colors: [.gray]) : Gradient(colors: [batteryColor(battery)]))
                }
        } else {
            Text("--").font(.system(size: 18, weight: .heavy, design: .rounded)).foregroundColor(.gray)
        }
    }
}

// Inline: glucose + pump (kind: PumpInline)

struct PumpInlineComplication: View {
    let entry: GlucoseComplicationEntry

    /// Inline space is ~16 characters: glucose + IOB only. A stale glucose
    /// shows its age instead of the trend arrow, an old upload shows its age.
    var body: some View {
        let glucose: String = {
            guard let value = entry.glucose else { return "--" }
            return isStale(entry) ? "\(gl(value)) \(shortAge(entry.readingDate, at: entry.date))" : "\(gl(value))\(trendArrow(entry.trend))"
        }()
        if let pump = entry.pump {
            let iob = pump.iob.map { "IOB \(fmtUnits($0))u" } ?? "Pump"
            let age = pump.isStale(at: entry.date) ? " \(shortAge(pump.uploadDate, at: entry.date))" : ""
            Text("\(glucose) · \(iob)\(age)")
        } else {
            Text("\(glucose) · no pump")
        }
    }
}

// MARK: - Configurable complication (kind: GlucoseConfigurable)

struct GlucoseConfigurableComplication: View {
    let entry: GlucoseComplicationEntry
    @Environment(\.widgetFamily) private var family

    private var style: GlucoseDisplayStyle { entry.configStyle }
    private var theme: GlucoseColorTheme { entry.configTheme }

    private var color: Color {
        guard let glucose = entry.glucose else { return .gray }
        return isStale(entry) ? .gray : themedColor(glucose, low: entry.lowThreshold, high: entry.highThreshold, theme: theme)
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            inlineContent
                .widgetURL(URL(string: "linkloop://glucose/check"))
        case .accessoryCircular, .accessoryCorner:
            circularContent
                .widgetURL(URL(string: "linkloop://glucose/check"))
        default:
            rectangularContent
                .widgetURL(URL(string: "linkloop://glucose/check"))
        }
    }

    // MARK: Inline

    @ViewBuilder
    private var inlineContent: some View {
        switch style {
        case .glucosePump:
            PumpInlineComplication(entry: entry)
        case .tir, .stats:
            GlucoseInlineTIRComplication(entry: entry)
        case .graph, .delta:
            GlucoseInlineComplication(entry: entry)
        default:
            GlucoseInlineTrendComplication(entry: entry)
        }
    }

    // MARK: Circular / corner

    @ViewBuilder
    private var circularContent: some View {
        if style == .glucosePump {
            PumpCircularComplication(entry: entry)
        } else if style == .tir || style == .stats {
            GlucoseTIRComplication(entry: entry)
        } else if style == .graph {
            GlucoseSparkComplication(entry: entry)
        } else if let glucose = entry.glucose {
            Gauge(value: min(max(Double(glucose), 40), 300), in: 40...300) {
                EmptyView()
            } currentValueLabel: {
                VStack(spacing: -2) {
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 21, weight: .black, design: .rounded))
                        .foregroundColor(isStale(entry) ? .gray : color)
                        .minimumScaleFactor(0.4)
                        .lineLimit(1)
                    if style != .value, !trendArrow(entry.trend).isEmpty {
                        Text(trendArrow(entry.trend))
                            .font(.system(size: 9, weight: .bold))
                            .foregroundColor(color)
                    }
                }
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(isStale(entry) ? Color.gray : color)
            .opacity(isStale(entry) ? 0.6 : 1.0)
        } else {
            Text("--")
                .font(.system(size: 22, weight: .heavy, design: .rounded))
                .foregroundColor(.gray)
        }
    }

    // MARK: Rectangular

    @ViewBuilder
    private var rectangularContent: some View {
        switch style {
        case .glucosePump:
            PumpGlucoseComplication(entry: entry)
        case .graph:
            GlucoseGraphComplication(entry: entry)
        case .tir:
            GlucoseTIRBarComplication(entry: entry)
        case .stats:
            GlucoseStatsComplication(entry: entry)
        case .delta:
            deltaRect
        default:
            valueRect
        }
    }

    private var valueRect: some View {
        HStack(spacing: 5) {
            Text(gl(entry.glucose ?? 0)).widgetAccentable()
                .font(.system(size: 28, weight: .heavy, design: .rounded))
                .foregroundColor(color)
                .minimumScaleFactor(0.6)
            VStack(alignment: .leading, spacing: 1) {
                if style != .value, !trendArrow(entry.trend).isEmpty {
                    Text(trendArrow(entry.trend))
                        .font(.system(size: 15, weight: .bold))
                        .foregroundColor(color)
                }
                if style == .valueTime || style == .valueTrend, let readingDate = entry.readingDate {
                    Text(readingDate, style: .relative)
                        .font(.system(size: 10, weight: .medium, design: .rounded))
                        .foregroundColor(isStale(entry) ? .orange : .gray)
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                } else if style == .valueTIR {
                    Text(entry.average.map { "AVG \($0)" } ?? "AVG --")
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                }
            }
            Spacer()
            if let readingDate = entry.readingDate, style == .valueTIR {
                Text(readingDate, style: .relative)
                    .font(.system(size: 10, weight: .medium, design: .rounded))
                    .foregroundColor(.gray)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
        }
        .opacity(isStale(entry) ? 0.7 : 1.0)
    }

    private var deltaRect: some View {
        let change = delta(entry, minutes: 15)
        return HStack(spacing: 6) {
            VStack(alignment: .leading, spacing: 0) {
                Text(gl(entry.glucose ?? 0)).widgetAccentable()
                    .font(.system(size: 28, weight: .heavy, design: .rounded))
                    .foregroundColor(color)
                    .minimumScaleFactor(0.6)
                if let change = change {
                    HStack(spacing: 2) {
                        Image(systemName: change > 0 ? "arrow.up" : (change < 0 ? "arrow.down" : "minus"))
                            .font(.system(size: 9, weight: .bold))
                        Text("\(gl(abs(change))) \(unitLabel) · 15m")
                            .font(.system(size: 10, weight: .semibold, design: .rounded))
                    }
                    .foregroundColor(color.opacity(0.85))
                }
            }
            Spacer()
            Text(trendArrow(entry.trend).isEmpty ? "→" : trendArrow(entry.trend))
                .font(.system(size: 22, weight: .black, design: .rounded))
                .foregroundColor(color)
        }
        .opacity(isStale(entry) ? 0.7 : 1.0)
    }
}

// MARK: - Widget Definitions

struct GlucoseCircularWidget: Widget {
    let kind = "GlucoseCircular"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseCircularComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose")
        .description("Live glucose number on your watch face")
        .supportedFamilies([.accessoryCircular])
    }
}

struct GlucoseRectangularWidget: Widget {
    let kind = "GlucoseRectangular"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseRectangularComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Detail")
        .description("Glucose number with trend and time")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseGraphWidget: Widget {
    let kind = "GlucoseGraph"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseGraphComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Graph")
        .description("3-hour glucose trend graph")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseInlineWidget: Widget {
    let kind = "GlucoseInline"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseInlineComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Inline")
        .description("Glucose number in a single line")
        .supportedFamilies([.accessoryInline])
    }
}

struct GlucoseBigWidget: Widget {
    let kind = "GlucoseBig"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseBigComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Big")
        .description("Extra-large glucose number, no gauge")
        .supportedFamilies([.accessoryCircular])
    }
}

struct GlucoseTrendWidget: Widget {
    let kind = "GlucoseTrend"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseTrendComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Trend")
        .description("Trend arrow first, number below")
        .supportedFamilies([.accessoryCircular])
    }
}

struct GlucoseRangeWidget: Widget {
    let kind = "GlucoseRange"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseRangeComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Range")
        .description("Filled ring shows how far in range you are")
        .supportedFamilies([.accessoryCircular])
    }
}

struct GlucoseSparkWidget: Widget {
    let kind = "GlucoseSpark"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseSparkComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Spark")
        .description("Mini graph wrapped around the number")
        .supportedFamilies([.accessoryCircular])
    }
}

struct GlucoseTIRWidget: Widget {
    let kind = "GlucoseTIR"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseTIRComplication(entry: entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("24h Average")
        .description("Average glucose over the last 24 hours")
        .supportedFamilies([.accessoryCircular, .accessoryCorner])
    }
}

struct GlucoseCornerWidget: Widget {
    let kind = "GlucoseCorner"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseCornerComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Corner")
        .description("Corner number with a gauge label")
        .supportedFamilies([.accessoryCorner])
    }
}

struct GlucoseDeltaWidget: Widget {
    let kind = "GlucoseDelta"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseDeltaComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Change")
        .description("Current value and change over the last 15 minutes")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseStatsWidget: Widget {
    let kind = "GlucoseStats"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseStatsComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Stats")
        .description("Current value with average, low and high time")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseTIRBarWidget: Widget {
    let kind = "GlucoseTIRBar"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseTIRBarComplication(entry: entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Average Bar")
        .description("24-hour average glucose with a bar")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseCompactWidget: Widget {
    let kind = "GlucoseCompact"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseCompactComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Compact")
        .description("One-line value, trend and time")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseInlineTrendWidget: Widget {
    let kind = "GlucoseInlineTrend"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseInlineTrendComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Inline Trend")
        .description("Value, arrow and range in a single line")
        .supportedFamilies([.accessoryInline])
    }
}

struct GlucoseInlineTIRWidget: Widget {
    let kind = "GlucoseInlineTIR"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseInlineTIRComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("24h Average Inline")
        .description("Average glucose over the last 24 hours in a single line")
        .supportedFamilies([.accessoryInline])
    }
}

struct PumpGlucoseWidget: Widget {
    let kind = "PumpGlucose"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpGlucoseComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose + Pump")
        .description("Glucose, mini graph, Tandem IOB and basal rate")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct PumpDetailWidget: Widget {
    let kind = "PumpDetail"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpDetailComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Pump Detail")
        .description("Tandem IOB, basal rate, battery and last upload")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct PumpCircularWidget: Widget {
    let kind = "PumpCircular"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpCircularComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Pump IOB")
        .description("Insulin on board, with pump battery as the ring")
        .supportedFamilies([.accessoryCircular])
    }
}

struct PumpInlineWidget: Widget {
    let kind = "PumpInline"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpInlineComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose + Pump Inline")
        .description("Glucose, IOB and basal rate in a single line")
        .supportedFamilies([.accessoryInline])
    }
}

struct PumpCornerIOBWidget: Widget {
    let kind = "PumpCornerIOB"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpCornerIOBComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Pump IOB Corner")
        .description("Insulin on board, battery as the curve")
        .supportedFamilies([.accessoryCorner])
    }
}

struct PumpCornerBatteryWidget: Widget {
    let kind = "PumpCornerBattery"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            PumpCornerBatteryComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Pump Battery Corner")
        .description("Pump battery level")
        .supportedFamilies([.accessoryCorner])
    }
}

struct GlucoseConfigurableWidget: Widget {
    let kind = "GlucoseConfigurable"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: GlucoseWidgetConfiguration.self,
            provider: ConfigurableGlucoseTimelineProvider()
        ) { entry in
            GlucoseConfigurableComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Glucose Custom")
        .description("Pick what to show and how to color it")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: - New complications: forecast, range bar, next reading, streak, extremes
//
// All five render from the same cached entry as the rest; none needs extra
// network data.

/// Short-horizon projection from the last ~25 minutes of readings.
private struct GlucoseOutlook {
    let projected: Int
    /// mg/dL per minute (negative = falling).
    let slope: Double
    let minutesToLow: Int?
    let minutesToHigh: Int?
}

private let outlookHorizonMinutes = 30

/// Least-squares trend over the recent readings, extended from the current
/// value. Nil when the reading is stale or there are too few points to trust.
private func outlook(_ entry: GlucoseComplicationEntry) -> GlucoseOutlook? {
    guard let glucose = entry.glucose, !isStale(entry) else { return nil }
    let latest = entry.readingDate?.timeIntervalSince1970 ?? entry.recent.last?.t ?? 0
    let window = entry.recent.filter { $0.t <= latest && latest - $0.t <= 25 * 60 }
    guard window.count >= 3 else { return nil }

    let xs = window.map { ($0.t - latest) / 60 }
    let ys = window.map { Double($0.v) }
    let n = Double(window.count)
    let sx = xs.reduce(0, +)
    let sy = ys.reduce(0, +)
    let sxx = xs.reduce(0) { $0 + $1 * $1 }
    let sxy = zip(xs, ys).reduce(0) { $0 + $1.0 * $1.1 }
    let denom = n * sxx - sx * sx
    guard abs(denom) > 0.0001 else { return nil }
    let slope = (n * sxy - sx * sy) / denom

    let projected = min(max(Int((Double(glucose) + slope * Double(outlookHorizonMinutes)).rounded()), 40), 400)
    var toLow: Int? = nil
    var toHigh: Int? = nil
    if slope < -0.1 {
        if glucose <= entry.lowThreshold {
            toLow = 0
        } else {
            let minutes = Double(glucose - entry.lowThreshold) / -slope
            if minutes <= 45 { toLow = Int(minutes.rounded(.up)) }
        }
    }
    if slope > 0.1, glucose < entry.highThreshold {
        let minutes = Double(entry.highThreshold - glucose) / slope
        if minutes <= 45 { toHigh = Int(minutes.rounded(.up)) }
    }
    return GlucoseOutlook(projected: projected, slope: slope, minutesToLow: toLow, minutesToHigh: toHigh)
}

private func outlookHeadline(_ o: GlucoseOutlook, glucose: Int, low: Int, high: Int) -> (text: String, color: Color) {
    if let m = o.minutesToLow { return (m == 0 ? "Low now" : "Low in ~\(m)m", .red) }
    if let m = o.minutesToHigh { return ("High in ~\(m)m", .orange) }
    if glucose > high { return (o.slope < -0.3 ? "High, coming down" : "High, not falling", .orange) }
    if abs(o.slope) < 0.3 { return ("Holding steady", .green) }
    return (o.slope > 0 ? "Rising" : "Falling", .green)
}

// MARK: Forecast (kind: GlucoseForecast)

struct GlucoseForecastComplication: View {
    let entry: GlucoseComplicationEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        if let o = outlook(entry) {
            let color = glucoseColor(o.projected, low: entry.lowThreshold, high: entry.highThreshold)
            let headline = outlookHeadline(o, glucose: entry.glucose ?? o.projected, low: entry.lowThreshold, high: entry.highThreshold)
            switch family {
            case .accessoryInline:
                Text(o.minutesToLow != nil || o.minutesToHigh != nil ? headline.text : "\(gl(o.projected)) in \(outlookHorizonMinutes)m")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("IN \(outlookHorizonMinutes) MIN")
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .foregroundColor(.gray)
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text("\(gl(o.projected))").widgetAccentable()
                            .font(.system(size: 30, weight: .heavy, design: .rounded))
                            .foregroundColor(color)
                        Image(systemName: o.slope > 0.3 ? "arrow.up.right" : (o.slope < -0.3 ? "arrow.down.right" : "arrow.right"))
                            .font(.system(size: 14, weight: .bold))
                            .foregroundColor(color)
                        Spacer()
                        Text("now \(entry.glucose ?? 0)")
                            .font(.system(size: 11, weight: .semibold, design: .rounded))
                            .foregroundColor(.gray)
                    }
                    Text(headline.text)
                        .font(.system(size: 12, weight: .semibold, design: .rounded))
                        .foregroundColor(headline.color)
                }
            default:
                Gauge(value: Double(min(max(o.projected, 40), 300)), in: 40...300) {
                    Text("\(outlookHorizonMinutes)m")
                } currentValueLabel: {
                    Text("\(gl(o.projected))").widgetAccentable()
                        .font(.system(size: 20, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                }
                .gaugeStyle(.accessoryCircular)
                .tint(gaugeGradient(low: entry.lowThreshold, high: entry.highThreshold))
            }
        } else {
            switch family {
            case .accessoryInline:
                Text("Forecast needs a fresh reading")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("FORECAST").font(.system(size: 10, weight: .bold, design: .rounded)).foregroundColor(.gray)
                    Text("--").font(.system(size: 30, weight: .heavy, design: .rounded)).foregroundColor(.gray)
                    Text("Waiting for readings").font(.system(size: 11, weight: .medium)).foregroundColor(.gray)
                }
            default:
                Text("--").font(.system(size: 22, weight: .heavy, design: .rounded)).foregroundColor(.gray)
            }
        }
    }
}

// MARK: Range bar (kind: GlucoseRangeBar)

struct GlucoseRangeBarComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose {
            let stale = isStale(entry)
            let color = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text("\(gl(glucose))").widgetAccentable()
                        .font(.system(size: 26, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                    Text(trendArrow(entry.trend))
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(color)
                    Spacer()
                    Text(stale ? "OLD" : rangeLabel(entry))
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .foregroundColor(color)
                }
                RangeBar(glucose: glucose, low: entry.lowThreshold, high: entry.highThreshold, dimmed: stale)
                    .frame(height: 10)
                HStack {
                    Text(gl(entry.lowThreshold))
                    Spacer()
                    Text(gl(entry.highThreshold))
                }
                .font(.system(size: 9, weight: .semibold, design: .rounded))
                .foregroundColor(.gray)
            }
        } else {
            HStack {
                Text("--").font(.system(size: 28, weight: .heavy, design: .rounded)).foregroundColor(.gray)
                Spacer()
                Text("No data").font(.system(size: 12, weight: .medium)).foregroundColor(.gray)
            }
        }
    }
}

/// Zones on a fixed 40–300 mg/dL scale with a marker at the current value.
private struct RangeBar: View {
    let glucose: Int
    let low: Int
    let high: Int
    let dimmed: Bool

    private func position(_ value: Double, width: CGFloat) -> CGFloat {
        CGFloat((min(max(value, 40), 300) - 40) / 260) * width
    }

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let lowX = position(Double(low), width: width)
            let highX = position(Double(high), width: width)
            ZStack(alignment: .leading) {
                Capsule().fill(Color.red.opacity(dimmed ? 0.25 : 0.6))
                    .frame(width: max(lowX, 4))
                Capsule().fill(Color.green.opacity(dimmed ? 0.25 : 0.6))
                    .frame(width: max(highX - lowX, 4))
                    .offset(x: lowX)
                Capsule().fill(Color.orange.opacity(dimmed ? 0.25 : 0.6))
                    .frame(width: max(width - highX, 4))
                    .offset(x: highX)
                Circle()
                    .fill(Color.white)
                    .overlay(Circle().stroke(Color.black, lineWidth: 1.5))
                    .frame(width: geo.size.height + 2, height: geo.size.height + 2)
                    .offset(x: min(max(position(Double(glucose), width: width) - geo.size.height / 2, 0), width - geo.size.height))
            }
        }
    }
}

// MARK: Next reading countdown (kind: GlucoseNextReading)

/// Dexcom sends a reading about every 5 minutes.
private let readingInterval: TimeInterval = 5 * 60

struct GlucoseNextReadingComplication: View {
    let entry: GlucoseComplicationEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        if let glucose = entry.glucose, let readingDate = entry.readingDate {
            let due = readingDate.addingTimeInterval(readingInterval)
            let overdue = entry.date >= due
            let color = isStale(entry) ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            switch family {
            case .accessoryInline:
                if overdue {
                    Text("\(gl(glucose))\(trendArrow(entry.trend)) · reading is late")
                } else {
                    Text("\(gl(glucose))\(trendArrow(entry.trend)) · next in ") + Text(timerInterval: entry.date...due, countsDown: true)
                }
            default:
                ZStack {
                    if overdue {
                        Circle().stroke(Color.orange.opacity(0.6), lineWidth: 4)
                    } else {
                        ProgressView(timerInterval: readingDate...due, countsDown: false) {
                            EmptyView()
                        } currentValueLabel: {
                            EmptyView()
                        }
                        .progressViewStyle(.circular)
                        .tint(color)
                    }
                    VStack(spacing: -1) {
                        Text("\(gl(glucose))").widgetAccentable()
                            .font(.system(size: 17, weight: .heavy, design: .rounded))
                            .foregroundColor(color)
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                        if overdue {
                            Text("late")
                                .font(.system(size: 9, weight: .bold, design: .rounded))
                                .foregroundColor(.orange)
                        } else {
                            Text(timerInterval: entry.date...due, countsDown: true)
                                .font(.system(size: 10, weight: .semibold, design: .rounded))
                                .monospacedDigit()
                                .foregroundColor(.gray)
                                .multilineTextAlignment(.center)
                        }
                    }
                }
            }
        } else {
            switch family {
            case .accessoryInline:
                Text("No reading yet")
            default:
                Text("--").font(.system(size: 22, weight: .heavy, design: .rounded)).foregroundColor(.gray)
            }
        }
    }
}

// MARK: In-range streak (kind: GlucoseStreak)

/// Minutes the glucose has been continuously in (or out of) range, working
/// back from the newest reading, and whether the whole cached window qualifies.
private func rangeStreak(_ entry: GlucoseComplicationEntry) -> (minutes: Int, inRange: Bool, wholeWindow: Bool)? {
    guard let glucose = entry.glucose, entry.recent.count >= 2 else { return nil }
    let low = entry.lowThreshold, high = entry.highThreshold
    let nowIn = glucose >= low && glucose <= high
    let points = entry.recent.sorted { $0.t > $1.t }
    guard let latest = points.first else { return nil }
    var oldest = latest.t
    var wholeWindow = true
    for point in points {
        let isIn = point.v >= low && point.v <= high
        if isIn != nowIn { wholeWindow = false; break }
        oldest = point.t
    }
    // A reading stands for the 5 minutes around it, so count at least one.
    return (max(Int((latest.t - oldest) / 60), 0) + 5, nowIn, wholeWindow)
}

private func durationText(_ minutes: Int, plus: Bool = false) -> String {
    let h = minutes / 60, m = minutes % 60
    let base = h > 0 ? (m > 0 ? "\(h)h \(m)m" : "\(h)h") : "\(m)m"
    return plus ? base + "+" : base
}

struct GlucoseStreakComplication: View {
    let entry: GlucoseComplicationEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        if let glucose = entry.glucose, let streak = rangeStreak(entry), !isStale(entry) {
            let color = glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            let text = durationText(streak.minutes, plus: streak.wholeWindow)
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text(streak.inRange ? "IN RANGE FOR" : "OUT OF RANGE FOR")
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .foregroundColor(color)
                    Text(text)
                        .font(.system(size: 28, weight: .heavy, design: .rounded))
                        .foregroundColor(color)
                        .minimumScaleFactor(0.6)
                    HStack(spacing: 6) {
                        Text("Now \(gl(glucose))\(trendArrow(entry.trend))")
                        if let tir = entry.tir { Text("· \(tir)% in range") }
                    }
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundColor(.gray)
                }
            default:
                Gauge(value: Double(min(streak.minutes, 180)), in: 0...180) {
                    Text(streak.inRange ? "IN" : "OUT")
                } currentValueLabel: {
                    VStack(spacing: -2) {
                        Text(durationText(streak.minutes))
                            .font(.system(size: 15, weight: .heavy, design: .rounded))
                            .foregroundColor(color)
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                        Text(streak.inRange ? "in range" : "out")
                            .font(.system(size: 8, weight: .bold, design: .rounded))
                            .foregroundColor(.gray)
                    }
                }
                .gaugeStyle(.accessoryCircularCapacity)
                .tint(color)
            }
        } else {
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text("RANGE STREAK").font(.system(size: 10, weight: .bold, design: .rounded)).foregroundColor(.gray)
                    Text("--").font(.system(size: 28, weight: .heavy, design: .rounded)).foregroundColor(.gray)
                    Text("Waiting for readings").font(.system(size: 11, weight: .medium)).foregroundColor(.gray)
                }
            default:
                Text("--").font(.system(size: 22, weight: .heavy, design: .rounded)).foregroundColor(.gray)
            }
        }
    }
}

// MARK: Highs and lows (kind: GlucoseExtremes)

struct GlucoseExtremesComplication: View {
    let entry: GlucoseComplicationEntry

    var body: some View {
        if let glucose = entry.glucose, let lo = entry.recent.map({ $0.v }).min(), let hi = entry.recent.map({ $0.v }).max(),
           let first = entry.recent.first, let last = entry.recent.last {
            let spanMinutes = Int((last.t - first.t) / 60)
            let title = spanMinutes >= 90 ? "LAST \(Int((Double(spanMinutes) / 60).rounded()))H" : "LAST \(max(spanMinutes, 5))M"
            let stale = isStale(entry)
            let nowColor = stale ? Color.gray : glucoseColor(glucose, low: entry.lowThreshold, high: entry.highThreshold)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 10, weight: .bold, design: .rounded))
                    .foregroundColor(.gray)
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    extremeColumn(label: "LOW", value: lo, color: glucoseColor(lo, low: entry.lowThreshold, high: entry.highThreshold))
                    Spacer(minLength: 0)
                    extremeColumn(label: "NOW", value: glucose, color: nowColor, big: true)
                    Spacer(minLength: 0)
                    extremeColumn(label: "HIGH", value: hi, color: glucoseColor(hi, low: entry.lowThreshold, high: entry.highThreshold))
                }
                if let avg = entry.average {
                    Text("avg \(gl(avg)) · \(entry.readingCount) readings")
                        .font(.system(size: 10, weight: .medium, design: .rounded))
                        .foregroundColor(.gray)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 1) {
                Text("HIGHS & LOWS").font(.system(size: 10, weight: .bold, design: .rounded)).foregroundColor(.gray)
                Text("--").font(.system(size: 28, weight: .heavy, design: .rounded)).foregroundColor(.gray)
                Text("Waiting for readings").font(.system(size: 11, weight: .medium)).foregroundColor(.gray)
            }
        }
    }

    private func extremeColumn(label: String, value: Int, color: Color, big: Bool = false) -> some View {
        VStack(spacing: 0) {
            Text(gl(value))
                .font(.system(size: big ? 28 : 20, weight: .heavy, design: .rounded))
                .foregroundColor(color)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            Text(label)
                .font(.system(size: 9, weight: .bold, design: .rounded))
                .foregroundColor(.gray)
        }
    }
}

struct GlucoseForecastWidget: Widget {
    let kind = "GlucoseForecast"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseForecastComplication(entry: entry)
                .complicationAccessibility(entry, extra: outlook(entry).map { "forecast \(gl($0.projected)) in \(outlookHorizonMinutes) minutes, " + outlookHeadline($0, glucose: entry.glucose ?? $0.projected, low: entry.lowThreshold, high: entry.highThreshold).text })
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Forecast")
        .description("Where glucose is heading in 30 minutes, and how soon it may go low or high")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

struct GlucoseRangeBarWidget: Widget {
    let kind = "GlucoseRangeBar"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseRangeBarComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Range Bar")
        .description("Your number on a low / in range / high bar")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct GlucoseNextReadingWidget: Widget {
    let kind = "GlucoseNextReading"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseNextReadingComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Next Reading")
        .description("Live countdown to the next sensor reading")
        .supportedFamilies([.accessoryCircular, .accessoryInline])
    }
}

struct GlucoseStreakWidget: Widget {
    let kind = "GlucoseStreak"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseStreakComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Range Streak")
        .description("How long you have been in range")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular])
    }
}

struct GlucoseExtremesWidget: Widget {
    let kind = "GlucoseExtremes"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: GlucoseTimelineProvider()) { entry in
            GlucoseExtremesComplication(entry: entry)
                .complicationAccessibility(entry)
                .containerBackground(.black, for: .widget)
        }
        .configurationDisplayName("Highs & Lows")
        .description("Lowest, current and highest glucose over the last few hours")
        .supportedFamilies([.accessoryRectangular])
    }
}

// MARK: - Widget Bundle Entry Point

@main
struct LinkLoopWidgetBundle: WidgetBundle {
    var body: some Widget {
        GlucoseCircularWidget()
        GlucoseRectangularWidget()
        GlucoseGraphWidget()
        GlucoseInlineWidget()
        GlucoseConfigurableWidget()
        GlucoseBigWidget()
        GlucoseTrendWidget()
        GlucoseRangeWidget()
        GlucoseSparkWidget()
        GlucoseTIRWidget()
        GlucoseCornerWidget()
        GlucoseDeltaWidget()
        GlucoseStatsWidget()
        GlucoseTIRBarWidget()
        GlucoseCompactWidget()
        GlucoseInlineTrendWidget()
        GlucoseInlineTIRWidget()
        PumpGlucoseWidget()
        PumpDetailWidget()
        PumpCircularWidget()
        PumpInlineWidget()
        PumpCornerIOBWidget()
        PumpCornerBatteryWidget()
        GlucoseForecastWidget()
        GlucoseRangeBarWidget()
        GlucoseNextReadingWidget()
        GlucoseStreakWidget()
        GlucoseExtremesWidget()
    }
}

#if DEBUG
// MARK: - Xcode previews
//
// One preview per complication and family, cycling through the situations
// that matter: steady, falling toward a low, rising high, a stale reading and
// no data. Open this file in Xcode and use the canvas — no watch needed.

private enum PreviewEntries {
    static func make(_ values: [Int], trend: String, ageMinutes: Double = 1, pump: Bool = true) -> GlucoseComplicationEntry {
        let latest = Date().addingTimeInterval(-ageMinutes * 60)
        let points = values.enumerated().map { index, value in
            SparkPoint(t: latest.timeIntervalSince1970 - Double(values.count - 1 - index) * 300, v: value)
        }
        let inRange = values.filter { $0 >= 70 && $0 <= 180 }.count
        return GlucoseComplicationEntry(
            date: Date(), glucose: values.last, trend: trend, readingDate: latest,
            lowThreshold: 70, highThreshold: 180, recent: points,
            average: values.reduce(0, +) / max(values.count, 1),
            tir: inRange * 100 / max(values.count, 1),
            timeLow: 0, timeHigh: 0, readingCount: values.count,
            pump: pump ? PumpComplicationData(
                model: "Tandem Mobi", battery: 64, iob: 1.8, basal: 0.85, ciq: "on", ciqMode: nil,
                lastBolus: 4.5, lastBolusAt: Date().addingTimeInterval(-90 * 60),
                uploadDate: Date().addingTimeInterval(-20 * 60)) : nil)
    }

    static var steady: GlucoseComplicationEntry { make([118, 120, 121, 119, 120, 122, 121, 120, 119, 121, 122, 120], trend: "stable") }
    static var fallingToLow: GlucoseComplicationEntry { make([150, 142, 134, 124, 114, 104, 96, 88, 82], trend: "fallingFast") }
    static var risingHigh: GlucoseComplicationEntry { make([160, 170, 182, 196, 210, 224, 238], trend: "risingFast") }
    static var stale: GlucoseComplicationEntry { make([118, 120, 121, 119, 120, 122, 121, 120], trend: "stable", ageMinutes: 22) }
    static var noData: GlucoseComplicationEntry {
        GlucoseComplicationEntry(date: Date(), glucose: nil, trend: "stable", readingDate: nil, lowThreshold: 70, highThreshold: 180)
    }
}

#Preview("GlucoseCircular · Circular", as: .accessoryCircular) {
    GlucoseCircularWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseRectangular · Rectangular", as: .accessoryRectangular) {
    GlucoseRectangularWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseGraph · Rectangular", as: .accessoryRectangular) {
    GlucoseGraphWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseInline · Inline", as: .accessoryInline) {
    GlucoseInlineWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseBig · Circular", as: .accessoryCircular) {
    GlucoseBigWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseTrend · Circular", as: .accessoryCircular) {
    GlucoseTrendWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseRange · Circular", as: .accessoryCircular) {
    GlucoseRangeWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseSpark · Circular", as: .accessoryCircular) {
    GlucoseSparkWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseTIR · Circular", as: .accessoryCircular) {
    GlucoseTIRWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseTIR · Corner", as: .accessoryCorner) {
    GlucoseTIRWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseCorner · Corner", as: .accessoryCorner) {
    GlucoseCornerWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseDelta · Rectangular", as: .accessoryRectangular) {
    GlucoseDeltaWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseStats · Rectangular", as: .accessoryRectangular) {
    GlucoseStatsWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseTIRBar · Rectangular", as: .accessoryRectangular) {
    GlucoseTIRBarWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseCompact · Rectangular", as: .accessoryRectangular) {
    GlucoseCompactWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseInlineTrend · Inline", as: .accessoryInline) {
    GlucoseInlineTrendWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseInlineTIR · Inline", as: .accessoryInline) {
    GlucoseInlineTIRWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpGlucose · Rectangular", as: .accessoryRectangular) {
    PumpGlucoseWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpDetail · Rectangular", as: .accessoryRectangular) {
    PumpDetailWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpCircular · Circular", as: .accessoryCircular) {
    PumpCircularWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpInline · Inline", as: .accessoryInline) {
    PumpInlineWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpCornerIOB · Corner", as: .accessoryCorner) {
    PumpCornerIOBWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("PumpCornerBattery · Corner", as: .accessoryCorner) {
    PumpCornerBatteryWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseConfigurable · Circular", as: .accessoryCircular) {
    GlucoseConfigurableWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseConfigurable · Rectangular", as: .accessoryRectangular) {
    GlucoseConfigurableWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseConfigurable · Inline", as: .accessoryInline) {
    GlucoseConfigurableWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseForecast · Circular", as: .accessoryCircular) {
    GlucoseForecastWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseForecast · Rectangular", as: .accessoryRectangular) {
    GlucoseForecastWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseForecast · Inline", as: .accessoryInline) {
    GlucoseForecastWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseRangeBar · Rectangular", as: .accessoryRectangular) {
    GlucoseRangeBarWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseNextReading · Circular", as: .accessoryCircular) {
    GlucoseNextReadingWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseNextReading · Inline", as: .accessoryInline) {
    GlucoseNextReadingWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseStreak · Circular", as: .accessoryCircular) {
    GlucoseStreakWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseStreak · Rectangular", as: .accessoryRectangular) {
    GlucoseStreakWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#Preview("GlucoseExtremes · Rectangular", as: .accessoryRectangular) {
    GlucoseExtremesWidget()
} timeline: {
    PreviewEntries.steady
    PreviewEntries.fallingToLow
    PreviewEntries.risingHigh
    PreviewEntries.stale
    PreviewEntries.noData
}

#endif
