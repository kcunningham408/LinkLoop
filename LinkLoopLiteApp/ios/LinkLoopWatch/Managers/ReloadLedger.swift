import Foundation

// IDENTICAL COPY: LinkLoopWatch/Managers/ReloadLedger.swift and
// LinkLoopWatchWidgets/ReloadLedger.swift must match byte for byte. The build
// plugin compiles each directory into its own target, and both processes
// must agree on the ledger format.

/// Why a reload needs the face redrawn. Decides how long to wait since the
/// last redraw before spending another one.
enum ReloadPriority {
    /// Zone change, urgent value, fast trend, or first reading: redraw soon.
    case urgent
    /// A routine new reading.
    case glucose
    /// Pump upload (about hourly).
    case pump
    /// Rare, user-visible state: sign-out, unit change, pump removed.
    case housekeeping
}

/// The complication's daily reload budget, kept in the App Group so the
/// watch app, its background launches, the PushKit handler and the widget
/// extension all see the same ledger. WidgetKit grants a face roughly 40–70
/// reloads a day; anything past that is silently deferred for hours, which
/// is exactly a frozen face. Every redraw request goes through here.
///
/// Ground truth is the timeline builds the widget actually performs
/// (`noteTimelineBuilt`), not the requests we send: a request WidgetKit
/// ignores costs nothing, so the floors adapt to what the system is really
/// granting.
enum ReloadLedger {
    static let groupID = "group.com.vibecmd.linkloop.watch"
    private static let logKey = "face_reload_log"          // [Double] epoch seconds of builds, last 24h
    private static let lastKey = "face_reload_last"        // epoch of the last request or build
    private static let activeKey = "face_app_active"       // watch app in the foreground
    private static let deniedKey = "face_reload_denied"    // epoch of the newest denied request
    private static let window: TimeInterval = 24 * 60 * 60

    /// Routine budget tiers. Under 48 builds in 24h we run at 10 minutes;
    /// the floor stretches as the day's builds pile up.
    static let tiers: [(builds: Int, floor: TimeInterval)] = [
        (48, 10 * 60), (64, 15 * 60), (80, 20 * 60), (Int.max, 30 * 60),
    ]

    private static var defaults: UserDefaults? { UserDefaults(suiteName: groupID) }

    // MARK: Ledger

    static func builds(now: Date = Date()) -> [Double] {
        let cutoff = now.timeIntervalSince1970 - window
        return (defaults?.array(forKey: logKey) as? [Double] ?? []).filter { $0 >= cutoff }
    }

    static func buildCount(now: Date = Date()) -> Int { builds(now: now).count }

    static var lastReload: Date? {
        let t = defaults?.double(forKey: lastKey) ?? 0
        return t > 0 ? Date(timeIntervalSince1970: t) : nil
    }

    static var lastDenied: Date? {
        let t = defaults?.double(forKey: deniedKey) ?? 0
        return t > 0 ? Date(timeIntervalSince1970: t) : nil
    }

    static var appIsActive: Bool { defaults?.bool(forKey: activeKey) ?? false }

    /// The watch app tells the ledger when it is on screen: WidgetKit does
    /// not charge reloads while the containing app is in the foreground.
    static func setAppActive(_ active: Bool) {
        defaults?.set(active, forKey: activeKey)
    }

    /// Routine wait between redraws given how many builds the day has used.
    static func routineFloor(now: Date = Date()) -> TimeInterval {
        let count = buildCount(now: now)
        for tier in tiers where count < tier.builds { return tier.floor }
        return tiers.last!.floor
    }

    static func floor(for priority: ReloadPriority, now: Date = Date()) -> TimeInterval {
        switch priority {
        case .urgent: return 3 * 60
        case .housekeeping: return 60
        case .pump: return max(5 * 60, routineFloor(now: now) / 2)
        case .glucose: return routineFloor(now: now)
        }
    }

    /// When a routine redraw would next be allowed.
    static func nextAllowed(for priority: ReloadPriority = .glucose, now: Date = Date()) -> Date {
        guard let last = lastReload else { return now }
        return max(now, last.addingTimeInterval(floor(for: priority, now: now)))
    }

    // MARK: Decisions

    /// Whether a redraw for `priority` may be requested right now. Free while
    /// the app is on screen (not charged, so only a 20s anti-flap guard).
    /// Records the decision either way.
    static func allow(_ priority: ReloadPriority, now: Date = Date()) -> Bool {
        let since = now.timeIntervalSince(lastReload ?? .distantPast)
        let required = appIsActive ? 20 : floor(for: priority, now: now)
        if since >= required {
            defaults?.set(now.timeIntervalSince1970, forKey: lastKey)
            return true
        }
        defaults?.set(now.timeIntervalSince1970, forKey: deniedKey)
        return false
    }

    /// A redraw was denied earlier and no reload has happened since: the
    /// cache holds data the face has not shown yet.
    static var hasPendingChange: Bool {
        guard let denied = lastDenied else { return false }
        guard let last = lastReload else { return true }
        return denied > last
    }

    /// The widget extension calls this from its timeline provider: one entry
    /// per real build. Several widget kinds build back to back for one
    /// reload, so builds within 5 seconds count once.
    static func noteTimelineBuilt(now: Date = Date()) {
        var log = builds(now: now)
        let t = now.timeIntervalSince1970
        if let newest = log.last, t - newest < 5 { return }
        log.append(t)
        defaults?.set(log, forKey: logKey)
        // A build is the most recent redraw whatever requested it; a request
        // the system deferred must not keep the floor clock in the past.
        let last = defaults?.double(forKey: lastKey) ?? 0
        if t > last { defaults?.set(t, forKey: lastKey) }
    }

    /// Reload policy date for the widget timeline: the routine floor from now,
    /// never under WidgetKit's 5-minute minimum. Each app-requested reload
    /// rebuilds the timeline and restarts this clock, so the overall cadence
    /// is one floor interval whichever side asks first.
    static func nextTimelineDate(now: Date = Date()) -> Date {
        now.addingTimeInterval(max(5 * 60, routineFloor(now: now)))
    }

    /// One line for the Sync screen.
    static func summary(now: Date = Date()) -> String {
        let count = buildCount(now: now)
        let floorMin = Int(routineFloor(now: now) / 60)
        return "\(count) in 24h · every \(floorMin)m"
    }
}
