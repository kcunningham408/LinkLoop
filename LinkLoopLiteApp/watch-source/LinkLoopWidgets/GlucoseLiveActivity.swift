/**
 * LinkLoop Live Activity — Dynamic Island + Lock Screen banner.
 *
 * Shows current glucose, trend arrow, and the 24-hour average during an
 * active monitoring session. Users start/stop from the RN app.
 *
 * ActivityKit attributes + content state live here. The widget extension's
 * LinkLoopWidgets bundle includes both the widgets AND the Live Activity UI.
 */
import ActivityKit
import SwiftUI
import WidgetKit

// ─── ActivityAttributes (data schema) ──────────────────────────────

@available(iOS 16.1, *)
struct GlucoseActivityAttributes: ActivityAttributes {
    // Static context (doesn't change during the activity)
    struct ContentState: Codable, Hashable {
        var glucose: Int
        var trend: String
        var timestamp: Date
        /// 24-hour average glucose in mg/dL; 0 when unknown.
        var avg: Int
        
        var trendArrow: String {
            switch trend {
            case "rising_fast": return "⬆️"
            case "rising": return "↗️"
            case "stable": return "→"
            case "falling": return "↘️"
            case "falling_fast": return "⬇️"
            default: return "→"
            }
        }
        
        // B7c: user's configured thresholds from the shared App Group
        // (widget_low / widget_high), same read as the iPhone widgets.
        // Urgent bands (54 / 250) stay fixed clinical constants.
        var lowThreshold: Int {
            UserDefaults(suiteName: appGroupId)?.object(forKey: "widget_low") as? Int ?? 70
        }
        
        var highThreshold: Int {
            UserDefaults(suiteName: appGroupId)?.object(forKey: "widget_high") as? Int ?? 180
        }
        
        var color: Color {
            if glucose < lowThreshold { return .red }
            if glucose > highThreshold { return Color(red: 1, green: 0.48, blue: 0.58) }
            return .green
        }
        
        var statusLabel: String {
            if glucose < urgentLowThreshold { return "VERY LOW" }
            if glucose < lowThreshold { return "LOW" }
            if glucose > urgentHighThreshold { return "VERY HIGH" }
            if glucose > highThreshold { return "HIGH" }
            return "IN RANGE"
        }
        
        var minutesAgo: Int {
            Int(Date().timeIntervalSince(timestamp) / 60)
        }

        /// A reading older than 15 minutes is dimmed and shows its age.
        var isStale: Bool { minutesAgo >= 15 }
    }
    
    // Static data set when activity starts
    var warriorName: String
}

// ─── Live Activity Widget ──────────────────────────────────────────

@available(iOS 16.1, *)
struct GlucoseLiveActivity: Widget {
    let kind = "GlucoseLiveActivity"
    
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GlucoseActivityAttributes.self) { context in
            // Lock Screen / Banner UI
            lockScreenView(context: context)
        } dynamicIsland: { context in
            DynamicIsland {
                // Expanded Dynamic Island
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.statusLabel)
                            .font(.system(size: 9, weight: .heavy))
                            .tracking(1)
                            .foregroundColor(context.state.color)
                        Text(context.state.trendArrow)
                            .font(.system(size: 16))
                    }
                    .padding(.leading, 4)
                }
                
                DynamicIslandExpandedRegion(.center) {
                    Text("\(context.state.glucose)")
                        .font(.system(size: 36, weight: .black, design: .rounded))
                        .foregroundColor(context.state.color)
                        .opacity(context.state.isStale ? 0.5 : 1)
                }
                
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("mg/dL")
                            .font(.system(size: 9, weight: .medium))
                            .opacity(0.5)
                        Text(context.state.timestamp, style: .relative)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundColor(context.state.isStale ? .orange : .white)
                            .opacity(0.7)
                            .multilineTextAlignment(.trailing)
                    }
                    .padding(.trailing, 4)
                }
                
                DynamicIslandExpandedRegion(.bottom) {
                    if context.state.avg > 0 {
                        HStack(spacing: 6) {
                            Text("24H AVERAGE")
                                .font(.system(size: 9, weight: .bold))
                                .opacity(0.4)
                            Text("\(context.state.avg) mg/dL")
                                .font(.system(size: 12, weight: .bold, design: .rounded))
                                .opacity(0.85)
                        }
                        .padding(.top, 4)
                    }
                }
            } compactLeading: {
                // Compact leading (left pill on Dynamic Island)
                Text("\(context.state.glucose)")
                    .font(.system(size: 14, weight: .black, design: .rounded))
                    .foregroundColor(context.state.color)
            } compactTrailing: {
                // Compact trailing (right pill on Dynamic Island)
                Text(context.state.trendArrow)
                    .font(.system(size: 12))
            } minimal: {
                // Minimal (when another Live Activity is active)
                Text("\(context.state.glucose)")
                    .font(.system(size: 12, weight: .black, design: .rounded))
                    .foregroundColor(context.state.color)
            }
        }
    }
    
    @ViewBuilder
    func lockScreenView(context: ActivityViewContext<GlucoseActivityAttributes>) -> some View {
        HStack(spacing: 16) {
            // Left: glucose
            VStack(spacing: 2) {
                Text(context.state.statusLabel)
                    .font(.system(size: 9, weight: .heavy))
                    .tracking(1)
                    .foregroundColor(context.state.color)
                
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text("\(context.state.glucose)")
                        .font(.system(size: 40, weight: .black, design: .rounded))
                        .foregroundColor(context.state.color)
                    Text(context.state.trendArrow)
                        .font(.system(size: 18))
                }
                .opacity(context.state.isStale ? 0.5 : 1)
                
                Text("mg/dL")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundColor(.white.opacity(0.3))
            }
            
            Spacer()
            
            // Right: stats
            VStack(alignment: .trailing, spacing: 8) {
                // 24-hour average
                if context.state.avg > 0 {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("24H AVERAGE")
                            .font(.system(size: 8, weight: .bold))
                            .tracking(1)
                            .foregroundColor(.white.opacity(0.3))

                        Text("\(context.state.avg)")
                            .font(.system(size: 18, weight: .bold, design: .rounded))
                            .foregroundColor(.white.opacity(0.85))
                    }
                }

                // Time
                HStack(spacing: 4) {
                    Circle()
                        .fill(context.state.isStale ? Color.orange : Color.green)
                        .frame(width: 6, height: 6)
                    Text(context.state.timestamp, style: .relative)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(context.state.isStale ? .orange : .white.opacity(0.5))
                        .multilineTextAlignment(.trailing)
                }
            }
        }
        .padding(16)
        .background(Color(red: 0.09, green: 0.086, blue: 0.06))
    }
}
