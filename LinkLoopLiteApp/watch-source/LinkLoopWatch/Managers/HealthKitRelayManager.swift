import Foundation

/// Stub — all glucose data now comes from the iPhone via WCSession.
/// This class is kept only to satisfy EnvironmentObject references in views.
@MainActor
class HealthKitRelayManager: ObservableObject {
    @Published var isAuthorized = false
    @Published var isRelaying = false
    @Published var lastRelayedDate: Date? = nil
    @Published var relayedCount: Int = 0

    func setAuthToken(_ token: String) {
        // No-op — not used in phone-push-only architecture
    }

    func requestAuthorization() async -> Bool {
        return false
    }

    func fetchAndUpload() async {
        // No-op — not used in phone-push-only architecture
    }
}
