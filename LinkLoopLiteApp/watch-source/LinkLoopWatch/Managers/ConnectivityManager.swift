import Foundation
import WatchConnectivity
import WidgetKit

/// Darwin notification name for cross-process widget refresh
let kGlucoseDataChangedNotification = "com.vibecmd.linkloop.glucoseChanged"

class ConnectivityManager: NSObject, ObservableObject, WCSessionDelegate {
    /// Shared singleton — ensures WCSession is active for background launches
    /// where SwiftUI .onAppear never fires.
    static let shared = ConnectivityManager()

    @Published var isPhoneReachable = false
    @Published var isActivated = false
    @Published var lastPhoneDelivery: Date? = nil
    var onTokenReceived: ((String) -> Void)?
    var onThresholdsReceived: ((Int, Int) -> Void)?
    var onRoleReceived: ((String, String?) -> Void)?  // (role, linkedOwnerId?)
    var onGlucoseReceived: ((Int, String, String) -> Void)?  // (value, trend, timestamp)
    var onPumpReceived: (([String: Any]) -> Void)?
    var onPumpCleared: (() -> Void)?
    var onSignedOut: (() -> Void)?

    private var retryCount = 0
    private let maxRetries = 5
    private var persistentRetryWorkItem: DispatchWorkItem?

    private let sharedDefaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")

    override init() {
        super.init()
        // Activate WCSession immediately so background deliveries
        // (transferCurrentComplicationUserInfo, sendMessage) are received
        // even when the app is launched in the background without UI.
        activate()
    }

    func activate() {
        if WCSession.isSupported() {
            let session = WCSession.default
            session.delegate = self
            session.activate()
        }
    }

    /// Check if we already have a persisted token
    func hasPersistedToken() -> Bool {
        WatchTokenStore.load() != nil
    }

    /// Call this from views to re-check for an existing context (safety net)
    func recheckContext() {
        guard WCSession.default.activationState == .activated else { return }
        let context = WCSession.default.receivedApplicationContext
        if applyRemovals(from: context) { return }
        if let token = context["authToken"] as? String, !token.isEmpty, let usable = usableToken(token) {
            DispatchQueue.main.async {
                self.onTokenReceived?(usable)
            }
        }
        // Thresholds and role do not depend on the token.
        applyThresholds(from: context)
        if context["role"] != nil { applyRole(from: context) }
        if context["glucoseValue"] != nil {
            applyGlucose(from: context)
        }
        applyPump(from: context)
    }

    /// The token to use for an incoming one, or nil when it is dead. A
    /// re-delivered older context must neither install an expired token nor
    /// replace a longer-lived one the watch renewed on its own.
    private func usableToken(_ incoming: String) -> String? {
        if let exp = WatchTokenStore.expiry(of: incoming), exp <= Date() { return nil }
        if let current = WatchTokenStore.load(),
           WatchTokenStore.sameBinding(current, incoming),
           let currentExp = WatchTokenStore.expiry(of: current), currentExp > Date(),
           let incomingExp = WatchTokenStore.expiry(of: incoming), incomingExp < currentExp {
            return current
        }
        return incoming
    }

    /// Ask the phone for a brand-new token after the server rejected ours.
    /// Skips the received context, which can still hold the rejected token.
    func requestFreshToken() {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isReachable else { return }
        WCSession.default.sendMessage(
            ["request": "authToken", "force": true],
            replyHandler: { reply in
                if let token = reply["authToken"] as? String, let usable = self.usableToken(token) {
                    DispatchQueue.main.async {
                        self.persistToken(usable)
                        self.onTokenReceived?(usable)
                    }
                }
            },
            errorHandler: { error in
                print("[Watch] Fresh token request failed: \(error.localizedDescription)")
            })
    }

