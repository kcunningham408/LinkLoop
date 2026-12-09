import Combine
import Foundation
import WatchKit
import WidgetKit

/// Every complication redraw goes through the shared ReloadLedger, which
/// knows the day's budget across the watch app, its background launches,
/// the PushKit handler and the widget extension. A denied request is not
/// lost: the data is already in the cache and the widget's own timeline
/// policy (also driven by the ledger) picks it up at the next allowed slot.
enum ReloadThrottler {
    /// Rare, user-visible state changes (sign-out, units, pump removed).
    static func reloadNow() {
        reload(.housekeeping)
    }

    @discardableResult
    static func reload(_ priority: ReloadPriority) -> Bool {
        guard ReloadLedger.allow(priority) else {
            print("[ReloadLedger] Deferred \(priority) redraw; next \(ReloadLedger.nextAllowed(for: priority))")
            return false
        }
        WidgetCenter.shared.reloadAllTimelines()
        print("[ReloadLedger] Redraw (\(priority)) · \(ReloadLedger.summary())")
        return true
    }
}


/// The glucose cache the complications render (App Group: defaults + the
/// glucose_data.json file). Phone pushes and background fetches both write
/// here. Both used to REPLACE glucose_data.json with a bare dictionary, which
/// erased the sparkline, average and time-in-range until the app next ran in
/// the foreground. This merges instead, ignores readings older than the cached
/// one, and recomputes stats from the retained readings.
enum GlucoseCache {
    static let groupID = "group.com.vibecmd.linkloop.watch"
    private static let maxRecent = 36

    static var defaults: UserDefaults? { UserDefaults(suiteName: groupID) }

    static var fileURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
            .appendingPathComponent("glucose_data.json")
    }

    static func readFile() -> [String: Any] {
        guard let url = fileURL, let data = try? Data(contentsOf: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return json
    }

    static var cachedReadingTime: TimeInterval {
        defaults?.double(forKey: "complication_timestamp") ?? 0
    }

    enum RecordResult: Equatable {
        case stored(ReloadPriority)
        case duplicate
        case older

        var isStored: Bool { if case .stored = self { return true }; return false }
    }

    /// Fixed clinical bands; a reading past them is always worth a redraw.
    static let urgentLow = 55
    static let urgentHigh = 250

    /// Readings that must reach the face without waiting for the routine
    /// floor: the first reading, a zone change, an urgent value, or a fast
    /// trend while out of range.
    static func priority(previous: Int?, glucose: Int, trend: String, low: Int, high: Int) -> ReloadPriority {
        func zone(_ v: Int) -> Int { v < low ? -1 : (v > high ? 1 : 0) }
        guard let previous = previous else { return .urgent }
        if glucose < urgentLow || glucose > urgentHigh { return .urgent }
        if zone(previous) != zone(glucose) { return .urgent }
        if zone(glucose) != 0 && (trend == "rising_fast" || trend == "falling_fast") { return .urgent }
        return .glucose
    }

    /// Record one reading. Writes nothing when it is older than the cached
    /// reading, and reports `.duplicate` when it is the reading already cached
    /// (callers then skip the widget reload).
    @discardableResult
    static func record(glucose: Int, trend: String, readingDate: Date, source: String) -> RecordResult {
        let t = readingDate.timeIntervalSince1970
        let cached = cachedReadingTime
        guard t >= cached else { return .older }
        let previous = defaults?.object(forKey: "complication_glucose") as? Int
        if t == cached, previous == glucose { return .duplicate }

        let low = defaults?.object(forKey: "complication_low") as? Int ?? 70
        let high = defaults?.object(forKey: "complication_high") as? Int ?? 180
        let priority = Self.priority(previous: previous, glucose: glucose, trend: trend, low: low, high: high)

        var json = readFile()
        var recent = (json["recent"] as? [[String: Any]]) ?? []
        if !recent.contains(where: { abs(($0["t"] as? Double ?? 0) - t) < 1 }) {
            recent.append(["t": t, "v": glucose])
            recent.sort { ($0["t"] as? Double ?? 0) < ($1["t"] as? Double ?? 0) }
            if recent.count > maxRecent { recent.removeFirst(recent.count - maxRecent) }
        }
        let values = recent.compactMap { $0["v"] as? Int }
        json["glucose"] = glucose
        json["trend"] = trend
        json["timestamp"] = t
        json["lowThreshold"] = low
        json["highThreshold"] = high
        json["recent"] = recent
        json["dataSource"] = source
        json["updatedAt"] = Date().timeIntervalSince1970
        if !values.isEmpty {
            let count = Double(values.count)
            json["average"] = Int((Double(values.reduce(0, +)) / count).rounded())
            json["tir"] = Int((Double(values.filter { $0 >= low && $0 <= high }.count) / count * 100).rounded())
            json["timeLow"] = Int((Double(values.filter { $0 < low }.count) / count * 100).rounded())
            json["timeHigh"] = Int((Double(values.filter { $0 > high }.count) / count * 100).rounded())
            json["count"] = values.count
        }
        if let url = fileURL, let data = try? JSONSerialization.data(withJSONObject: json) {
            try? data.write(to: url, options: .atomic)
        }

        defaults?.set(glucose, forKey: "complication_glucose")
        defaults?.set(trend, forKey: "complication_trend")
        defaults?.set(t, forKey: "complication_timestamp")
        defaults?.synchronize()
        return .stored(priority)
    }

    /// Forget everything cached (the watch now follows a different patient).
    static func reset() {
        if let url = fileURL { try? FileManager.default.removeItem(at: url) }
        for key in ["complication_glucose", "complication_trend", "complication_timestamp",
                    "complication_average", "complication_tir", "complication_time_low",
                    "complication_time_high", "complication_count"] {
            defaults?.removeObject(forKey: key)
        }
        PumpCache.clear()
    }
}

