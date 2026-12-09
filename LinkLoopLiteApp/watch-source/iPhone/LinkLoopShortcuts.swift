/**
 * LinkLoop Siri Shortcuts — App Intents (iOS 16+)
 *
 * Two intents:
 *   1. "What's my glucose?" — returns the latest reading
 *   2. "Log glucose [value]" — writes a manual reading
 *
 * Data flows via the same App Group shared UserDefaults as the widgets.
 * The RN app writes latest glucose there; intents read from it.
 */
import AppIntents
import Foundation

let siriAppGroupId = "group.com.vibecmd.linkloop.shared"

// ─── "What's my glucose?" ──────────────────────────────────────────

@available(iOS 16.0, *)
struct GetGlucoseIntent: AppIntent {
    static var title: LocalizedStringResource = "Check Glucose"
    static var description = IntentDescription("Get your latest glucose reading from LinkLoop")
    
    static var openAppWhenRun: Bool = false
    
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let defaults = UserDefaults(suiteName: siriAppGroupId) else {
            return .result(dialog: "I couldn't access your glucose data. Try opening LinkLoop first.")
        }
        
        let value = defaults.integer(forKey: "latestGlucose")
        guard value > 0 else {
            return .result(dialog: "No glucose readings found. Open LinkLoop to sync your data.")
        }
        
        let trend = defaults.string(forKey: "latestTrend") ?? "stable"
        let ts = defaults.double(forKey: "latestTimestamp")
        guard ts.isFinite, ts > 0 else {
            print("[Shortcuts] Ignored glucose with invalid reading timestamp")
            return .result(dialog: "The reading time is unavailable. Open LinkLoop to sync your data.")
        }
        let avg = defaults.integer(forKey: "currentAvg")
        
        let trendWord: String
        switch trend {
        case "rising_fast": trendWord = "rising fast"
        case "rising": trendWord = "rising"
        case "stable": trendWord = "stable"
        case "falling": trendWord = "falling"
        case "falling_fast": trendWord = "falling fast"
        default: trendWord = "stable"
        }
        
        let minutesAgo = Int(Date().timeIntervalSince1970 - ts) / 60
        let timeStr = minutesAgo <= 1 ? "just now" : "\(minutesAgo) minutes ago"
        
        let rangeStatus: String
        if value < 70 {
            rangeStatus = "That's below range."
        } else if value > 180 {
            rangeStatus = "That's above range."
        } else {
            rangeStatus = "That's in range."
        }
        
        let viewingName = defaults.string(forKey: "viewingName") ?? ""
        let whose = viewingName.isEmpty ? "Your" : "\(viewingName)'s"
        
        var response = "\(whose) glucose is \(value) mg/dL and \(trendWord), as of \(timeStr). \(rangeStatus)"
        if avg > 0 {
            response += " The 24-hour average is \(avg) mg/dL."
        }
        
        return .result(dialog: IntentDialog(stringLiteral: response))
    }
}

// ─── "Log glucose [value]" ─────────────────────────────────────────

@available(iOS 16.0, *)
struct LogGlucoseIntent: AppIntent {
    static var title: LocalizedStringResource = "Log Glucose"
    static var description = IntentDescription("Log a glucose reading to LinkLoop")
    
    @Parameter(title: "Glucose Value (mg/dL)")
    var glucoseValue: Int
    
    static var parameterSummary: some ParameterSummary {
        Summary("Log glucose of \(\.$glucoseValue) mg/dL")
    }
    
    static var openAppWhenRun: Bool = false
    
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard glucoseValue > 20 && glucoseValue < 600 else {
            return .result(dialog: "That doesn't look like a valid glucose reading. Please enter a value between 20 and 600 mg/dL.")
        }
        
        // Write to shared container so the app can pick it up on next foreground
        guard let defaults = UserDefaults(suiteName: siriAppGroupId) else {
            return .result(dialog: "Couldn't save your reading. Please try again.")
        }
        
        // Store pending manual reading for the RN app to process
        let pendingEntry: [String: Any] = [
            "value": glucoseValue,
            "timestamp": Date().timeIntervalSince1970,
            "source": "Siri"
        ]
        
        var pending = defaults.array(forKey: "pendingSiriReadings") as? [[String: Any]] ?? []
        pending.append(pendingEntry)
        defaults.set(pending, forKey: "pendingSiriReadings")
        defaults.synchronize()
        
        let rangeNote: String
        if glucoseValue < 70 {
            rangeNote = "That's below your target range."
        } else if glucoseValue > 180 {
            rangeNote = "That's above your target range."
        } else {
            rangeNote = "That's in range — nice!"
        }
        
        return .result(dialog: "Logged \(glucoseValue) mg/dL to LinkLoop. \(rangeNote)")
    }
}

// ─── Shortcuts Provider (surfaces intents in Shortcuts app) ────────

@available(iOS 16.0, *)
struct LinkLoopShortcutsProvider: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: GetGlucoseIntent(),
            phrases: [
                "What's my number in \(.applicationName)?",
                "What is the number in \(.applicationName)?",
                "What's the circle number in \(.applicationName)?",
                "What's my glucose in \(.applicationName)?",
                "Check my glucose with \(.applicationName)",
                "What's my blood sugar in \(.applicationName)?",
                "How's my glucose in \(.applicationName)?",
                "How's my number in \(.applicationName)?",
                "What's my sugar in \(.applicationName)?",
                "\(.applicationName) glucose check",
                "\(.applicationName) what's my number"
            ],
            shortTitle: "Check Glucose",
            systemImageName: "heart.text.square"
        )
        AppShortcut(
            intent: LogGlucoseIntent(),
            phrases: [
                "Log glucose in \(.applicationName)",
                "Log my number in \(.applicationName)",
                "Record my blood sugar with \(.applicationName)",
                "Add a glucose reading to \(.applicationName)",
                "Log my sugar in \(.applicationName)"
            ],
            shortTitle: "Log Glucose",
            systemImageName: "plus.circle"
        )
    }
}