    /// Pump summary pushed by the phone (display values only).
    private func applyPump(from payload: [String: Any]) {
        guard let pump = payload["pump"] as? [String: Any] else { return }
        DispatchQueue.main.async {
            if let onPumpReceived = self.onPumpReceived {
                onPumpReceived(pump)
            } else if PumpCache.save(pump) {
                // Background launch without UI: cache it and redraw directly.
                ReloadThrottler.reload(.pump)
            }
        }
    }

    /// Phone-side events that remove data: a pump disconnect, or a sign-out.
    /// Each carries a timestamp and is handled once, so a context that is
    /// re-delivered later does not wipe data that arrived after it.
    /// Returns true when the account signed out (callers then stop applying
    /// the rest of that payload).
    @discardableResult
    private func applyRemovals(from payload: [String: Any]) -> Bool {
        let key = "watch_last_removal"
        let handled = UserDefaults.standard.double(forKey: key)
        var signedOut = false

        if let stamp = payload["signedOutAt"] as? Double, stamp > handled {
            UserDefaults.standard.set(stamp, forKey: key)
            WatchTokenStore.clear(reason: "phone_signout")
            GlucoseCache.reset()
            DispatchQueue.main.async {
                if let onSignedOut = self.onSignedOut {
                    onSignedOut()
                } else {
                    UserDefaults.standard.removeObject(forKey: "linkloop_linked_owner_id")
                    ReloadThrottler.reloadNow()
                }
            }
            signedOut = true
        } else if let stamp = payload["pumpClearedAt"] as? Double, stamp > handled {
            UserDefaults.standard.set(stamp, forKey: key)
            PumpCache.clear()
            DispatchQueue.main.async {
                if let onPumpCleared = self.onPumpCleared {
                    onPumpCleared()
                } else {
                    ReloadThrottler.reloadNow()
                }
            }
        }
        return signedOut
    }

    /// Keep the SwiftUI background task alive while WatchConnectivity drains
    /// pending transfers. watchOS may launch us without ever constructing
    /// the visible UI; applyGlucose asks the ledger for any redraw itself.
    func processBackgroundTransfers() async {
        activate()
        let deadline = Date().addingTimeInterval(8)
        repeat {
            recheckContext()
            if WCSession.default.activationState == .activated,
               !WCSession.default.hasContentPending {
                break
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
        } while Date() < deadline
        recheckContext()
    }

    func requestToken() {
        guard WCSession.default.activationState == .activated else { return }

        // First: check if there's already a received applicationContext with a token
        let context = WCSession.default.receivedApplicationContext
        if let token = context["authToken"] as? String, !token.isEmpty, let usable = usableToken(token) {
            persistToken(usable)
            DispatchQueue.main.async {
                self.onTokenReceived?(usable)
            }
            applyThresholds(from: context)
            applyRole(from: context)
            return
        }

        // Second: check if a scoped token is already persisted in the Keychain
        if let savedToken = WatchTokenStore.load(), !savedToken.isEmpty, usableToken(savedToken) != nil {
            DispatchQueue.main.async {
                self.retryCount = 0
                self.onTokenReceived?(savedToken)
            }
            return
        }

        // Third: try real-time message if phone is reachable
        guard WCSession.default.isReachable else {
            // Phone not reachable — schedule persistent retry with longer intervals
            schedulePersistentRetry()
            return
        }

        WCSession.default.sendMessage(
            ["request": "authToken"],
            replyHandler: { reply in
                if let token = reply["authToken"] as? String, let usable = self.usableToken(token) {
                    DispatchQueue.main.async {
                        self.retryCount = 0
                        self.persistToken(usable)
                        self.onTokenReceived?(usable)
                    }
                }
            },
            errorHandler: { error in
                print("[Watch] Token request failed: \(error.localizedDescription)")
                self.schedulePersistentRetry()
            })
    }

    /// Ask the paired iPhone for an immediate authoritative server refresh.
    /// The Watch still performs its own API refresh, so this is additive rather
    /// than a single point of failure.
    func requestLatestGlucose() {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isReachable else { return }
        WCSession.default.sendMessage(
            ["request": "latestGlucose", "requestedAt": Date().timeIntervalSince1970],
            replyHandler: nil,
            errorHandler: { error in
                print("[Watch] Latest glucose request failed: \(error.localizedDescription)")
            }
        )
    }

    /// Persist the scoped watch token in the watch Keychain ONLY (audit
    /// P0-2) — never UserDefaults or the App Group. Also sweep any legacy
    /// plaintext copy left behind by older builds.
    private func persistToken(_ token: String) {
        WatchTokenStore.save(token, reason: "phone_context")
        WatchTokenStore.migrateLegacyPlaintextTokens()
    }

    private func schedulePersistentRetry() {
        guard retryCount < maxRetries else {
            // After initial burst, use longer retry intervals (every 30 seconds)
            scheduleLongerRetry()
            return
        }
        retryCount += 1
        let delay = Double(retryCount) * 2.0  // 2s, 4s, 6s, 8s, 10s
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            self?.requestToken()
        }
    }