/// Network helpers shared by the foreground manager and the background
/// refresh, so token renewal and the pump fetch behave the same in both.
enum WatchSync {
    static let apiBase = "https://linkloop-9l3x.onrender.com/api"

    /// Renew the watch token on its own, so a few days without the phone no
    /// longer sign the Watch out. Returns the token to use from now on. A
    /// network error or a rejection leaves the current token untouched —
    /// callers decide what a rejection means (refreshTokenNow below is the
    /// forced variant used after a 401).
    static func refreshTokenIfNeeded(_ token: String) async -> String {
        guard let expiry = WatchTokenStore.expiry(of: token),
              expiry.timeIntervalSinceNow < 3 * 24 * 60 * 60,
              let fresh = await refreshTokenNow(token) else { return token }
        return fresh
    }

    /// Forced renewal attempt, used proactively and as the recovery step
    /// after any 401. The server accepts a still-valid OR an expired watch
    /// token here and refuses only a revoked one (authTokenVersion moved:
    /// password reset / sign-out-everywhere), so a nil result means the
    /// token is truly dead — anything else (offline, server error) also
    /// returns nil, and callers must treat a single nil as "try again
    /// later", not as a sign-out, unless the refresh itself answered
    /// 401/403. `rejected` distinguishes those cases.
    static func refreshTokenNow(_ token: String) async -> String? {
        await refreshTokenWithVerdict(token).token
    }

    static func refreshTokenWithVerdict(_ token: String) async -> (token: String?, rejected: Bool) {
        guard let url = URL(string: "\(apiBase)/watch/refresh") else { return (nil, false) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse else { return (nil, false) }
        if http.statusCode == 401 || http.statusCode == 403 {
            WatchTokenStore.logEvent("refresh_rejected_\(http.statusCode)", reason: "refresh")
            return (nil, true)
        }
        guard http.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let fresh = json["watchToken"] as? String, !fresh.isEmpty else { return (nil, false) }
        WatchTokenStore.save(fresh, reason: "refresh")
        print("[WatchSync] Renewed watch token")
        return (fresh, false)
    }

    enum PumpResult { case updated, unchanged, unauthorized, failed }

    /// Pull the shared pump status for the token's patient and cache it for
    /// the complications. Works with the phone away.
    static func fetchPump(token: String) async -> PumpResult {
        guard let url = URL(string: "\(apiBase)/pump/status") else { return .failed }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse else { return .failed }
        if http.statusCode == 401 { return .unauthorized }
        guard http.statusCode == 200,
              let decoded = try? JSONDecoder().decode(PumpStatusResponse.self, from: data),
              let status = decoded.status else { return .failed }
        let changed = PumpCache.save(PumpCache.json(from: status), requireNewer: true)
        if changed { ReloadThrottler.reload(.pump) }
        return changed ? .updated : .unchanged
    }
}

/// Glucose manager for watchOS with two data paths:
///   1. PRIMARY: iPhone pushes glucose via WCSession (instant, reliable when phone nearby)
///   2. FALLBACK: Direct API polling from the watch (when phone is out of range)
/// No HealthKit, no Dexcom direct access. The complication reads from App Group cache.
@MainActor
class GlucoseManager: ObservableObject {
    // MARK: - Published State
    @Published var currentGlucose: Int? = nil
    @Published var currentTrend: String = "stable"
    @Published var lastReadingDate: Date? = nil
    @Published var stats: GlucoseStats? = nil
    @Published var recentReadings: [GlucoseReading] = []
    @Published var isLoading = false
    @Published var isConnected = false
    @Published var errorMessage: String? = nil
    @Published var activeAlertCount: Int = 0
    @Published var activeAlerts: [WatchAlert] = []
    @Published var ownerName: String? = nil
    @Published var graphHours: Int = 3
    @Published var dataSource: String = "none" // "push", "api"
    @Published var lastSyncAttempt: Date? = nil
    @Published var lastSuccessfulSync: Date? = nil
    @Published var pump: PumpData? = nil

