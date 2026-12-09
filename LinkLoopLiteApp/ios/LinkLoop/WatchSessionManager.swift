import Foundation
import Security
import WatchConnectivity

/// iPhone-side WCSession delegate that responds to Watch requests
/// and pushes auth tokens + thresholds via applicationContext.
///
/// Token flow (audit P0-2 / overhaul A1): the account token is read from
/// the Keychain (expo-secure-store) and used ONLY on this phone to mint a
/// short-lived, scoped watch token via POST /api/watch/exchange-token.
/// Only that scoped token (24h, glucose-read + alert-ack, bound to one
/// patient) is ever sent to the Watch, where it is stored in the watch
/// Keychain. The account token itself is never sent over WCSession and
/// never written to the App Group.
class WatchSessionManager: NSObject, WCSessionDelegate {
    static let shared = WatchSessionManager()

    /// Timer that periodically pushes fresh glucose to the Watch
    private var glucosePushTimer: Timer?

    /// Track last complication transfer to rate-limit (Apple allows ~50/day)
    private var lastComplicationTransferDate: Date = .distantPast

    /// Track last glucose value sent via complication transfer to avoid duplicate pushes
    private var lastComplicationGlucoseValue: Int?

    /// Cached watch-scoped token (audit P0-2): minted from the account token
    /// via POST /api/watch/exchange-token, 24-hour lifetime, kept in memory
    /// only. The account token is NEVER sent to the Watch and NEVER written
    /// to the App Group (the App Group token write that used to live here
    /// is gone; the Watch stores the scoped token in its Keychain).
    private var cachedWatchToken: String?
    private var cachedWatchTokenExpiry: Date?
    private var cachedWatchTokenMintedAt: Date = .distantPast
    /// What the cached token was minted for: the account token plus the
    /// patient being followed. A different login, or a caregiver switching
    /// warriors, must never be served the previous token from the cache.
    private var cachedWatchTokenBinding: String?

    /// Watch tokens last 7 days. Re-mint once less than this remains so the
    /// Watch always holds a token that outlives a few days without the phone.
    private let watchTokenRenewMargin: TimeInterval = 2 * 24 * 60 * 60
    private let watchTokenTTLFallback: TimeInterval = 7 * 24 * 60 * 60

    /// updateApplicationContext REPLACES the whole context, so every writer
    /// does read-merge-write on this serial queue. Without it, a context push
    /// (token/thresholds) and a glucose push racing each other erased one
    /// another's keys and the Watch saw missing or stale data.
    private let contextQueue = DispatchQueue(label: "com.vibecmd.linkloop.watchContext")

    /// Newest reading already delivered, so duplicate triggers (JS refresh,
    /// timer, background task, Watch request) do not re-send the same value
    /// down three channels and queue stale transfers.
    private var lastDeliveredReadingDate: Date?
    private var lastDeliveredAt: Date = .distantPast

    private override init() {
        super.init()
    }

    // MARK: - Activation

    func activate() {
        guard WCSession.isSupported() else {
            print("[WatchSession] WCSession not supported on this device")
            return
        }
        let session = WCSession.default
        session.delegate = self
        session.activate()
        print("[WatchSession] WCSession activating…")
    }

    // MARK: - Push context to Watch