    private func scheduleLongerRetry() {
        // Cancel any existing persistent retry
        persistentRetryWorkItem?.cancel()

        let workItem = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            // Check if we have a token now
            if WCSession.default.receivedApplicationContext["authToken"] != nil ||
               WatchTokenStore.load() != nil {
                self.requestToken()
            } else {
                // Schedule next retry
                self.scheduleLongerRetry()
            }
        }
        persistentRetryWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + 30.0, execute: workItem)
    }

    func cancelPersistentRetry() {
        persistentRetryWorkItem?.cancel()
        persistentRetryWorkItem = nil
    }

    private func applyThresholds(from context: [String: Any]) {
        if let unit = context["glucoseUnit"] as? String, GlucoseUnit.store(unit) {
            ReloadThrottler.reloadNow()
            DispatchQueue.main.async { self.objectWillChange.send() }
        }
        if let low = context["lowThreshold"] as? Int,
            let high = context["highThreshold"] as? Int
        {
            UserDefaults.standard.set(low, forKey: "linkloop_low_threshold")
            UserDefaults.standard.set(high, forKey: "linkloop_high_threshold")
            // Also write to App Group so the Widget Extension (complication) can read them
            if let defaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch") {
                defaults.set(low, forKey: "complication_low")
                defaults.set(high, forKey: "complication_high")
            }
            DispatchQueue.main.async {
                self.onThresholdsReceived?(low, high)
            }
        }
    }

    private func applyRole(from context: [String: Any]) {
        let role = context["role"] as? String ?? "warrior"
        let linkedOwnerId = context["linkedOwnerId"] as? String
        // The role callback (GlucoseManager.setRole) owns persistence, so it can
        // compare against the previous patient before anything is overwritten.
        DispatchQueue.main.async {
            if let onRoleReceived = self.onRoleReceived {
                onRoleReceived(role, linkedOwnerId)
            } else {
                // Background launch without UI: persist directly.
                UserDefaults.standard.set(role, forKey: "linkloop_user_role")
                if let ownerId = linkedOwnerId {
                    UserDefaults.standard.set(ownerId, forKey: "linkloop_linked_owner_id")
                } else {
                    UserDefaults.standard.removeObject(forKey: "linkloop_linked_owner_id")
                }
                if let defaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch") {
                    defaults.set(role, forKey: "complication_role")
                    if let ownerId = linkedOwnerId {
                        defaults.set(ownerId, forKey: "complication_linkedOwnerId")
                    } else {
                        defaults.removeObject(forKey: "complication_linkedOwnerId")
                    }
                }
            }
        }
    }

    /// Extract and apply glucose data pushed from the iPhone.
    /// Writes to App Group UserDefaults and reloads complications.
    private func applyGlucose(from payload: [String: Any]) {
        guard let value = payload["glucoseValue"] as? Int else { return }
        let trend = payload["glucoseTrend"] as? String ?? "stable"
        let timestamp = payload["glucoseTimestamp"] as? String ?? ""

        guard let reading = GlucoseReading.parseTimestamp(timestamp) else {
            print("[Watch] Ignored glucose push with invalid reading timestamp")
            return
        }

        // Merge into the shared cache the complications render. This ignores a
        // reading older than the cached one (replayed contexts and queued
        // transfers arrive out of order) and keeps the sparkline and stats.
        switch GlucoseCache.record(glucose: value, trend: trend, readingDate: reading, source: "wcSession") {
        case .older:
            print("[Watch] Ignored older pushed glucose: \(value)")
            return
        case .duplicate:
            // Same reading again (a re-delivered context): nothing to redraw.
            LocalLowAlert.notePhoneDelivery()
            DispatchQueue.main.async { self.lastPhoneDelivery = Date() }
            return
        case .stored(let priority):
            print("[Watch] Persisted pushed glucose: \(value) \(trend) at \(reading)")
            // Notify GlucoseManager - it will handle widget reload via persistForComplication()
            LocalLowAlert.notePhoneDelivery()
            DispatchQueue.main.async {
                self.lastPhoneDelivery = Date()
                self.onGlucoseReceived?(value, trend, timestamp)
            }
            // Background launches have no GlucoseManager; ask for the redraw
            // here. In the foreground persistForComplication asks again and
            // the ledger's floor collapses the pair into one.
            ReloadThrottler.reload(priority)
        }

        print("[Watch] Received glucose push: \(value) \(trend)")
    }

    // MARK: - WCSessionDelegate
    func session(
        _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        DispatchQueue.main.async {
            self.isActivated = activationState == .activated
            self.isPhoneReachable = session.isReachable
        }
        if activationState == .activated {
            requestToken()
            // Delayed re-check in case callbacks weren't wired yet at first attempt
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
                guard let self = self else { return }
                // If still no token delivered, try again
                let context = WCSession.default.receivedApplicationContext
                if let token = context["authToken"] as? String, !token.isEmpty,
                   let usable = self.usableToken(token) {
                    self.onTokenReceived?(usable)
                    self.applyThresholds(from: context)
                    self.applyRole(from: context)
                }
                self.applyPump(from: context)
            }
        }
    }

    func session(
        _ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]
    ) {
        // Cancel any pending retries since we got context
        cancelPersistentRetry()
        retryCount = 0

        if applyRemovals(from: applicationContext) { return }
        if let token = applicationContext["authToken"] as? String, let usable = usableToken(token) {
            persistToken(usable)
            DispatchQueue.main.async {
                self.onTokenReceived?(usable)
            }
        }
        applyThresholds(from: applicationContext)
        applyRole(from: applicationContext)
        if applicationContext["glucoseValue"] != nil {
            applyGlucose(from: applicationContext)
        }
        applyPump(from: applicationContext)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        if applyRemovals(from: message) { return }
        if let token = message["authToken"] as? String, let usable = usableToken(token) {
            DispatchQueue.main.async {
                self.onTokenReceived?(usable)
            }
        }
        // Handle glucose pushes from iPhone
        if message["glucoseValue"] != nil {
            applyGlucose(from: message)
        }
        applyPump(from: message)
    }

    /// Handle transferCurrentComplicationUserInfo from iPhone (guaranteed delivery for complications)
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        print("[Watch] Received userInfo: \(userInfo.keys.joined(separator: ", "))")
        if userInfo["glucoseValue"] != nil {
            applyGlucose(from: userInfo)
        } else {
            print("[Watch] userInfo had no glucoseValue - keys: \(userInfo)")
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async {
            self.isPhoneReachable = session.isReachable
        }
        if session.isReachable {
            requestToken()
            requestLatestGlucose()
        }
    }
}
