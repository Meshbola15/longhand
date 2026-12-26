import ActivityKit
import Foundation
import UserNotifications

struct SessionAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var mode: String
        var name: String
        var brk: Bool
        var start: Double?
        var end: Double?
        var total: Double?
        var el: Double
        var paused: Bool
        var h12: Bool
        var light: Bool
        var ph: [Snapshot.Phase]

        var run: Snapshot.Run {
            Snapshot.Run(mode: mode, name: name, brk: brk, start: start, end: end, total: total, el: el, paused: paused, ph: ph)
        }
    }
}

extension SessionAttributes.ContentState {
    init(_ r: Snapshot.Run, h12: Bool, light: Bool) {
        // While running, `el` moves every second and `start` jitters; neither should count as a change.
        let second = { (ms: Double?) in ms.map { ($0 / 1000).rounded() * 1000 } }
        self.init(mode: r.mode, name: r.name, brk: r.brk, start: second(r.start), end: second(r.end), total: r.total,
                  el: r.paused ? r.el : 0, paused: r.paused, h12: h12, light: light,
                  ph: r.ph.map { Snapshot.Phase(m: $0.m, brk: $0.brk, n: $0.n) })
    }
}

/// The alerts at the end of a session, or of each round and step. They are set from the snapshot and not by the page,
/// so Pause, Finish and 5 more on the Lock Screen move them even when the app is closed.
enum SessionAlerts {
    private static let ids = (0..<8).map { "run-\($0)" }

    static func sync(_ s: Snapshot?) async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        guard let run = s?.run?.rolled(at: Date()), !run.paused, var at = run.endDate else { return }
        for (i, p) in run.ph.prefix(ids.count).enumerated() {
            if i > 0 { at += p.m }
            let wait = at.timeIntervalSinceNow
            guard let title = p.t, wait > 0 else { continue }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = p.b ?? ""
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(0.1, wait), repeats: false)
            try? await center.add(UNNotificationRequest(identifier: ids[i], content: content, trigger: trigger))
        }
    }
}

/// Starts, updates and ends the Lock Screen activity from the snapshot's `run`.
enum SessionActivity {
    /// Set once the activity has started, until the session ends. If it is gone by then, it was swiped away and stays away.
    private static let started = "live-started"

    @available(iOS 16.2, *)
    static func sync(_ s: Snapshot?) async {
        let keep = UserDefaults.standard
        if s?.run == nil || s?.live == false { keep.removeObject(forKey: started) }
        let live = Activity<SessionAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }
        guard let s, s.live, let run = s.run?.rolled(at: Date()), !(run.isFinished(at: Date()) && live.isEmpty) else {
            for a in Activity<SessionAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
            return
        }
        let state = SessionAttributes.ContentState(run, h12: s.h12, light: s.light)
        let content = ActivityContent(state: state, staleDate: run.paused ? nil : run.endDate)
        if let first = live.first {
            if first.content.state != state { await first.update(content) }
            for extra in live.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
        } else if !keep.bool(forKey: started), ActivityAuthorizationInfo().areActivitiesEnabled {
            // iOS only allows this while the app is on screen. The plugin tries again each time the app is opened.
            do {
                _ = try Activity.request(attributes: SessionAttributes(), content: content, pushType: nil)
                keep.set(true, forKey: started)
            }
            catch { NSLog("LonghandWidgets: Live Activity not started: \(error)") }
        }
    }
}