    // MARK: - Configuration
    private let baseURL = "https://linkloop-9l3x.onrender.com/api"

    /// The scoped watch token (24h, glucose-read + alert-ack only, minted by
    /// the phone via POST /api/watch/exchange-token) lives ONLY in the watch
    /// Keychain via WatchTokenStore — never in UserDefaults or the App Group
    /// (audit P0-2). The complication holds no token at all; it renders the
    /// App Group glucose cache this manager maintains.
    private var authToken: String? {
        didSet {
            if let token = authToken {
                WatchTokenStore.save(token)
                isConnected = true
            }
        }
    }

    var lowThreshold: Int = 70
    var highThreshold: Int = 180
    var userRole: String = "warrior"
    var linkedOwnerId: String? = nil

    private var apiPollTimer: Timer?
    private var lastPumpFetch: Date = .distantPast
    private let sharedDefaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")



    /// File URL for sharing glucose data with widget extension
    private var glucoseDataFileURL: URL? {
        guard let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.vibecmd.linkloop.watch") else {
            return nil
        }
        return containerURL.appendingPathComponent("glucose_data.json")
    }

    // MARK: - Init
    init() {
        // Migrate-on-launch: delete any pre-redesign plaintext token from
        // UserDefaults and the App Group, then load the scoped token from
        // the Keychain. The legacy token is NOT adopted (it was a full
        // account token); the phone pushes a fresh scoped token on its
        // next context sync.
        WatchTokenStore.migrateLegacyPlaintextTokens()
        if let savedToken = WatchTokenStore.load() {
            self.authToken = savedToken
            self.isConnected = true
            // Re-save so a token stored before the shared keychain group
            // existed moves into it (init does not fire authToken's didSet);
            // the complication reads it from there.
            WatchTokenStore.save(savedToken)
        }
        if let savedRole = UserDefaults.standard.string(forKey: "linkloop_user_role") {
            self.userRole = savedRole
        }
        self.linkedOwnerId = UserDefaults.standard.string(forKey: "linkloop_linked_owner_id")

        // Restore last known glucose from App Group cache so the UI isn't blank on launch
        restoreFromCache()
        pump = PumpCache.load()
    }

    // MARK: - Auth

    func setAuthToken(_ token: String) {
        self.authToken = token
        ensureActiveDataSource()
    }

    /// A token claimed through explicit pairing approval (PairCodeView):
    /// the one write allowed to replace the stored token unconditionally.
    func acceptPairedToken(_ token: String) {
        WatchTokenStore.saveFromPairing(token)
        self.authToken = token
        ensureActiveDataSource()
    }

    /// Silent recovery after a 401: renew the token against
    /// /api/watch/refresh and report whether the caller should retry.
    /// Returns false WITHOUT touching the stored token when the refresh
    /// could not be completed (offline, server error) — a transient
    /// failure is not a sign-out. Only a refresh the server REJECTED
    /// (revoked token) clears the token, via handleWatchTokenRejected.
    private func recoverFromUnauthorized() async -> Bool {
        guard let current = authToken else { return false }
        let verdict = await WatchSync.refreshTokenWithVerdict(current)
        if let fresh = verdict.token {
            authToken = fresh
            return true
        }
        if verdict.rejected {
            handleWatchTokenRejected()
        }
        return false
    }

