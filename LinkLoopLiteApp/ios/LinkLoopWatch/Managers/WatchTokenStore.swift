import Foundation
import Security

/// Keychain storage for the short-lived, scoped watch token (audit P0-2 /
/// overhaul A1).
///
/// Before this change the watch held the full 30-day account JWT in
/// UserDefaults.standard (key linkloop_auth_token) and in the shared App
/// Group suite (key complication_authToken) — plaintext, and readable by
/// the widget extension. The phone now exchanges its account JWT for a
/// 24-hour watch-scoped token (POST /api/watch/exchange-token) and sends
/// ONLY that token to the watch; the watch keeps it here, in the watch
/// app's own Keychain (kSecClassGenericPassword, default access group).
///
/// The complication (widget extension) reads the same item so it can fetch a
/// fresh reading by itself when the watch app is not running — the watch app
/// and the widget share the keychain access group
/// `<team>.com.vibecmd.linkloop.watch.shared`, which is the FIRST group in the
/// watch app's keychain-access-groups, so new items land there by default.
/// The token is read-only and scoped to one patient's glucose; it never goes
/// to the App Group's plaintext files.
enum WatchTokenStore {
    private static let service = "com.vibecmd.linkloop.watchtoken"
    private static let account = "watchScopedToken"

    // Legacy plaintext locations, removed by migrateLegacyPlaintextTokens().
    private static let legacyStandardKey = "linkloop_auth_token"
    private static let legacyAppGroupKey = "complication_authToken"
    private static let appGroupSuite = "group.com.vibecmd.linkloop.watch"

    // MARK: - Token event log (watch-persistence diagnostics, 2026-12-05)
    //
    // Every store / replace / clear / refresh decision lands here with a
    // reason code, printed for the console and kept as one summary line in
    // UserDefaults so support can read the LAST event without a console
    // cable. A recurrence of the pairing screen is now provable from logs
    // instead of guessed.

    private static let lastEventKey = "watch_last_token_event"

    static func logEvent(_ event: String, reason: String) {
        print("[WatchToken] event=\(event) reason=\(reason)")
        UserDefaults.standard.set(
            "\(Int(Date().timeIntervalSince1970))|\(event)|\(reason)",
            forKey: lastEventKey)
    }

    /// The most recent token event as "epoch|event|reason", if any.
    static var lastEvent: String? {
        UserDefaults.standard.string(forKey: lastEventKey)
    }

    /// Store a token pushed by the phone or adopted at runtime. Monotonic:
    /// an empty token is refused, and a token is NEVER replaced by a
    /// different one for the same account+patient that expires sooner
    /// while the stored one is still valid — the phone re-sends its cached
    /// token on every glucose push, and after the watch renews on its own
    /// that cached copy is the OLDER one. Explicit pairing approval is the
    /// one unconditional writer (saveFromPairing).
    static func save(_ token: String) {
        save(token, reason: "store")
    }

    static func save(_ token: String, reason: String) {
        guard !token.isEmpty else {
            logEvent("reject_empty", reason: reason)
            return
        }
        if let current = load(), current != token,
           sameBinding(current, token),
           let currentExp = expiry(of: current), currentExp > Date(),
           let incomingExp = expiry(of: token), incomingExp <= currentExp {
            logEvent("reject_older", reason: reason)
            return
        }
        writeToKeychain(token, reason: reason)
    }

    /// Explicit pairing approval (PairCodeView claim): the user just
    /// approved this watch on the phone, so the claimed token wins
    /// unconditionally.
    static func saveFromPairing(_ token: String) {
        guard !token.isEmpty else {
            logEvent("reject_empty", reason: "pairing")
            return
        }
        writeToKeychain(token, reason: "pairing")
    }

    private static func writeToKeychain(_ token: String, reason: String) {
        guard let data = token.data(using: .utf8) else {
            logEvent("store_failed_encode", reason: reason)
            return
        }
        let match: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let updateStatus = SecItemUpdate(match as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard updateStatus == errSecSuccess || updateStatus == errSecItemNotFound else {
            logEvent("store_failed_\(updateStatus)", reason: reason)
            return
        }
        // Add to the default shared group as well, so legacy items in the
        // watch-only group migrate without deleting the working credential.
        let addQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        let status = SecItemAdd(addQuery as CFDictionary, nil)
        if status == errSecSuccess || (status == errSecDuplicateItem && updateStatus == errSecSuccess) {
            logEvent("stored", reason: reason)
        } else {
            logEvent("store_failed_\(status)", reason: reason)
        }
    }

    private static func deleteItem() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }

    static func load() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let token = String(data: data, encoding: .utf8),
              !token.isEmpty else {
            return nil
        }
        return token
    }

    /// Claims of a watch token. Only the payload is decoded; the signature
    /// is the server's concern.
    static func payload(of token: String) -> [String: Any]? {
        let parts = token.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    /// Expiry (`exp` claim) of a watch token, or nil if unreadable.
    static func expiry(of token: String) -> Date? {
        guard let exp = payload(of: token)?["exp"] as? Double else { return nil }
        return Date(timeIntervalSince1970: exp)
    }

    /// True when both tokens are for the same account and the same patient.
    /// A longer-lived token only outranks another within the same binding.
    static func sameBinding(_ a: String, _ b: String) -> Bool {
        guard let pa = payload(of: a), let pb = payload(of: b) else { return false }
        return (pa["sub"] as? String) == (pb["sub"] as? String)
            && (pa["patientId"] as? String) == (pb["patientId"] as? String)
    }

    static func clear(reason: String = "unspecified") {
        deleteItem()
        logEvent("cleared", reason: reason)
    }

    /// Migrate-on-launch cleanup: delete any pre-redesign plaintext token
    /// from UserDefaults and the App Group. The legacy value is a full
    /// account token, so it is NOT adopted into the Keychain — the phone
    /// pushes a fresh scoped token on its next context sync, and until
    /// then the watch keeps showing its last cached reading.
    static func migrateLegacyPlaintextTokens() {
        if UserDefaults.standard.string(forKey: legacyStandardKey) != nil {
            UserDefaults.standard.removeObject(forKey: legacyStandardKey)
            print("[WatchTokenStore] Removed legacy plaintext token from UserDefaults")
        }
        if let suite = UserDefaults(suiteName: appGroupSuite),
           suite.string(forKey: legacyAppGroupKey) != nil {
            suite.removeObject(forKey: legacyAppGroupKey)
            suite.synchronize()
            print("[WatchTokenStore] Removed legacy plaintext token from App Group")
        }
    }
}
