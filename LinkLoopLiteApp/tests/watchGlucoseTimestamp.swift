import Foundation

@main
struct WatchGlucoseTimestampTests {
    static func main() {
        let plain = GlucoseReading.parseTimestamp("2026-12-04T12:34:56Z")
        let fractional = GlucoseReading.parseTimestamp("2026-12-04T12:34:56.000Z")
        precondition(plain != nil && plain == fractional)
        precondition(GlucoseReading.parseTimestamp(nil) == nil)
        precondition(GlucoseReading.parseTimestamp("") == nil)
        precondition(GlucoseReading.parseTimestamp("not-a-date") == nil)

        let missing = GlucoseReading(id: "1", value: 142, trend: nil, source: nil,
                                    timestamp: nil, createdAt: "2026-12-04T12:34:56Z")
        let invalid = GlucoseReading(id: "2", value: 142, trend: nil, source: nil,
                                    timestamp: "invalid", createdAt: "2026-12-04T12:34:56Z")
        precondition(missing.date == nil && invalid.date == nil)
        print("Watch glucose timestamp tests passed")
    }
}