    /// The server rejected the watch token AND its renewal (revoked by a
    /// password reset / sign-out-everywhere — authTokenVersion moved).
    /// Drop it from memory and the Keychain and keep showing the last
    /// cached reading; the pairing screen is the honest state now, and
    /// approving the Watch on the phone re-pairs it. No dead token is
    /// retained (P0-2 + P3-8). A bare 401 never lands here directly any
    /// more: apiRequest/apiPost try recoverFromUnauthorized() first.
    func handleWatchTokenRejected() {
        authToken = nil
        WatchTokenStore.clear(reason: "refresh_rejected")
        errorMessage = nil
        // Ask the phone for a fresh token right away instead of waiting for
        // its next scheduled push (no-op when the phone is not reachable).
        ConnectivityManager.shared.requestFreshToken()
        print("[GlucoseManager] Watch token rejected - cleared; requested a fresh one from the phone")
    }

    func setRole(_ role: String, linkedOwnerId: String?) {
        // Following a different patient: drop the previous patient's cached
        // readings and pump so the stale-reading guard cannot pin them.
        if let previous = self.linkedOwnerId, previous != linkedOwnerId {
            currentGlucose = nil
            lastReadingDate = nil
            recentReadings = []
            stats = nil
            pump = nil
            GlucoseCache.reset()
            lastPersistSignature = nil
        }
        self.userRole = role
        self.linkedOwnerId = linkedOwnerId
        UserDefaults.standard.set(role, forKey: "linkloop_user_role")
        if let ownerId = linkedOwnerId {
            UserDefaults.standard.set(ownerId, forKey: "linkloop_linked_owner_id")
        } else {
            UserDefaults.standard.removeObject(forKey: "linkloop_linked_owner_id")
        }
        sharedDefaults?.set(role, forKey: "complication_role")
        if let ownerId = linkedOwnerId {
            sharedDefaults?.set(ownerId, forKey: "complication_linkedOwnerId")
        } else {
            sharedDefaults?.removeObject(forKey: "complication_linkedOwnerId")
        }
    }

    // MARK: - Apply Pushed Glucose (PRIMARY — from iPhone via WCSession)

    /// Accept glucose pushed from iPhone. Primary data path.
    func applyPushedGlucose(value: Int, trend: String, timestamp: String) {
        guard let pushedDate = GlucoseReading.parseTimestamp(timestamp) else {
            print("[GlucoseManager] Ignored glucose push with invalid reading timestamp")
            return
        }
        // A replayed context or queued transfer can carry an old reading;
        // never let it overwrite a newer one already on screen.
        if let current = lastReadingDate, pushedDate < current { return }

        currentGlucose = value
        currentTrend = trend
        dataSource = "push"
        lastReadingDate = pushedDate

        isConnected = true
        errorMessage = nil
        lastSuccessfulSync = Date()

        appendToRecentReadings(value: value, trend: trend, timestamp: timestamp)
        recalculateStats()
        persistForComplication()
        print("[GlucoseManager] Applied pushed glucose: \(value) \(trend)")
    }

    // MARK: - API Polling (FALLBACK — when phone is not nearby)