    /// Mint (or reuse) the watch-scoped token. The account token is used
    /// only as the Authorization header for this one exchange call, here on
    /// the phone; it never leaves the device. Reused until 5 minutes
    /// before the renew margin, then re-minted. On failure the completion gets nil
    /// and callers push what they can without a token — the Watch keeps
    /// its current Keychain token and cached data in the meantime.
    func exchangeWatchToken(force: Bool = false, completion: @escaping (String?) -> Void) {
        guard let accountToken = readAuthToken() else {
            // Signed out: nothing may be served from the cache.
            cachedWatchToken = nil
            completion(nil)
            return
        }
        let binding = currentTokenBinding(accountToken: accountToken)
        if cachedWatchTokenBinding != binding {
            cachedWatchToken = nil
            cachedWatchTokenExpiry = nil
        }
        let recentlyMinted = Date().timeIntervalSince(cachedWatchTokenMintedAt) < 120
        if let token = cachedWatchToken, let expiry = cachedWatchTokenExpiry,
           recentlyMinted || (!force && expiry.timeIntervalSinceNow > watchTokenRenewMargin) {
            completion(token)
            return
        }
        guard let url = URL(string: "https://linkloop-9l3x.onrender.com/api/watch/exchange-token") else {
            completion(nil)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(accountToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 15

        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let data = data, error == nil,
                  let httpResponse = response as? HTTPURLResponse,
                  httpResponse.statusCode == 200,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let watchToken = json["watchToken"] as? String, !watchToken.isEmpty else {
                print("[WatchSession] Watch token exchange failed: \(error?.localizedDescription ?? "HTTP error")")
                completion(nil)
                return
            }
            self?.cachedWatchToken = watchToken
            self?.cachedWatchTokenBinding = binding
            self?.cachedWatchTokenMintedAt = Date()
            if let expiresAt = json["expiresAt"] as? String {
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                self?.cachedWatchTokenExpiry = formatter.date(from: expiresAt)
                    ?? ISO8601DateFormatter().date(from: expiresAt)
            }
            if self?.cachedWatchTokenExpiry == nil {
                self?.cachedWatchTokenExpiry = Date(timeIntervalSinceNow: self?.watchTokenTTLFallback ?? 24 * 60 * 60)
            }
            print("[WatchSession] Exchanged for a scoped watch token")
            completion(watchToken)
        }.resume()
    }

    private func currentTokenBinding(accountToken: String) -> String {
        var patient = ""
        if let json = readAsyncStorageValue(forKey: "cachedUser"),
           let data = json.data(using: .utf8),
           let user = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            patient = (user["activeViewingId"] as? String) ?? (user["linkedOwnerId"] as? String) ?? ""
        }
        return "\(accountToken)|\(patient)"
    }

    /// Send the scoped watch token + thresholds to the Watch via applicationContext.
    /// applicationContext is persisted and delivered even if the Watch app isn't running.
    func pushContextToWatch() {
        guard WCSession.default.activationState == .activated else {
            print("[WatchSession] Session not activated, skipping context push")
            return
        }
        guard WCSession.default.isWatchAppInstalled else {
            print("[WatchSession] Watch app not installed, skipping context push")
            return
        }

        // Exchange first, then push. The Watch receives ONLY the scoped
        // token (under the same "authToken" key it already parses); the
        // account token never crosses to the Watch or the App Group.
        exchangeWatchToken { [weak self] watchToken in
            guard let self = self else { return }
            var context: [String: Any] = [:]
            var staleKeys: [String] = []

            if let watchToken = watchToken {
                context["authToken"] = watchToken
            }

            // Read thresholds from cached user profile
            if let cachedUserJSON = self.readAsyncStorageValue(forKey: "cachedUser"),
                let data = cachedUserJSON.data(using: .utf8),
                let user = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            {
                if let low = user["lowThreshold"] as? Int {
                    context["lowThreshold"] = low
                }
                if let high = user["highThreshold"] as? Int {
                    context["highThreshold"] = high
                }
                // Display unit (mg/dL or mmol/L); readings always stay mg/dL.
                if let settings = user["settings"] as? [String: Any],
                   let unit = settings["glucoseUnit"] as? String {
                    context["glucoseUnit"] = unit == "mmol" ? "mmol" : "mgdl"
                }
                // Push role + linkedOwnerId so Watch knows if this is a warrior or member
                if let role = user["role"] as? String {
                    context["role"] = role
                }
                if let linkedOwnerId = user["linkedOwnerId"] as? String {
                    context["linkedOwnerId"] = linkedOwnerId
                } else {
                    // Merging would otherwise keep a previous link alive.
                    staleKeys.append("linkedOwnerId")
                }
                // Also check nested settings for thresholds
                if let settings = user["settings"] as? [String: Any] {
                    if context["lowThreshold"] == nil, let low = settings["lowThreshold"] as? Int {
                        context["lowThreshold"] = low
                    }
                    if context["highThreshold"] == nil, let high = settings["highThreshold"] as? Int {
                        context["highThreshold"] = high
                    }
                }
            }

            guard !context.isEmpty else {
                print("[WatchSession] No context data to push")
                return
            }

            // Merge into the existing context so glucose and pump keys from
            // earlier pushes survive. pushTimestamp keeps the dictionary
            // "new" (updateApplicationContext is a no-op for identical ones).
            context["pushTimestamp"] = Date().timeIntervalSince1970
            self.mergeIntoContext(context, removing: staleKeys)
        }
    }

