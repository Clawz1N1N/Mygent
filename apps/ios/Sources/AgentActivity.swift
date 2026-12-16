import ActivityKit
import AppIntents
import Foundation

// Only the opaque local token goes into the intent. Activity content comes
// exclusively from the user's chosen notification preview level.
struct AgentTaskAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let title: String
        let detail: String
    }

    let token: String
}

struct StopMygentTask: LiveActivityIntent {
    static var title: LocalizedStringResource = "Stop local task"
    static var openAppWhenRun: Bool = true
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Local activity") var token: String
    init() {}
    init(token: String) { self.token = token }

    @MainActor
    func perform() async throws -> some IntentResult {
        // LiveActivityIntent is performed by the containing app process.
        #if !MYGENT_WIDGET
        ActivityPlugin.shared.stop(token)
        #endif
        return .result()
    }
}

#if MYGENT_WIDGET
import SwiftUI
import WidgetKit

@main
struct MygentActivityWidget: Widget {
    private func stop(_ token: String) -> some View {
        Button(intent: StopMygentTask(token: token)) {
            Image(systemName: "stop.fill")
                .frame(width: 30, height: 30)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.circle)
        .tint(.orange)
        .accessibilityLabel("Stop local task")
    }

    private func detail(_ context: ActivityViewContext<AgentTaskAttributes>) -> some View {
        Text(context.isStale ? "Open Mygent to check progress" : context.state.detail)
            .font(.subheadline)
            .lineLimit(2)
            .privacySensitive()
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentTaskAttributes.self) { context in
            HStack(spacing: 14) {
                Image(systemName: "waveform").foregroundStyle(.orange)
                VStack(alignment: .leading, spacing: 4) {
                    Text(context.state.title).font(.headline).lineLimit(1).privacySensitive()
                    detail(context)
                }
                Spacer(minLength: 0)
                stop(context.attributes.token)
            }
            .padding()
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("Mygent", systemImage: "waveform").foregroundStyle(.orange)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    stop(context.attributes.token)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(context.state.title).lineLimit(1).privacySensitive()
                        detail(context)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Image(systemName: "waveform").foregroundStyle(.orange)
            } compactTrailing: {
                Image(systemName: context.isStale ? "clock" : "ellipsis")
            } minimal: {
                Image(systemName: "waveform").foregroundStyle(.orange)
            }
        }
    }
}
#endif
