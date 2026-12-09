import Foundation

/// mg/dL (US) vs mmol/L display. Every stored and transferred value stays in
/// mg/dL; only what is shown on screen converts. The phone sends the user's
/// choice (`glucoseUnit`), and it is kept in the App Group so the complications
/// read the same setting. Mirrors config/units.js on the phone.
enum GlucoseUnit {
    static let key = "complication_unit"
    static let mgdlPerMmol = 18.0182

    static var isMmol: Bool {
        UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch")?.string(forKey: key) == "mmol"
    }

    static var label: String { isMmol ? "mmol/L" : "mg/dL" }

    /// "142" or "7.9".
    static func format(_ mgdl: Int) -> String {
        isMmol ? String(format: "%.1f", (Double(mgdl) / mgdlPerMmol * 10).rounded() / 10) : String(mgdl)
    }

    /// Format a Double mg/dL value (averages) the same way.
    static func format(_ mgdl: Double) -> String { format(Int(mgdl.rounded())) }

    /// Store the phone's choice. Returns true when it changed (the
    /// complications then need a reload).
    @discardableResult
    static func store(_ unit: String) -> Bool {
        let normalized = unit == "mmol" ? "mmol" : "mgdl"
        guard let defaults = UserDefaults(suiteName: "group.com.vibecmd.linkloop.watch"),
              defaults.string(forKey: key) != normalized else { return false }
        defaults.set(normalized, forKey: key)
        return true
    }
}
