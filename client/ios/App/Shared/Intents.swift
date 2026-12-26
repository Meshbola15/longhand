import AppIntents
import WidgetKit

#if os(macOS)
import AppKit
/// The Mac has no Live Activities, so these are plain intents there.
typealias LiveActivityIntent = AppIntent
#endif

/// Queue the press, show its effect at once, and let the page catch up.
@available(iOS 17.0, *)
private func press(_ command: [String: Any]) async {
    Store.enqueue(command)
    WidgetCenter.shared.reloadAllTimelines()
    #if os(iOS)
    // The app may be closed, so what rings at the end is moved here and not by the page.
    await SessionAlerts.sync(Store.snapshot())
    await SessionActivity.sync(Store.snapshot())
    #endif
}

// The session buttons are LiveActivityIntents so the app process runs them.

@available(iOS 17.0, *)
struct PauseIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Pause or resume"
    static var isDiscoverable = false
    func perform() async throws -> some IntentResult {
        await press(["a": "pause"])
        // A moment for a page that is alive in the background to move its own reminders.
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        return .result()
    }
}

@available(iOS 17.0, *)
struct MoreIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Add 5 minutes"
    static var isDiscoverable = false
    func perform() async throws -> some IntentResult {
        await press(["a": "more"])
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        return .result()
    }
}

@available(iOS 17.0, *)
struct FinishIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Finish session"
    static var isDiscoverable = false
    func perform() async throws -> some IntentResult {
        await press(["a": "finish"])
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        return .result()
    }
}

@available(iOS 17.0, *)
struct RoutineIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark routine done"
    static var isDiscoverable = false
    @Parameter(title: "Routine") var id: String
    init() {}
    init(id: String) { self.id = id }
    func perform() async throws -> some IntentResult {
        await press(["a": "routine", "id": id])
        return .result()
    }
}

@available(iOS 17.0, *)
struct StartIntent: AppIntent {
    static var title: LocalizedStringResource = "Start a session"
    static var isDiscoverable = false
    #if os(iOS)
    static var openAppWhenRun = true
    #endif
    @Parameter(title: "Minutes") var minutes: Int
    /// The planned task it is for, so the time is saved to it.
    @Parameter(title: "Task") var task: Int?
    init() {}
    init(minutes: Int, task: Int? = nil) { self.minutes = minutes; self.task = task }
    func perform() async throws -> some IntentResult {
        if let task { await press(["a": "start", "id": task]) } else { await press(["a": "start", "m": minutes]) }
        #if os(macOS)
        // Longhand picks this up while it is open. If it isn't, this opens it.
        if NSRunningApplication.runningApplications(withBundleIdentifier: "app.longhand.focus").isEmpty { NSWorkspace.shared.open(URL(string: "longhand://open/focus")!) }
        #endif
        return .result()
    }
}
