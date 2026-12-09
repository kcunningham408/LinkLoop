import SwiftUI
import WatchKit
import WidgetKit

// MARK: - Background API Fetcher (used by .backgroundTask)
// Fetches glucose from the LinkLoop API and persists to App Group cache.
// This runs when the phone isn't nearby and WCSession pushes aren't arriving.

enum BackgroundGlucoseFetcher {
    private static let sharedDefaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")
    private static let apiBase = WatchSync.apiBase

    static func fetchAndPersist() async {
        sharedDefaults?.set(Date().timeIntervalSince1970, forKey: "bg_last_run")
        // Scoped watch token from the watch Keychain (audit P0-2) — the App
        // Group no longer carries any token.
        guard var token = WatchTokenStore.load(),
              !token.isEmpty else {
            print("[BackgroundFetch] No watch token")
            return
        }

        // Renew an aging token while the app is closed (needs no phone).
        token = await WatchSync.refreshTokenIfNeeded(token)

        if await attempt(token: token) {
            // 401: renew and retry once before believing the token died.
            // The stored token is cleared ONLY when the renewal itself is
            // rejected (revoked); a network failure keeps it for next time.
            let verdict = await WatchSync.refreshTokenWithVerdict(token)
            if let fresh = verdict.token {
                if await attempt(token: fresh) {
                    print("[BackgroundFetch] Renewed token still rejected by glucose endpoint; keeping token")
                }
            } else if verdict.rejected {
                WatchTokenStore.clear(reason: "refresh_rejected")
                print("[BackgroundFetch] Watch token renewal rejected - cleared")
            }
        }
    }

    /// One fetch round with the given token. Returns true only on a 401.
    private static func attempt(token: String) async -> Bool {

        let role = sharedDefaults?.string(forKey: "complication_role") ?? "warrior"
        let linkedOwnerId = sharedDefaults?.string(forKey: "complication_linkedOwnerId")
        var endpoint = "/glucose/latest"
        if role == "member", let ownerId = linkedOwnerId {
            endpoint = "/glucose/member-view/\(ownerId)?hours=1"
        }

        guard let url = URL(string: "\(apiBase)\(endpoint)") else { return false }

        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 10

        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 401 {
                // Report it to the caller, which renews and retries once;
                // clearing here on a bare 401 is what used to strand the
                // watch on the pairing screen (P0-2 one-strike rule).
                print("[BackgroundFetch] Watch token answered 401 - caller renews and retries")
                return true
            }
            guard let httpResponse = response as? HTTPURLResponse,
                  httpResponse.statusCode == 200 else {
                print("[BackgroundFetch] API error: HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0)")
                return false
            }

            let json = try JSONSerialization.jsonObject(with: data)
            var value: Int?
            var trend: String = "stable"
            var timestamp: String = ""

            // Check the member-view envelope FIRST — the old code's `if let
            // reading = json as? [String: Any]` matched every dict response, so
            // the envelope branch was unreachable and member-role background
            // fetches always failed. Server reading field is `timestamp`.
            if let envelope = json as? [String: Any],
               let latest = envelope["latest"] as? [String: Any] {
                value = latest["value"] as? Int
                trend = latest["trend"] as? String ?? "stable"
                timestamp = latest["timestamp"] as? String ?? ""
            } else if let reading = json as? [String: Any] {
                value = reading["value"] as? Int
                trend = reading["trend"] as? String ?? "stable"
                timestamp = reading["timestamp"] as? String ?? ""
            }

            guard let glucoseValue = value else {
                print("[BackgroundFetch] No glucose value in API response")
                return false
            }

            guard let readingDate = GlucoseReading.parseTimestamp(timestamp) else {
                print("[BackgroundFetch] Ignored glucose with invalid reading timestamp")
                return false
            }

            // Merges into the cache (keeps sparkline + stats, ignores an
            // older reading) instead of replacing the whole file.
            if case .stored(let priority) = GlucoseCache.record(glucose: glucoseValue, trend: trend, readingDate: readingDate, source: "background") {
                ReloadThrottler.reload(priority)
            }
            LocalLowAlert.evaluate(
                glucose: glucoseValue, trend: trend, readingDate: readingDate,
                low: sharedDefaults?.object(forKey: "complication_low") as? Int ?? 70)
            print("[BackgroundFetch] API: \(glucoseValue) mg/dL \(trend)")
        } catch {
            print("[BackgroundFetch] API fetch error: \(error)")
        }

        // Pump too, so the pump line on the complication stays current with
        // the phone away. Handles its own reload.
        _ = await WatchSync.fetchPump(token: token)
        return false
    }
}

