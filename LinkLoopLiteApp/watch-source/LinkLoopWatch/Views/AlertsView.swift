import SwiftUI

struct AlertsView: View {
    @EnvironmentObject var glucoseManager: GlucoseManager
    @State private var ackInFlight: String? = nil

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                HStack {
                    Image(systemName: "bell.badge.fill")
                        .foregroundColor(.orange)
                    Text("Alerts")
                        .font(.system(size: 14, weight: .semibold))
                }

                if glucoseManager.activeAlerts.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 32))
                            .foregroundColor(.green)
                        Text("No active alerts")
                            .font(.system(size: 13))
                            .foregroundColor(.gray)
                    }
                    .padding(.top, 16)
                } else {
                    ForEach(glucoseManager.activeAlerts) { alert in
                        AlertCard(
                            alert: alert,
                            isAcking: ackInFlight == alert.id
                        ) {
                            ackInFlight = alert.id
                            Task {
                                _ = await glucoseManager.acknowledgeAlert(alert)
                                ackInFlight = nil
                            }
                        }
                    }
                }
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 4)
        }
        .onAppear {
            Task { await glucoseManager.refreshAll() }
        }
    }
}

// MARK: - Alert Card

struct AlertCard: View {
    let alert: WatchAlert
    let isAcking: Bool
    let onAcknowledge: () -> Void

    private var accentColor: Color {
        switch alert.severity {
        case "critical": return .red
        case "urgent": return .orange
        default: return .yellow
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Text(alert.emoji)
                    .font(.system(size: 13))
                Text(alert.shortLabel)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundColor(accentColor)
                Spacer()
                if let value = alert.glucoseValue {
                    Text(GlucoseUnit.format(value))
                        .font(.system(size: 14, weight: .heavy, design: .rounded))
                        .foregroundColor(accentColor)
                }
            }

            if let date = alert.date {
                Text(date, style: .relative)
                    .font(.system(size: 10))
                    .foregroundColor(.gray)
            }

            if alert.isAcknowledged, let ack = alert.acknowledgments?.last {
                HStack(spacing: 3) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 10))
                        .foregroundColor(.green)
                    Text("\(ack.userName ?? "Someone") has it")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundColor(.green)
                        .lineLimit(1)
                }
            } else {
                Button(action: onAcknowledge) {
                    HStack(spacing: 4) {
                        if isAcking {
                            ProgressView()
                                .scaleEffect(0.6)
                        } else {
                            Image(systemName: "hand.raised.fill")
                                .font(.system(size: 11))
                        }
                        Text("I've got this")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 5)
                    .background(accentColor.opacity(0.25))
                    .foregroundColor(accentColor)
                    .cornerRadius(8)
                }
                .buttonStyle(.plain)
                .disabled(isAcking)
            }
        }
        .padding(8)
        .background(accentColor.opacity(0.1))
        .cornerRadius(10)
    }
}