    /// Start polling the LinkLoop API directly. Used when the phone is out of range.
    func startAPIPolling() {
        stopAPIPolling()
        apiPollTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                await self?.fetchFromAPI()
            }
        }
        Task { await fetchFromAPI() }
        print("[GlucoseManager] API polling started (60s interval)")
    }

    func stopAPIPolling() {
        apiPollTimer?.invalidate()
        apiPollTimer = nil
    }

    /// Fetch latest glucose from the LinkLoop server API.
    private func fetchFromAPI() async {
        lastSyncAttempt = Date()
        guard authToken != nil else {
            // No scoped token right now (e.g. cleared after a 401). Keep the
            // cached reading on screen — phone pushes and the next phone
            // context sync carry us until a fresh token arrives.
            return
        }

        if let current = authToken {
            let renewed = await WatchSync.refreshTokenIfNeeded(current)
            if renewed != current { authToken = renewed }
        }

        if userRole == "member", let ownerId = linkedOwnerId {
            await fetchMemberView(ownerId: ownerId)
        } else {
            await fetchLatest()
        }
        await fetchAlerts()
        await fetchPumpIfDue()
    }

    /// Pump data only changes about hourly (Tandem uploads), so check at most
    /// every 5 minutes. Keeps the complication's pump line current when the
    /// phone is away.
    private func fetchPumpIfDue(force: Bool = false) async {
        guard let token = authToken else { return }
        guard force || Date().timeIntervalSince(lastPumpFetch) > 5 * 60 else { return }
        lastPumpFetch = Date()
        switch await WatchSync.fetchPump(token: token) {
        case .unauthorized:
            // One silent renewal + retry before believing the token died.
            if await recoverFromUnauthorized(), let fresh = authToken,
               await WatchSync.fetchPump(token: fresh) == .unauthorized {
                handleWatchTokenRejected()
            }
        default: break
        }
        pump = PumpCache.load()
    }

    /// Called when the phone pushes a pump summary.
    func applyPushedPump(_ json: [String: Any]) {
        if PumpCache.save(json) { ReloadThrottler.reload(.pump) }
        pump = PumpCache.load()
    }

    /// The pump was disconnected on the phone.
    func clearPump() {
        PumpCache.clear()
        pump = nil
        ReloadThrottler.reloadNow()
    }

    /// The phone signed out: forget the token and everything shown for the
    /// account, and return to the pairing screen.
    func signOut() {
        authToken = nil
        WatchTokenStore.clear(reason: "phone_signout")
        stopAPIPolling()
        currentGlucose = nil
        lastReadingDate = nil
        recentReadings = []
        stats = nil
        pump = nil
        activeAlerts = []
        activeAlertCount = 0
        ownerName = nil
        userRole = "warrior"
        linkedOwnerId = nil
        for key in ["linkloop_user_role", "linkloop_linked_owner_id"] {
            UserDefaults.standard.removeObject(forKey: key)
        }
        for key in ["complication_role", "complication_linkedOwnerId"] {
            sharedDefaults?.removeObject(forKey: key)
        }
        GlucoseCache.reset()
        lastPersistSignature = nil
        isConnected = false
        ReloadThrottler.reloadNow()
    }

    private func fetchLatest() async {
        guard let data = await apiRequest("/glucose/latest") else { return }
        do {
            let reading = try JSONDecoder().decode(GlucoseReading.self, from: data)
            guard let fetched = reading.date else {
                print("[GlucoseManager] Ignored API reading with invalid timestamp")
                return
            }
            if let current = lastReadingDate, fetched < current { return }
            currentGlucose = reading.value
            currentTrend = reading.trend ?? "stable"
            lastReadingDate = fetched
            dataSource = "api"
            isConnected = true
            errorMessage = nil
            lastSuccessfulSync = Date()
            appendToRecentReadings(value: reading.value, trend: reading.trend ?? "stable",
                                    timestamp: reading.timestamp ?? "")
            recalculateStats()
            persistForComplication()
            LocalLowAlert.evaluate(glucose: reading.value, trend: reading.trend ?? "stable", readingDate: fetched, low: lowThreshold)
            print("[GlucoseManager] API fetch: \(reading.value) mg/dL")
        } catch {
            print("[GlucoseManager] Failed to decode latest: \(error)")
        }
    }

    /// Fetch a full window of readings for the graph (3h/6h/12h ranges).
    func fetchHistory(hours: Int? = nil) async {
        let h = hours ?? graphHours
        if let hours = hours { graphHours = hours }

        if userRole == "member", let ownerId = linkedOwnerId {
            guard let data = await apiRequest("/glucose/member-view/\(ownerId)?hours=\(h)&limit=150") else { return }
            if let response = try? JSONDecoder().decode(MemberViewResponse.self, from: data),
               let readings = response.readings {
                recentReadings = readings.reversed() // API returns newest first
                if let memberStats = response.stats { stats = memberStats }
            }
        } else {
            guard let data = await apiRequest("/glucose?hours=\(h)&limit=150") else { return }
            if let readings = try? JSONDecoder().decode([GlucoseReading].self, from: data) {
                recentReadings = readings.reversed()
                recalculateStats()
            }
        }
    }

    private func fetchMemberView(ownerId: String) async {
        guard let data = await apiRequest("/glucose/member-view/\(ownerId)?hours=3") else { return }
        do {
            let response = try JSONDecoder().decode(MemberViewResponse.self, from: data)
            let latestIsOlder: Bool = {
                guard let fetched = response.latest?.date, let current = lastReadingDate else { return false }
                return fetched < current
            }()
            if let latest = response.latest, latest.date == nil {
                print("[GlucoseManager] Ignored member reading with invalid timestamp")
            }
            if let latest = response.latest, latest.date != nil, !latestIsOlder {
                currentGlucose = latest.value
                currentTrend = latest.trend ?? "stable"
                lastReadingDate = latest.date
                dataSource = "api"
                isConnected = true
                errorMessage = nil
                lastSuccessfulSync = Date()
            }
            if let memberStats = response.stats { stats = memberStats }
            if let readings = response.readings { recentReadings = readings.reversed() }
            if let name = response.ownerName { ownerName = name }
            persistForComplication()
            if let latest = response.latest, let date = latest.date {
                LocalLowAlert.evaluate(glucose: latest.value, trend: latest.trend ?? "stable", readingDate: date, low: lowThreshold)
            }
        } catch {
            print("[GlucoseManager] Failed to decode member-view: \(error)")
        }
    }

    private func fetchAlerts() async {
        guard let data = await apiRequest("/alerts?status=active&limit=5") else { return }
        guard let alerts = try? JSONDecoder().decode([WatchAlert].self, from: data) else {
            print("[GlucoseManager] Failed to decode alerts")
            return
        }
        let previousIds = Set(activeAlerts.map { $0.id })
        let unresolved = alerts.filter { $0.status == "active" || $0.status == "acknowledged" }
        activeAlerts = unresolved
        activeAlertCount = unresolved.filter { $0.status == "active" }.count

        // Distinct haptic per severity for alerts we haven't seen this session
        if let newAlert = unresolved.first(where: { !previousIds.contains($0.id) && $0.status == "active" }) {
            playAlertHaptic(severity: newAlert.severity ?? "warning")
        }
    }

    private func playAlertHaptic(severity: String) {
        let device = WKInterfaceDevice.current()
        switch severity {
        case "critical":
            // Triple failure buzz — unmissable
            device.play(.failure)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { device.play(.failure) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { device.play(.failure) }
        case "urgent":
            device.play(.retry)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { device.play(.retry) }
        default:
            device.play(.notification)
        }
    }

    /// One-tap acknowledge — notifies the whole circle and stands down escalation.
    func acknowledgeAlert(_ alert: WatchAlert, message: String = "On it — from my watch ⌚") async -> Bool {
        let body: [String: Any] = ["message": message]
        guard await apiPost("/alerts/\(alert.id)/acknowledge", body: body) != nil else { return false }
        WKInterfaceDevice.current().play(.success)
        await fetchAlerts()
        return true
    }

    /// Full refresh — fetch from API and reload everything.
    func refreshAll() async {
        isLoading = true
        lastPumpFetch = .distantPast
        await fetchFromAPI()
        isLoading = false
    }

    func ensureActiveDataSource() {
        // Start API polling as a fallback — phone pushes will override when available
        startAPIPolling()
    }

    func stopAllDataSources() {
        stopAPIPolling()
    }

    // MARK: - Restore from Cache

    private func restoreFromCache() {
        guard let defaults = sharedDefaults else { return }
        if let glucose = defaults.object(forKey: "complication_glucose") as? Int {
            currentGlucose = glucose
            currentTrend = defaults.string(forKey: "complication_trend") ?? "stable"
            let ts = defaults.double(forKey: "complication_timestamp")
            if ts > 0 {
                lastReadingDate = Date(timeIntervalSince1970: ts)
            }
            dataSource = "cache"
            print("[GlucoseManager] Restored from cache: \(glucose) mg/dL")
        }
        // Keep the cached sparkline readings: without them the next write
        // would save an empty "recent" list and blank the graph complications.
        let iso = ISO8601DateFormatter()
        recentReadings = (GlucoseCache.readFile()["recent"] as? [[String: Any]] ?? []).compactMap { point in
            guard let t = point["t"] as? Double, let v = point["v"] as? Int else { return nil }
            return GlucoseReading(id: UUID().uuidString, value: v, trend: nil, source: "cache",
                                  timestamp: iso.string(from: Date(timeIntervalSince1970: t)), createdAt: nil)
        }
    }

    // MARK: - Recent Readings & Stats

    private func appendToRecentReadings(value: Int, trend: String, timestamp: String) {
        let reading = GlucoseReading(
            id: UUID().uuidString,
            value: value,
            trend: trend,
            source: dataSource,
            timestamp: timestamp,
            createdAt: nil
        )
        // The phone delivers each reading over several channels; keep one.
        if let newDate = reading.date,
           recentReadings.contains(where: { existing in
               guard let d = existing.date else { return false }
               return abs(d.timeIntervalSince(newDate)) < 1
           }) { return }
        recentReadings.append(reading)
        if recentReadings.count > 36 {
            recentReadings.removeFirst(recentReadings.count - 36)
        }
    }

    private func recalculateStats() {
        guard !recentReadings.isEmpty else { return }
        let values = recentReadings.map { $0.value }
        let avg = Double(values.reduce(0, +)) / Double(values.count)
        let count = Double(values.count)
        let lowCount = Double(values.filter { $0 < lowThreshold }.count)
        let highCount = Double(values.filter { $0 > highThreshold }.count)
        let inRange = Double(values.filter { $0 >= lowThreshold && $0 <= highThreshold }.count)
        stats = GlucoseStats(
            average: avg,
            min: values.min(),
            max: values.max(),
            count: values.count,
            timeInRange: inRange / count * 100.0,
            timeLow: lowCount / count * 100.0,
            timeHigh: highCount / count * 100.0
        )
    }

    // MARK: - Persist for Complication

    /// Signature of what was last written to the App Group cache. The API
    /// poll runs every 60 s but Dexcom readings land every ~5 min, so most
    /// polls re-persist the SAME reading — and every persist used to end in
    /// a WidgetCenter reload request. WidgetKit grants a limited daily
    /// reload budget (see ReloadThrottler); burning it on no-op rewrites
    /// leaves nothing for real changes, and once the budget is gone the
    /// watch face freezes on its last rendered entry for hours while its
    /// "x min ago" label keeps counting. Persist (and reload) only when
    /// something the complication renders actually changed.
    private var lastPersistSignature: String?

    private func persistForComplication() {
        guard let defaults = sharedDefaults else { return }
        let signature = [
            currentGlucose.map(String.init) ?? "-",
            lastReadingDate.map { String($0.timeIntervalSince1970) } ?? "-",
            String(lowThreshold), String(highThreshold),
            stats.map { "\($0.count ?? 0)/\(Int($0.average ?? 0))/\(Int($0.timeInRange ?? 0))" } ?? "-",
            recentReadings.last.map { String($0.date?.timeIntervalSince1970 ?? 0) } ?? "-",
        ].joined(separator: "|")
        if signature == lastPersistSignature {
            return
        }
        lastPersistSignature = signature
        let previousGlucose = defaults.object(forKey: "complication_glucose") as? Int
        let previousStamp = defaults.double(forKey: "complication_timestamp")
        if let glucose = currentGlucose {
            defaults.set(glucose, forKey: "complication_glucose")
        }
        defaults.set(currentTrend, forKey: "complication_trend")
        defaults.set(lowThreshold, forKey: "complication_low")
        defaults.set(highThreshold, forKey: "complication_high")
        if let date = lastReadingDate {
            defaults.set(date.timeIntervalSince1970, forKey: "complication_timestamp")
        }
        if let stats = stats {
            defaults.set(Int(stats.average?.rounded() ?? 0), forKey: "complication_average")
            defaults.set(Int(stats.timeInRange?.rounded() ?? 0), forKey: "complication_tir")
            defaults.set(Int(stats.timeLow?.rounded() ?? 0), forKey: "complication_time_low")
            defaults.set(Int(stats.timeHigh?.rounded() ?? 0), forKey: "complication_time_high")
            defaults.set(stats.count ?? 0, forKey: "complication_count")
        }

        let minutesAgo = lastReadingDate.map { Int(Date().timeIntervalSince($0) / 60) } ?? nil
        print("[GlucoseManager] persistForComplication: glucose=\(currentGlucose ?? -1), trend=\(currentTrend), minutesAgo=\(minutesAgo ?? -1)")

        writeGlucoseDataToFile()
        defaults.synchronize()
        // Stats-only changes (a new sparkline point for an already-shown
        // reading) wait for the routine slot; a new reading is classified.
        let newStamp = lastReadingDate?.timeIntervalSince1970 ?? 0
        let priority: ReloadPriority = (newStamp > previousStamp && currentGlucose != nil)
            ? GlucoseCache.priority(previous: previousGlucose, glucose: currentGlucose!, trend: currentTrend,
                                    low: lowThreshold, high: highThreshold)
            : .glucose
        ReloadThrottler.reload(priority)
        sendWidgetNotification()
    }

    private func writeGlucoseDataToFile() {
        guard let fileURL = glucoseDataFileURL else {
            print("[GlucoseManager] Could not get App Group container URL")
            return
        }

        // Include recent readings so the graph complication works offline
        let recent: [[String: Any]] = recentReadings.suffix(36).compactMap { r in
            guard let d = r.date else { return nil }
            return ["t": d.timeIntervalSince1970, "v": r.value]
        }

        let glucoseData: [String: Any] = [
            "glucose": currentGlucose as Any,
            "trend": currentTrend,
            "timestamp": lastReadingDate?.timeIntervalSince1970 ?? 0,
            "lowThreshold": lowThreshold,
            "highThreshold": highThreshold,
            "recent": recent,
            "average": Int((stats?.average ?? 0).rounded()),
            "tir": Int((stats?.timeInRange ?? 0).rounded()),
            "timeLow": Int((stats?.timeLow ?? 0).rounded()),
            "timeHigh": Int((stats?.timeHigh ?? 0).rounded()),
            "count": stats?.count ?? recent.count,
            "dataSource": dataSource,
            "updatedAt": Date().timeIntervalSince1970
        ]

        do {
            let jsonData = try JSONSerialization.data(withJSONObject: glucoseData, options: [])
            try jsonData.write(to: fileURL, options: .atomic)
        } catch {
            print("[GlucoseManager] Failed to write glucose data file: \(error)")
        }
    }

    private func sendWidgetNotification() {
        let notificationName = "com.vibecmd.linkloop.glucoseChanged" as CFString
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName(notificationName),
            nil,
            nil,
            true
        )
    }

    // MARK: - Network

    private func apiRequest(_ endpoint: String, isRetry: Bool = false) async -> Data? {
        guard let token = authToken,
              let url = URL(string: "\(baseURL)\(endpoint)")
        else { return nil }

        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            if let httpResponse = response as? HTTPURLResponse {
                if httpResponse.statusCode == 401 {
                    // A 401 is a stale token until proven revoked: renew
                    // silently and retry once. Only a rejected renewal
                    // clears the token (inside recoverFromUnauthorized).
                    if !isRetry, await recoverFromUnauthorized() {
                        return await apiRequest(endpoint, isRetry: true)
                    }
                    return nil
                }
                if httpResponse.statusCode >= 400 { return nil }
            }
            return data
        } catch {
            errorMessage = "Connection error"
            return nil
        }
    }

    private func apiPost(_ endpoint: String, body: [String: Any], isRetry: Bool = false) async -> Data? {
        guard let token = authToken,
              let url = URL(string: "\(baseURL)\(endpoint)")
        else { return nil }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 15

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            if let httpResponse = response as? HTTPURLResponse {
                if httpResponse.statusCode == 401 {
                    if !isRetry, await recoverFromUnauthorized() {
                        return await apiPost(endpoint, body: body, isRetry: true)
                    }
                    return nil
                }
                if httpResponse.statusCode >= 400 { return nil }
            }
            return data
        } catch {
            errorMessage = "Connection error"
            return nil
        }
    }

    // MARK: - Helpers

    func glucoseColor(for value: Int) -> GlucoseRange {
        if value < lowThreshold { return .low }
        if value > highThreshold { return .high }
        return .inRange
    }

    var currentRange: GlucoseRange {
        guard let glucose = currentGlucose else { return .inRange }
        return glucoseColor(for: glucose)
    }

    var minutesSinceReading: Int {
        guard let date = lastReadingDate else { return 0 }
        return max(0, Int(Date().timeIntervalSince(date) / 60))
    }

    // Shared staleness language (B5, mirrors config/staleness.js on the
    // phone): Live < 6 min, Delayed 6-15, Stale > 15, No Data > 45 or
    // when there is no reading. Age basis is the reading timestamp.
    var freshnessLabel: String {
        guard lastReadingDate != nil else { return "NO DATA" }
        switch minutesSinceReading {
        case 0..<6: return "LIVE"
        case 6...15: return "DELAYED"
        case 16...45: return "STALE"
        default: return "NO DATA"
        }
    }

    var isReadingStale: Bool { lastReadingDate == nil || minutesSinceReading > 15 }

    var trendArrow: String {
        switch currentTrend.lowercased() {
        case "rising", "risingfast", "rising_fast":
            return "↑"
        case "risingslightly", "rising_slightly":
            return "↗"
        case "falling", "fallingfast", "falling_fast":
            return "↓"
        case "fallingslightly", "falling_slightly":
            return "↘"
        case "stable", "flat":
            return "→"
        default:
            return "→"
        }
    }
}

// MARK: - Glucose Range
enum GlucoseRange {
    case low, inRange, high

    var label: String {
        switch self {
        case .low: return "LOW"
        case .inRange: return "In Range"
        case .high: return "HIGH"
        }
    }
}