// MARK: - Watch App

@main
struct LinkLoopWatchApp: App {
    @StateObject private var glucoseManager = GlucoseManager()
    /// Use the shared singleton so WCSession is alive for background launches.
    @StateObject private var connectivityManager = ConnectivityManager.shared
    @StateObject private var healthKitRelay = HealthKitRelayManager()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Force the singleton to initialize immediately on ALL launches
        // (including background wakes from transferCurrentComplicationUserInfo).
        _ = ConnectivityManager.shared
        // Register for APNs complication pushes (server → watch face, instant).
        ComplicationPushManager.shared.start()
        LocalLowAlert.requestAuthorizationIfNeeded()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(glucoseManager)
                .environmentObject(connectivityManager)
                .environmentObject(healthKitRelay)
                .onAppear {
                    connectivityManager.onTokenReceived = { token in
                        glucoseManager.setAuthToken(token)
                        // Auth token just arrived — upload any pending PushKit token
                        ComplicationPushManager.shared.start()
                    }
                    connectivityManager.onThresholdsReceived = { low, high in
                        glucoseManager.lowThreshold = low
                        glucoseManager.highThreshold = high
                    }
                    connectivityManager.onRoleReceived = { role, linkedOwnerId in
                        glucoseManager.setRole(role, linkedOwnerId: linkedOwnerId)
                    }
                    connectivityManager.onGlucoseReceived = { value, trend, timestamp in
                        glucoseManager.applyPushedGlucose(value: value, trend: trend, timestamp: timestamp)
                    }
                    connectivityManager.onPumpReceived = { pump in
                        glucoseManager.applyPushedPump(pump)
                    }
                    connectivityManager.onPumpCleared = { glucoseManager.clearPump() }
                    connectivityManager.onSignedOut = { glucoseManager.signOut() }

                    // Safety net: re-check context after a short delay
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) {
                        if !glucoseManager.isConnected {
                            connectivityManager.recheckContext()
                        }
                    }

                    // Start API polling as fallback (phone pushes override when available)
                    if glucoseManager.isConnected {
                        glucoseManager.ensureActiveDataSource()
                        connectivityManager.requestLatestGlucose()
                    }

                    scheduleBackgroundRefresh()
                }
                .onChange(of: scenePhase) { _, newPhase in
                    // WidgetKit does not charge reloads while the app is on
                    // screen; let the ledger know so they flow freely.
                    ReloadLedger.setAppActive(newPhase == .active)
                    if newPhase == .active {
                        connectivityManager.recheckContext()
                        connectivityManager.requestLatestGlucose()
                        ComplicationPushManager.shared.start()
                        if glucoseManager.isConnected {
                            glucoseManager.ensureActiveDataSource()
                            Task { await glucoseManager.refreshAll() }
                        }
                    } else if newPhase == .background {
                        glucoseManager.stopAllDataSources()
                        scheduleBackgroundRefresh()
                    }
                }
        }
        .backgroundTask(.appRefresh("glucoseRefresh")) {
            // Fetch from API in background so complication stays updated
            // even when the phone isn't nearby.
            await BackgroundGlucoseFetcher.fetchAndPersist()
            await LinkLoopWatchApp.scheduleBackgroundRefreshFromBackground()
        }
        .backgroundTask(.watchConnectivity) {
            await ConnectivityManager.shared.processBackgroundTransfers()
        }
    }

    private func scheduleBackgroundRefresh() {
        // watchOS clamps app-refresh grants to roughly every 15+ minutes for
        // apps with an active complication — asking for 5 min just wastes the
        // request. 15 min matches what the system will actually give us.
        let refreshDate = Date(timeIntervalSinceNow: 15 * 60)
        WKApplication.shared().scheduleBackgroundRefresh(
            withPreferredDate: refreshDate,
            userInfo: "glucoseRefresh" as NSString
        ) { error in
            if let error = error {
                print("[Watch] Failed to schedule refresh: \(error)")
            } else {
                print("[Watch] Scheduled background refresh for \(refreshDate)")
            }
        }
    }

    private static func scheduleBackgroundRefreshFromBackground() {
        let refreshDate = Date(timeIntervalSinceNow: 15 * 60)
        WKApplication.shared().scheduleBackgroundRefresh(
            withPreferredDate: refreshDate,
            userInfo: "glucoseRefresh" as NSString
        ) { error in
            if let error = error {
                print("[Watch] Failed to schedule next refresh: \(error)")
            }
        }
    }
}
