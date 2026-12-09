import SwiftUI

/// Glucose pipeline status to help explain why the watch may be behind.
struct SyncHealthView: View {
    @EnvironmentObject var glucoseManager: GlucoseManager
    @EnvironmentObject var connectivityManager: ConnectivityManager

    private let defaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")

    private enum Level { case good, warn, bad
        var color: Color { switch self { case .good: return .green; case .warn: return .orange; case .bad: return .red } }
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            ScrollView {
                VStack(spacing: 6) {
                    row("Latest reading", readingText(at: context.date), readingLevel(at: context.date))
                    row("Last stored via", sourceName, sourceName == "Unknown" ? .warn : .good)
                    row("Signed in", tokenText(at: context.date), tokenLevel(at: context.date))
                    row("Complication refresh", timeText("widget_fetch_ok"), recencyLevel("widget_fetch_ok", good: 20, warn: 60),
                        detail: defaults?.string(forKey: "widget_fetch_status"))
                    row("Face redraws", ReloadLedger.summary(now: context.date), redrawLevel(at: context.date),
                        detail: redrawDetail(at: context.date))
                    row("Server push", pushText, pushLevel,
                        detail: timeDetail("push_last_received", prefix: "Last push"))
                    row("Background attempt", timeText("bg_last_run"), recencyLevel("bg_last_run", good: 30, warn: 120))
                    row("iPhone", connectivityManager.isPhoneReachable ? "Connected" : "Not nearby",
                        connectivityManager.isPhoneReachable ? .good : .warn,
                        detail: timeDetail(LocalLowAlert.phoneDeliveryKey, prefix: "Last reading from phone"))
                    row("Units", GlucoseUnit.label, .good)

                    Button {
                        connectivityManager.requestLatestGlucose()
                        Task { await glucoseManager.refreshAll() }
                    } label: {
                        Label(glucoseManager.isLoading ? "Syncing…" : "Sync now", systemImage: "arrow.clockwise")
                            .font(.system(size: 13, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .tint(.blue)
                    .disabled(glucoseManager.isLoading)
                    .padding(.top, 4)
                }
                .padding(.horizontal, 4)
            }
        }
        .navigationTitle("Sync")
    }

    // MARK: Rows

    private func row(_ title: String, _ value: String, _ level: Level, detail: String? = nil) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Circle().fill(level.color).frame(width: 8, height: 8).padding(.top, 5)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                Text(value).font(.system(size: 13, weight: .bold, design: .rounded))
                if let detail = detail, !detail.isEmpty {
                    Text(detail).font(.system(size: 10)).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(8)
        .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }

    // MARK: Values

    private func readingText(at now: Date) -> String {
        guard let date = glucoseManager.lastReadingDate else { return "None yet" }
        return ageText(now.timeIntervalSince(date))
    }

    private func readingLevel(at now: Date) -> Level {
        guard let date = glucoseManager.lastReadingDate else { return .bad }
        let minutes = now.timeIntervalSince(date) / 60
        return minutes <= 10 ? .good : (minutes <= 30 ? .warn : .bad)
    }

    private var sourceName: String {
        switch GlucoseCache.readFile()["dataSource"] as? String ?? glucoseManager.dataSource {
        case "push", "wcSession": return "iPhone"
        case "api": return "Watch internet"
        case "background": return "Background refresh"
        case "apns_push": return "Server push"
        case "widget": return "Complication"
        case "cache": return "Saved copy"
        default: return "Unknown"
        }
    }

    private func tokenText(at now: Date) -> String {
        guard let token = WatchTokenStore.load() else { return "Not signed in" }
        guard let expiry = WatchTokenStore.expiry(of: token) else { return "Expiry unknown" }
        let remaining = expiry.timeIntervalSince(now)
        if remaining <= 0 { return "Expired" }
        let days = Int(remaining / 86_400)
        return days >= 1 ? "Expires in \(days)d" : "Expires within 1d"
    }

    private func tokenLevel(at now: Date) -> Level {
        guard let token = WatchTokenStore.load() else { return .bad }
        guard let expiry = WatchTokenStore.expiry(of: token) else { return .warn }
        return expiry > now ? .good : .bad
    }

    private func redrawLevel(at now: Date) -> Level {
        guard let last = ReloadLedger.lastReload else { return .warn }
        let minutes = now.timeIntervalSince(last) / 60
        if ReloadLedger.hasPendingChange && minutes > 20 { return .bad }
        return minutes <= 20 ? .good : (minutes <= 45 ? .warn : .bad)
    }

    private func redrawDetail(at now: Date) -> String? {
        guard let last = ReloadLedger.lastReload else { return "No redraw yet" }
        var parts = ["Last \(ageText(now.timeIntervalSince(last)))"]
        if ReloadLedger.hasPendingChange {
            let wait = Int(max(0, ReloadLedger.nextAllowed(now: now).timeIntervalSince(now)) / 60)
            parts.append(wait < 1 ? "new reading waiting" : "next in \(wait)m")
        }
        return parts.joined(separator: " · ")
    }

    private var pushText: String {
        guard defaults?.string(forKey: "complication_pushToken") != nil else { return "Not registered" }
        return defaults?.string(forKey: "complication_pushTokenRegistered") == defaults?.string(forKey: "complication_pushToken")
            ? "Registered" : "Waiting to register"
    }

    private var pushLevel: Level {
        pushText == "Registered" ? .good : .warn
    }

    private func timeText(_ key: String) -> String {
        guard let stamp = defaults?.double(forKey: key), stamp > 0 else { return "Never" }
        return ageText(Date().timeIntervalSince1970 - stamp)
    }

    private func timeDetail(_ key: String, prefix: String) -> String? {
        guard let stamp = defaults?.double(forKey: key), stamp > 0 else { return nil }
        return "\(prefix) \(ageText(Date().timeIntervalSince1970 - stamp))"
    }

    private func recencyLevel(_ key: String, good: Double, warn: Double) -> Level {
        guard let stamp = defaults?.double(forKey: key), stamp > 0 else { return .warn }
        let minutes = (Date().timeIntervalSince1970 - stamp) / 60
        return minutes <= good ? .good : (minutes <= warn ? .warn : .bad)
    }

    private func ageText(_ seconds: TimeInterval) -> String {
        let minutes = Int(max(seconds, 0) / 60)
        if minutes < 1 { return "Just now" }
        if minutes < 60 { return "\(minutes)m ago" }
        if minutes < 1440 { return "\(minutes / 60)h \(minutes % 60)m ago" }
        return "\(minutes / 1440)d ago"
    }
}