    /// Serialized read-merge-write of the application context.
    private func mergeIntoContext(_ updates: [String: Any], removing: [String] = []) {
        contextQueue.async {
            guard WCSession.default.activationState == .activated else { return }
            var merged = WCSession.default.applicationContext
            removing.forEach { merged.removeValue(forKey: $0) }
            updates.forEach { merged[$0.key] = $0.value }
            do {
                try WCSession.default.updateApplicationContext(merged)
                print("[WatchSession] Pushed context to Watch: \(updates.keys.sorted().joined(separator: ", "))")
            } catch {
                print("[WatchSession] Failed to push context: \(error)")
            }
        }
    }

    // MARK: - Live Glucose Push to Watch

    /// Start a repeating timer that pushes fresh glucose data to the Watch every ~60 seconds.
    /// Called when the app becomes active. The Watch receives it instantly via sendMessage
    /// (if reachable) or via complicationUserInfo (guaranteed delivery for complications).
    func startGlucosePushTimer() {
        stopGlucosePushTimer()
        // Push immediately, then every 5 minutes (CGM only updates every 5 min)
        pushGlucoseToWatch()
        glucosePushTimer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in
            self?.pushGlucoseToWatch()
        }
        print("[WatchSession] Glucose push timer started (300s interval)")
    }

    /// Stop the timer when the app goes to the background.
    func stopGlucosePushTimer() {
        glucosePushTimer?.invalidate()
        glucosePushTimer = nil
    }

    /// Push the latest glucose reading to the Watch so it can update complications in real time.
    /// Fetches directly from the LinkLoop server (same API the Watch uses), then sends via:
    ///   1. sendMessage — instant delivery if Watch is reachable
    ///   2. transferCurrentComplicationUserInfo — guaranteed delivery, wakes widget extension
    /// - Parameter completion: Called when the push finishes (or fails). Used by BGTask handler.
    func pushGlucoseToWatch(completion: (() -> Void)? = nil) {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isWatchAppInstalled else {
            completion?()
            return
        }

        guard let token = readAuthToken() else {
            print("[WatchSession] No auth token for glucose push")
            completion?()
            return
        }

        // Keep the Watch's scoped token fresh on every push. This is a cache
        // hit until the renew margin, so it costs nothing most of the time,
        // but it means background wakes (BGTask) also renew an aging token
        // instead of letting it lapse while the app is closed.
        exchangeWatchToken { [weak self] _ in
            self?.fetchAndDeliverGlucose(accountToken: token, completion: completion)
        }
    }

    private func fetchAndDeliverGlucose(accountToken token: String, completion: (() -> Void)?) {
        // Determine the correct endpoint based on user role
        var endpoint = "/glucose/latest"
        if let cachedUserJSON = readAsyncStorageValue(forKey: "cachedUser"),
           let data = cachedUserJSON.data(using: .utf8),
           let user = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let role = user["role"] as? String ?? "warrior"
            if role == "member", let ownerId = user["linkedOwnerId"] as? String {
                endpoint = "/glucose/member-view/\(ownerId)?hours=1"
            }
        }

        let urlString = "https://linkloop-9l3x.onrender.com/api\(endpoint)"
        guard let url = URL(string: urlString) else {
            completion?()
            return
        }

        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10

        URLSession.shared.dataTask(with: request) { [weak self] responseData, response, error in
            guard let responseData = responseData, error == nil,
                  let httpResponse = response as? HTTPURLResponse,
                  httpResponse.statusCode == 200 else {
                print("[WatchSession] Glucose fetch failed: \(error?.localizedDescription ?? "HTTP error")")
                completion?()
                return
            }

            do {
                let json = try JSONSerialization.jsonObject(with: responseData)
                var value: Int?
                var trend: String = "stable"
                var timestamp: String = ""

                if let envelope = json as? [String: Any],
                   let readings = envelope["readings"] as? [[String: Any]],
                   let latest = readings.first {
                    // /glucose/member-view returns { readings: [{...}, ...] }
                    value = latest["value"] as? Int
                    trend = latest["trend"] as? String ?? "stable"
                    timestamp = latest["timestamp"] as? String ?? latest["readAt"] as? String ?? ""
                } else if let envelope = json as? [String: Any],
                          let latest = envelope["latest"] as? [String: Any] {
                    // Alternative envelope: { latest: {...}, stats: {...}, ... }
                    value = latest["value"] as? Int
                    trend = latest["trend"] as? String ?? "stable"
                    timestamp = latest["timestamp"] as? String ?? latest["readAt"] as? String ?? ""
                } else if let reading = json as? [String: Any] {
                    // /glucose/latest returns a single reading object
                    value = reading["value"] as? Int
                    trend = reading["trend"] as? String ?? "stable"
                    timestamp = reading["timestamp"] as? String ?? reading["readAt"] as? String ?? ""
                }

                guard let glucoseValue = value else {
                    print("[WatchSession] No glucose value in response")
                    completion?()
                    return
                }

                self?.deliverGlucoseToWatch(value: glucoseValue, trend: trend, timestamp: timestamp)
                completion?()
            } catch {
                print("[WatchSession] JSON parse error: \(error)")
                completion?()
            }
        }.resume()
    }

    private static func parseReadingDate(_ timestamp: String) -> Date? {
        guard !timestamp.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
    }

    /// Entry point for readings the JS layer already has (see
    /// LinkLoopWidgetBridge.pushGlucoseToWatch). `epochSeconds` is the
    /// reading time.
    func deliverGlucoseToWatch(value: Int, trend: String, epochSeconds: Double) {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let stamp = epochSeconds > 0 ? iso.string(from: Date(timeIntervalSince1970: epochSeconds)) : ""
        deliverGlucoseToWatch(value: value, trend: trend, timestamp: stamp)
    }

    func deliverGlucoseToWatch(value: Int, trend: String, timestamp: String) {
        let readingDate = WatchSessionManager.parseReadingDate(timestamp)

        // Never send an older reading than one already delivered, and do not
        // repeat the same reading within 4 minutes (it only queues duplicate
        // transfers). A repeat after 4 minutes is still sent: it refreshes
        // the Watch's "last sync" and its staleness clock.
        if let readingDate = readingDate, let last = lastDeliveredReadingDate {
            if readingDate < last { return }
            if readingDate == last && Date().timeIntervalSince(lastDeliveredAt) < 240 { return }
        }
        if let readingDate = readingDate {
            lastDeliveredReadingDate = readingDate
        }
        lastDeliveredAt = Date()

        let payload: [String: Any] = [
            "glucoseValue": value,
            "glucoseTrend": trend,
            "glucoseTimestamp": timestamp,
            "pushTime": Date().timeIntervalSince1970
        ]

        // Channel 1: Real-time message (instant if Watch is reachable)
        if WCSession.default.isReachable {
            WCSession.default.sendMessage(payload, replyHandler: nil) { error in
                print("[WatchSession] sendMessage glucose error: \(error.localizedDescription)")
            }
            print("[WatchSession] Sent glucose via sendMessage: \(value) \(trend)")
        }

        // Channel 2: Latest-state application context. Unlike queued user-info
        // transfers, this coalesces to one authoritative reading, so a Watch
        // that wakes later never has to replay stale readings before reaching
        // the newest value. It also triggers a background WatchConnectivity
        // task on watchOS. Merged, so token/threshold/pump keys survive.
        var contextUpdates = payload
        // Scoped watch token only (audit P0-2) — never the account token.
        if let watchToken = cachedWatchToken {
            contextUpdates["authToken"] = watchToken
        }
        mergeIntoContext(contextUpdates)

        // Channel 3: Complication user info (budgeted background delivery).
        // Apple allows ~50/day against 288 readings a day. The watch's own
        // ledger redraws routinely every 10 minutes from the context above,
        // so this budget is spent only where the face must move at once: a
        // zone change, an urgent value, or a 15-minute gap as a heartbeat
        // that survives even when the watch app is never launched.
        let timeSinceLastTransfer = Date().timeIntervalSince(lastComplicationTransferDate)
        let context = WCSession.default.applicationContext
        let low = context["lowThreshold"] as? Int ?? 70
        let high = context["highThreshold"] as? Int ?? 180
        func zone(_ v: Int) -> Int { v < low ? -1 : (v > high ? 1 : 0) }
        let urgent = value < 55 || value > 250
            || lastComplicationGlucoseValue.map { zone($0) != zone(value) } ?? true
        let shouldTransfer = urgent ? timeSinceLastTransfer >= 180 : timeSinceLastTransfer >= 15 * 60

        if shouldTransfer && WCSession.default.remainingComplicationUserInfoTransfers > 0 {
            WCSession.default.transferCurrentComplicationUserInfo(payload)
            lastComplicationTransferDate = Date()
            lastComplicationGlucoseValue = value
            print("[WatchSession] Transferred complication info: \(value) \(trend) (remaining: \(WCSession.default.remainingComplicationUserInfoTransfers))")
        } else {
            // Budget exhausted: the application context above already carries
            // the reading, and the Watch's own API refresh covers the rest.
            // Queueing transferUserInfo here only built a backlog of stale
            // readings for the Watch to replay.
            print("[WatchSession] Complication transfer skipped (remaining: \(WCSession.default.remainingComplicationUserInfoTransfers), shouldTransfer: \(shouldTransfer))")
        }
    }

    // MARK: - Pump to Watch

    /// Send the Tandem pump summary (built by pumpWidgetPayload.js, display
    /// values only) to the Watch. It rides in the merged application context
    /// under "pump", so the Watch gets the latest even if it wakes later, and
    /// over sendMessage when reachable. The Watch writes it to the App Group
    /// and reloads the complications.
    func deliverPumpToWatch(_ rawPump: [String: Any]) {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isWatchAppInstalled else { return }
        // The JS payload uses null for values the pump has not reported, which
        // JSONSerialization turns into NSNull. WatchConnectivity accepts only
        // property-list types and rejects the WHOLE dictionary otherwise, so
        // missing values are dropped (the Watch reads a missing key as nil).
        let pump = rawPump.filter { !($0.value is NSNull) }
        mergeIntoContext(["pump": pump, "pumpPushTime": Date().timeIntervalSince1970])
        if WCSession.default.isReachable {
            WCSession.default.sendMessage(["pump": pump], replyHandler: nil) { error in
                print("[WatchSession] sendMessage pump error: \(error.localizedDescription)")
            }
        }
    }

    /// The pump was disconnected: remove it from the Watch app and complications.
    func clearPumpOnWatch() {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isWatchAppInstalled else { return }
        let stamp = Date().timeIntervalSince1970
        mergeIntoContext(["pumpClearedAt": stamp], removing: ["pump", "pumpPushTime"])
        if WCSession.default.isReachable {
            WCSession.default.sendMessage(["pumpClearedAt": stamp], replyHandler: nil, errorHandler: nil)
        }
    }

    /// The account signed out (or was removed): the Watch must stop showing
    /// this account's data and drop its token. Watch tokens last 7 days, so
    /// leaving them behind is not an option.
    func clearWatch() {
        cachedWatchToken = nil
        cachedWatchTokenExpiry = nil
        cachedWatchTokenBinding = nil
        lastDeliveredReadingDate = nil
        guard WCSession.default.activationState == .activated,
              WCSession.default.isWatchAppInstalled else { return }
        let stamp = Date().timeIntervalSince1970
        mergeIntoContext(
            ["signedOutAt": stamp],
            removing: ["authToken", "glucoseValue", "glucoseTrend", "glucoseTimestamp", "pushTime",
                       "pump", "pumpPushTime", "role", "linkedOwnerId", "lowThreshold", "highThreshold"])
        if WCSession.default.isReachable {
            WCSession.default.sendMessage(["signedOutAt": stamp], replyHandler: nil, errorHandler: nil)
        }
    }

    // MARK: - Read from AsyncStorage (manifest.json)

    /// Reads the auth token. The app stores it in the Keychain via
    /// expo-secure-store (service "linkloop", account "authToken",
    /// accessibility AfterFirstUnlock so background tasks can read it).
    /// Falls back to the legacy AsyncStorage manifest for older installs.
    func readAuthToken() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "linkloop",
            kSecAttrAccount as String: "authToken",
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
           let data = result as? Data,
           let token = String(data: data, encoding: .utf8),
           !token.isEmpty {
            return token
        }
        // Legacy fallback — token from builds before the SecureStore migration
        return readAsyncStorageValue(forKey: "authToken")
    }

    /// Reads a value from React Native AsyncStorage's manifest.json file.
    /// RNCAsyncStorage stores key-value pairs in manifest.json.
    /// The manifest format is a JSON dictionary: { "key": "value", ... }
    /// Larger values (where value is null) are stored in individual files named by their key.
    /// Newer versions of RNCAsyncStorage use Library/Application Support/<bundleId>/
    /// instead of Documents/.
    func readAsyncStorageValue(forKey key: String) -> String? {
        // Try the newer path first (Library/Application Support/<bundleId>/)
        let appSupportPaths = NSSearchPathForDirectoriesInDomains(
            .applicationSupportDirectory, .userDomainMask, true
        )
        let documentsPath = NSSearchPathForDirectoriesInDomains(
            .documentDirectory, .userDomainMask, true
        ).first!
        let bundleId = Bundle.main.bundleIdentifier ?? "com.vibecmd.linkloop"

        let candidatePaths: [String] = [
            // Newer RNCAsyncStorage location
            appSupportPaths.first.map { ($0 as NSString).appendingPathComponent(bundleId + "/RCTAsyncLocalStorage_V1") } ?? "",
            // Legacy location
            (documentsPath as NSString).appendingPathComponent("RCTAsyncLocalStorage_V1"),
        ].filter { !$0.isEmpty }

        for storagePath in candidatePaths {
            let manifestPath = (storagePath as NSString).appendingPathComponent("manifest.json")
            guard FileManager.default.fileExists(atPath: manifestPath),
                  let data = FileManager.default.contents(atPath: manifestPath)
            else { continue }

            // Try parsing as dictionary first (newer format: { "key": "value", ... })
            if let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let value = dict[key] as? String {
                    return value
                }
                // Value might be null in dict — check for separate file
                if dict.keys.contains(key) {
                    let filePath = (storagePath as NSString).appendingPathComponent(key)
                    if let fileData = FileManager.default.contents(atPath: filePath) {
                        return String(data: fileData, encoding: .utf8)
                    }
                }
                continue
            }

            // Fall back to legacy array format: [[key, value], ...]
            if let manifest = try? JSONSerialization.jsonObject(with: data) as? [[Any]] {
                for entry in manifest {
                    guard let entryKey = entry.first as? String, entryKey == key else { continue }
                    if entry.count > 1, let value = entry[1] as? String {
                        return value
                    }
                    let filePath = (storagePath as NSString).appendingPathComponent(key)
                    if let fileData = FileManager.default.contents(atPath: filePath) {
                        return String(data: fileData, encoding: .utf8)
                    }
                }
            }
        }

        print("[WatchSession] Key '\(key)' not found in AsyncStorage")
        return nil
    }

    // MARK: - WCSessionDelegate (required on iOS)

    func session(
        _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        print(
            "[WatchSession] Activation complete: \(activationState.rawValue), error: \(String(describing: error))"
        )
        if activationState == .activated {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                self.pushContextToWatch()
                self.pushGlucoseToWatch()
            }
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {
        print("[WatchSession] Session became inactive")
    }

    func sessionDidDeactivate(_ session: WCSession) {
        print("[WatchSession] Session deactivated, reactivating…")
        WCSession.default.activate()
    }

    // MARK: - Watch → iPhone Messages

    /// Handle sendMessage from Watch (real-time, requires iPhone app in foreground/background)
    func session(
        _ session: WCSession, didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        print("[WatchSession] Received message: \(message.keys.joined(separator: ", "))")

        if let request = message["request"] as? String, request == "authToken" {
            // Reply with the SCOPED watch token, never the account token. The
            // Watch sets force after the server rejected its current token.
            let force = message["force"] as? Bool ?? false
            exchangeWatchToken(force: force) { watchToken in
                if let watchToken = watchToken {
                    replyHandler(["authToken": watchToken])
                    print("[WatchSession] Replied with scoped watch token")
                } else {
                    replyHandler(["error": "no_token"])
                    print("[WatchSession] No watch token available")
                }
            }
            return
        }

        if let request = message["request"] as? String, request == "latestGlucose" {
            // Reply immediately so watchOS does not time out the interactive
            // message, then fetch and publish the authoritative latest reading
            // over all available WatchConnectivity channels.
            replyHandler(["status": "refreshing"])
            pushContextToWatch()
            pushGlucoseToWatch()
            return
        }

        // Default reply
        replyHandler(["status": "received"])
    }

    /// Handle sendMessage without reply handler
    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        print("[WatchSession] Received message (no reply): \(message.keys.joined(separator: ", "))")
    }

    /// Handle applicationContext updates from Watch (unlikely but handle gracefully)
    func session(
        _ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]
    ) {
        print(
            "[WatchSession] Received application context from Watch: \(applicationContext.keys.joined(separator: ", "))"
        )
    }

    /// Handle userInfo transfers from Watch
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        print("[WatchSession] Received user info: \(userInfo.keys.joined(separator: ", "))")
    }

    // MARK: - Watch App State Changes

    func sessionReachabilityDidChange(_ session: WCSession) {
        print("[WatchSession] Reachability changed: \(session.isReachable)")
        if session.isReachable {
            pushContextToWatch()
            pushGlucoseToWatch()
        }
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        print(
            "[WatchSession] Watch state changed - installed: \(session.isWatchAppInstalled), paired: \(session.isPaired)"
        )
        if session.isWatchAppInstalled {
            pushContextToWatch()
        }
    }
}
