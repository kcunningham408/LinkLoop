import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var glucoseManager: GlucoseManager
    @EnvironmentObject var connectivityManager: ConnectivityManager
    @State private var localLowAlerts = LocalLowAlert.isEnabled

    var body: some View {
        NavigationStack {
        ScrollView {
            VStack(spacing: 12) {
                VStack(spacing: 5) {
                    Image(systemName: glucoseManager.isReadingStale ? "exclamationmark.arrow.triangle.2.circlepath" : "checkmark.icloud.fill")
                        .font(.system(size: 26, weight: .semibold))
                        .foregroundColor(glucoseManager.isReadingStale ? .orange : .green)
                    Text(glucoseManager.isReadingStale ? "Sync needs attention" : "Sync is healthy")
                        .font(.system(size: 14, weight: .bold, design: .rounded))
                    Text(glucoseManager.currentGlucose == nil ? "Waiting for first reading" : "Latest reading · \(glucoseManager.minutesSinceReading)m ago")
                        .font(.system(size: 10)).foregroundStyle(.secondary)
                }

                // Phone reachability
                HStack {
                    Image(systemName: "iphone")
                        .foregroundColor(connectivityManager.isPhoneReachable ? .blue : .gray)
                    Text(connectivityManager.isPhoneReachable ? "iPhone channel available" : "Using Watch internet")
                        .font(.system(size: 12))
                        .foregroundColor(.gray)
                }

                NavigationLink {
                    SyncHealthView()
                } label: {
                    Label("Sync details", systemImage: "waveform.path.ecg")
                        .font(.system(size: 13, weight: .semibold))
                }
                .tint(.blue)

                Toggle(isOn: $localLowAlerts) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Low alerts").font(.system(size: 13, weight: .semibold))
                        Text("When your phone is away").font(.system(size: 10)).foregroundStyle(.secondary)
                    }
                }
                .onChange(of: localLowAlerts) { _, enabled in
                    LocalLowAlert.isEnabled = enabled
                    if enabled { LocalLowAlert.requestAuthorizationIfNeeded() }
                }

                Divider()

                // Thresholds
                VStack(spacing: 4) {
                    Text("Thresholds")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(.gray)

                    HStack {
                        VStack {
                            Text("Low")
                                .font(.system(size: 10))
                                .foregroundColor(.red)
                            Text(GlucoseUnit.format(glucoseManager.lowThreshold))
                                .font(.system(size: 16, weight: .bold, design: .rounded))
                                .foregroundColor(.red)
                        }
                        .frame(maxWidth: .infinity)

                        VStack {
                            Text("High")
                                .font(.system(size: 10))
                                .foregroundColor(.orange)
                            Text(GlucoseUnit.format(glucoseManager.highThreshold))
                                .font(.system(size: 16, weight: .bold, design: .rounded))
                                .foregroundColor(.orange)
                        }
                        .frame(maxWidth: .infinity)
                    }

                    Text("Set thresholds in\niPhone app")
                        .font(.system(size: 10))
                        .foregroundColor(.gray.opacity(0.7))
                        .multilineTextAlignment(.center)
                }

                Divider()

                // Refresh button
                Button(action: {
                    connectivityManager.requestLatestGlucose()
                    Task { await glucoseManager.refreshAll() }
                }) {
                    HStack {
                        Image(systemName: "arrow.clockwise")
                        Text(glucoseManager.isLoading ? "Refreshing…" : "Refresh Both Paths")
                            .font(.system(size: 13))
                    }
                }
                .buttonStyle(.bordered)
                .tint(.blue)
                .disabled(glucoseManager.isLoading)

                // Sync token button
                if !glucoseManager.isConnected {
                    Button(action: {
                        connectivityManager.requestToken()
                    }) {
                        HStack {
                            Image(systemName: "arrow.triangle.2.circlepath")
                            Text("Sync from iPhone")
                                .font(.system(size: 13))
                        }
                    }
                    .buttonStyle(.bordered)
                    .tint(.green)
                }

                // Error message
                if let error = glucoseManager.errorMessage {
                    Text(error)
                        .font(.system(size: 11))
                        .foregroundColor(.red)
                        .multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 4)
        }
        }
    }
}
