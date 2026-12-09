import Foundation
import PushKit
import WidgetKit

/// Registers the watch for APNs COMPLICATION pushes (PushKit) and applies
/// pushed glucose straight to the App Group cache, then reloads complications.
///
/// Flow:
///   1. `start()` creates a PKPushRegistry for `.complication` — watchOS hands
///      us a device token (distinct from any notification token).
///   2. The token is uploaded to the server via POST /api/push/register-watch
///      as `watchComplicationToken` (authenticated with the scoped watch
///      token from the watch Keychain — see registerTokenIfPossible for the
///      allowlist caveat that now applies to this call).
///   3. When the server sends an `apns-push-type: complication` push, watchOS
///      wakes us in the background, `didReceiveIncomingPushWith` writes the
///      glucose to the App Group, and WidgetCenter reloads the complication —
///      these reloads are granted by the push itself (~50/day budget, managed
///      server-side).
final class ComplicationPushManager: NSObject, PKPushRegistryDelegate {
    static let shared = ComplicationPushManager()

    private let sharedDefaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")
    private let apiBase = "https://linkloop-9l3x.onrender.com/api"
    private var registry: PKPushRegistry?

    private override init() {
        super.init()
    }

    /// Idempotent — safe to call on every launch / foreground.
    func start() {
        if registry == nil {
            let registry = PKPushRegistry(queue: .main)
            registry.delegate = self
            registry.desiredPushTypes = [.complication]
            self.registry = registry
        }
        // Retry upload in case the auth token arrived after the PushKit token
        registerTokenIfPossible()
    }

    // MARK: - PKPushRegistryDelegate

    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        guard type == .complication else { return }
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        sharedDefaults?.set(token, forKey: "complication_pushToken")
        print("[ComplicationPush] Got PushKit token")
        registerTokenIfPossible()
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .complication else { return }
        sharedDefaults?.removeObject(forKey: "complication_pushToken")
        sharedDefaults?.removeObject(forKey: "complication_pushTokenRegistered")
        print("[ComplicationPush] PushKit token invalidated")
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        guard type == .complication else { completion(); return }
        sharedDefaults?.set(Date().timeIntervalSince1970, forKey: "push_last_received")
        // The server already rations these pushes (~45/day, 20+ min apart)
        // and sends them only for a new reading; a re-delivered duplicate
        // earns no redraw.
        if let priority = applyGlucosePayload(payload.dictionaryPayload) {
            ReloadThrottler.reload(priority)
            print("[ComplicationPush] Applied pushed glucose")
        }
        // Pump numbers change about hourly, so piggyback a pump refresh on the
        // push at most every 10 minutes; this keeps the pump line current with
        // the phone away. The push is completed once it finishes (10s timeout).
        Task {
            await refreshPumpIfDue()
            completion()
        }
    }

    private func refreshPumpIfDue() async {
        guard let token = WatchTokenStore.load(), !token.isEmpty else { return }
        let last = sharedDefaults?.double(forKey: "pump_last_fetch") ?? 0
        guard Date().timeIntervalSince1970 - last > 10 * 60 else { return }
        sharedDefaults?.set(Date().timeIntervalSince1970, forKey: "pump_last_fetch")
        _ = await WatchSync.fetchPump(token: token)
    }

    // MARK: - Apply pushed glucose to App Group cache

    /// Returns the redraw priority for a newly stored reading, nil when the
    /// payload was invalid, older than the cache, or already cached.
    private func applyGlucosePayload(_ payload: [AnyHashable: Any]) -> ReloadPriority? {
        guard let value = payload["glucoseValue"] as? Int else { return nil }
        let trend = payload["glucoseTrend"] as? String ?? "stable"
        let timestamp = payload["glucoseTimestamp"] as? String ?? ""

        guard let readingDate = GlucoseReading.parseTimestamp(timestamp) else {
            print("[ComplicationPush] Ignored glucose push with invalid reading timestamp")
            return nil
        }

        if let low = payload["lowThreshold"] as? Int {
            sharedDefaults?.set(low, forKey: "complication_low")
        }
        if let high = payload["highThreshold"] as? Int {
            sharedDefaults?.set(high, forKey: "complication_high")
        }
        // Merge into the cache (keeps sparkline + stats, ignores a reading
        // older than the cached one) instead of replacing glucose_data.json.
        let result = GlucoseCache.record(glucose: value, trend: trend, readingDate: readingDate, source: "apns_push")
        if result != .older {
            let low = sharedDefaults?.object(forKey: "complication_low") as? Int ?? 70
            LocalLowAlert.evaluate(glucose: value, trend: trend, readingDate: readingDate, low: low)
        }
        if case .stored(let priority) = result { return priority }
        return nil
    }

    // MARK: - Upload token to server

    /// Uploads the PushKit token once per (token, authToken) pair.
    private func registerTokenIfPossible() {
        guard let pushToken = sharedDefaults?.string(forKey: "complication_pushToken"),
              !pushToken.isEmpty else { return }
        // Scoped watch token from the watch Keychain (audit P0-2). The server
        // allowlists POST /api/push/register-watch for watch-scoped tokens.
        let authToken = WatchTokenStore.load()
        guard let authToken = authToken, !authToken.isEmpty else {
            print("[ComplicationPush] No auth token yet — will retry on next start()")
            return
        }

        // Skip if this exact token was already registered
        if sharedDefaults?.string(forKey: "complication_pushTokenRegistered") == pushToken {
            return
        }

        guard let url = URL(string: "\(apiBase)/push/register-watch") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "watchComplicationToken": pushToken
        ])

        URLSession.shared.dataTask(with: request) { [weak self] _, response, error in
            if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200 {
                self?.sharedDefaults?.set(pushToken, forKey: "complication_pushTokenRegistered")
                print("[ComplicationPush] Token registered with server")
            } else {
                print("[ComplicationPush] Token registration failed: \(error?.localizedDescription ?? "HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0)")")
            }
        }.resume()
    }
}
