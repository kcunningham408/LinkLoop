import SwiftUI

struct GlucoseView: View {
    @EnvironmentObject private var glucoseManager: GlucoseManager
    @EnvironmentObject private var connectivityManager: ConnectivityManager

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.03, green: 0.07, blue: 0.16), .black], startPoint: .topLeading, endPoint: .bottomTrailing)
                .ignoresSafeArea()
            if glucoseManager.isConnected {
                TimelineView(.periodic(from: .now, by: 30)) { _ in dashboard }
            } else {
                PairCodeView()
            }
        }
    }

    private var dashboard: some View {
        ScrollView {
            VStack(spacing: 8) {
                HStack(spacing: 5) {
                    Circle().fill(freshnessColor).frame(width: 7, height: 7).shadow(color: freshnessColor, radius: 4)
                    Text(glucoseManager.freshnessLabel)
                        .font(.system(size: 10, weight: .bold, design: .rounded)).tracking(1.2)
                    Spacer()
                    Image(systemName: glucoseManager.userRole == "member" ? "person.2.fill" : "shield.fill")
                    Text(glucoseManager.userRole == "member" ? (glucoseManager.ownerName ?? "Care Circle") : "My glucose").lineLimit(1)
                }
                .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)

                if let glucose = glucoseManager.currentGlucose {
                    ZStack {
                        Circle()
                            .fill(glucoseColor(glucose).opacity(0.12))
                            .overlay(Circle().stroke(glucoseColor(glucose).opacity(0.32), lineWidth: 1))
                            .frame(width: 126, height: 126)
                        Circle()
                            .trim(from: 0.03, to: ringProgress(glucose))
                            .stroke(glucoseManager.isReadingStale ? Color.orange : glucoseColor(glucose), style: StrokeStyle(lineWidth: 7, lineCap: .round))
                            .rotationEffect(.degrees(-90)).frame(width: 116, height: 116)
                        VStack(spacing: -2) {
                            HStack(alignment: .firstTextBaseline, spacing: 2) {
                                Text(GlucoseUnit.format(glucose)).font(.system(size: 43, weight: .heavy, design: .rounded)).minimumScaleFactor(0.75)
                                Text(glucoseManager.trendArrow).font(.system(size: 25, weight: .bold, design: .rounded))
                            }
                            Text(GlucoseUnit.label.uppercased()).font(.system(size: 9, weight: .bold, design: .rounded)).tracking(1.5).foregroundStyle(.secondary)
                        }
                        .foregroundStyle(glucoseManager.isReadingStale ? Color.secondary : glucoseColor(glucose))
                    }

                    HStack(spacing: 6) {
                        statusPill(icon: "waveform.path.ecg", text: glucoseManager.currentRange.label, color: glucoseColor(glucose))
                        statusPill(icon: "clock", text: ageLabel, color: glucoseManager.isReadingStale ? .orange : .white)
                    }

                    HStack(spacing: 5) {
                        Image(systemName: sourceIcon)
                        Text(sourceLabel).lineLimit(1).minimumScaleFactor(0.7)
                        Spacer()
                        if glucoseManager.isLoading { ProgressView().controlSize(.mini) }
                        else { Image(systemName: connectivityManager.isPhoneReachable ? "iphone.radiowaves.left.and.right" : "antenna.radiowaves.left.and.right") }
                    }
                    .font(.system(size: 9, weight: .medium)).foregroundStyle(.secondary)
                    .padding(.horizontal, 9).padding(.vertical, 6)
                    .background(.white.opacity(0.06), in: Capsule())
                    if let pump = glucoseManager.pump {
                        pumpCard(pump)
                    }
                } else {
                    ContentUnavailableView("Waiting for glucose", systemImage: "drop.fill", description: Text("Checking the phone and internet."))
                }

                if let alert = glucoseManager.activeAlerts.first(where: { !$0.isAcknowledged }) {
                    Button { Task { _ = await glucoseManager.acknowledgeAlert(alert) } } label: {
                        Label("\(alert.shortLabel) · I've got this", systemImage: "hand.raised.fill")
                            .font(.system(size: 10, weight: .bold)).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent).tint(.orange)
                }
            }
            .padding(.horizontal, 7).padding(.bottom, 8)
        }
        .refreshable { await refresh() }
    }

    private func refresh() async {
        connectivityManager.requestLatestGlucose()
        await glucoseManager.refreshAll()
    }

    private func pumpCard(_ pump: PumpData) -> some View {
        VStack(spacing: 5) {
            HStack(spacing: 5) {
                Image(systemName: "cross.vial.fill")
                Text(pump.model ?? "Pump").lineLimit(1)
                Spacer()
                if let upload = pump.uploadDate {
                    Text("Upload \(Self.shortAge(since: upload))").lineLimit(1)
                        .foregroundStyle(pump.isStale ? Color.orange : Color.secondary)
                }
            }
            .font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)

            HStack(spacing: 0) {
                pumpStat("IOB", pump.iob.map { Self.units($0) + "u" })
                pumpStat("BASAL", pump.basal.map { Self.rate($0) + "/h" })
                pumpStat("BATT", pump.battery.map { "\($0)%" }, warn: (pump.battery ?? 100) <= 20)
            }

            if pump.ciq == "on" {
                Label(pump.ciqMode.map { "Control-IQ · \($0)" } ?? "Control-IQ", systemImage: "arrow.triangle.2.circlepath")
                    .font(.system(size: 9, weight: .semibold)).foregroundStyle(.green)
            }
        }
        .padding(.horizontal, 9).padding(.vertical, 7)
        .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 14))
        .opacity(pump.isStale ? 0.75 : 1)
    }

    private func pumpStat(_ label: String, _ value: String?, warn: Bool = false) -> some View {
        VStack(spacing: 1) {
            Text(value ?? "--")
                .font(.system(size: 14, weight: .bold, design: .rounded))
                .foregroundStyle(warn ? Color.red : Color.white)
                .minimumScaleFactor(0.6).lineLimit(1)
            Text(label).font(.system(size: 8, weight: .bold)).tracking(1).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    /// One decimal, trimmed: 1.78 -> "1.8", 3.0 -> "3".
    static func units(_ v: Double) -> String { trimmed(v, 1) }
    /// Two decimals, trimmed: 0.85 -> "0.85", 1.0 -> "1".
    static func rate(_ v: Double) -> String { trimmed(v, 2) }

    private static func trimmed(_ v: Double, _ dp: Int) -> String {
        var s = String(format: "%.\(dp)f", v)
        if s.contains(".") {
            while s.hasSuffix("0") { s.removeLast() }
            if s.hasSuffix(".") { s.removeLast() }
        }
        return s == "-0" ? "0" : s
    }

    private func statusPill(icon: String, text: String, color: Color) -> some View {
        Label(text, systemImage: icon)
            .font(.system(size: 10, weight: .bold, design: .rounded)).foregroundStyle(color)
            .padding(.horizontal, 8).padding(.vertical, 5).background(color.opacity(0.13), in: Capsule())
    }

    private var ageLabel: String { glucoseManager.minutesSinceReading < 1 ? "Now" : "\(glucoseManager.minutesSinceReading)m" }
    private var freshnessColor: Color { glucoseManager.freshnessLabel == "LIVE" ? .green : glucoseManager.freshnessLabel == "DELAYED" ? .yellow : .orange }
    private var sourceIcon: String { glucoseManager.dataSource == "push" ? "iphone" : "network" }
    private var sourceLabel: String {
        let base = glucoseManager.dataSource == "push" ? "iPhone" : glucoseManager.dataSource == "cache" ? "Saved" : "Internet"
        guard let synced = glucoseManager.lastSuccessfulSync else { return "\(base) · not synced yet" }
        return "\(base) · synced \(Self.shortAge(since: synced))"
    }

    /// "now", "4m", "2h", "3d" since a date.
    static func shortAge(since date: Date) -> String {
        let mins = max(0, Int(Date().timeIntervalSince(date) / 60))
        if mins < 1 { return "now" }
        if mins < 60 { return "\(mins)m" }
        if mins < 1440 { return "\(mins / 60)h" }
        return "\(mins / 1440)d"
    }

    private func glucoseColor(_ value: Int) -> Color {
        switch glucoseManager.glucoseColor(for: value) {
        case .low: return .red
        case .inRange: return Color(red: 0.25, green: 0.91, blue: 0.47)
        case .high: return .orange
        }
    }

    private func ringProgress(_ value: Int) -> CGFloat {
        max(0.12, CGFloat((min(max(Double(value), 40), 400) - 40) / 360))
    }
}

