import Foundation

// Behavioural tests for the shared complication reload ledger. Run with:
//   xcrun swiftc watch-source/LinkLoopWatch/Managers/ReloadLedger.swift tests/watchReloadLedger.swift -o /tmp/ledger && /tmp/ledger
// Uses a throwaway UserDefaults suite via the App Group id; on a Mac without
// the entitlement UserDefaults(suiteName:) still returns a working suite.

@main
struct ReloadLedgerTests {
    static func reset() {
        let d = UserDefaults(suiteName: ReloadLedger.groupID)!
        for k in ["face_reload_log", "face_reload_last", "face_app_active", "face_reload_denied"] { d.removeObject(forKey: k) }
    }

    static func main() {
        let t0 = Date(timeIntervalSince1970: 1_800_000_000)

        // First request is always allowed; a routine request 5 minutes later
        // is deferred; 10 minutes later it is allowed.
        reset()
        precondition(ReloadLedger.allow(.glucose, now: t0))
        precondition(!ReloadLedger.allow(.glucose, now: t0.addingTimeInterval(5 * 60)))
        precondition(ReloadLedger.hasPendingChange)
        precondition(ReloadLedger.allow(.glucose, now: t0.addingTimeInterval(10 * 60)))
        precondition(!ReloadLedger.hasPendingChange)

        // Urgent readings wait only 3 minutes.
        reset()
        precondition(ReloadLedger.allow(.glucose, now: t0))
        precondition(!ReloadLedger.allow(.urgent, now: t0.addingTimeInterval(2 * 60)))
        precondition(ReloadLedger.allow(.urgent, now: t0.addingTimeInterval(3 * 60)))

        // Foreground is free: only a 20-second anti-flap guard.
        reset()
        ReloadLedger.setAppActive(true)
        precondition(ReloadLedger.allow(.glucose, now: t0))
        precondition(!ReloadLedger.allow(.glucose, now: t0.addingTimeInterval(10)))
        precondition(ReloadLedger.allow(.glucose, now: t0.addingTimeInterval(21)))
        ReloadLedger.setAppActive(false)

        // Floors stretch as the day's real builds pile up, and builds older
        // than 24 hours fall out of the window.
        reset()
        precondition(ReloadLedger.routineFloor(now: t0) == 600)
        for i in 0..<48 { ReloadLedger.noteTimelineBuilt(now: t0.addingTimeInterval(Double(i) * 600)) }
        let t48 = t0.addingTimeInterval(48 * 600)
        precondition(ReloadLedger.buildCount(now: t48) == 48)
        precondition(ReloadLedger.routineFloor(now: t48) == 900)
        for i in 48..<64 { ReloadLedger.noteTimelineBuilt(now: t0.addingTimeInterval(Double(i) * 600)) }
        precondition(ReloadLedger.routineFloor(now: t0.addingTimeInterval(64 * 600)) == 1200)
        precondition(ReloadLedger.routineFloor(now: t0.addingTimeInterval(35 * 3600)) == 600)

        // Back-to-back builds for several widget kinds count once.
        reset()
        ReloadLedger.noteTimelineBuilt(now: t0)
        ReloadLedger.noteTimelineBuilt(now: t0.addingTimeInterval(1))
        ReloadLedger.noteTimelineBuilt(now: t0.addingTimeInterval(3))
        precondition(ReloadLedger.buildCount(now: t0.addingTimeInterval(3)) == 1)

        // Timeline policy never asks sooner than 5 minutes and follows the floor.
        reset()
        precondition(ReloadLedger.nextTimelineDate(now: t0) == t0.addingTimeInterval(600))

        print("Reload ledger tests passed")
    }
}
