import SwiftUI
import WidgetKit
import ActivityKit
import AppIntents

/// What the activity says right now. `stale` turns on when the end time passes.
struct Live {
    let state: SessionAttributes.ContentState
    let stale: Bool
    /// iOS draws the activity again when its end has passed, and by then the next round or step may be running.
    var run: Snapshot.Run {
        let run = state.run
        return run.rolled(at: stale ? max(Date(), run.endDate ?? Date()) : Date())
    }
    var finished: Bool { !run.paused && run.endDate != nil && (stale && run.ph.count <= 1 && state.ph.count <= 1 || run.isFinished(at: Date())) }
    var name: String { run.name.isEmpty ? "Session" : run.name }
    var note: String {
        if finished { return "Finished" }
        if run.paused { return "Paused" }
        let step = run.ph.first?.n ?? "", verb = step.isEmpty ? run.verb : step
        if let end = run.endDate { return "\(verb) until \(Fmt.clock(end, state.h12))" }
        return verb
    }
    /// Where the session stops, or would if resumed now.
    var end: Date? {
        guard let total = run.total else { return nil }
        return run.paused ? Date().addingTimeInterval(total - run.el) : run.endDate
    }
    var interval: ClosedRange<Date>? {
        guard let total = run.total, total > 0, let end = run.endDate else { return nil }
        return end.addingTimeInterval(-total)...end
    }
    var hasHours: Bool { (run.total ?? 0) - (run.paused ? run.el : 0) >= 3600 }
}

struct LiveClock: View {
    let live: Live
    var body: some View {
        if live.finished {
            Text("0:00")
        } else {
            Clock(run: live.run, elapsed: live.run.el)
        }
    }
}

struct LiveBar: View {
    let live: Live
    let ink: Ink
    private let color = Color(hex: 0xFFB04A)

    var body: some View {
        if let total = live.run.total, total > 0 {
            if live.run.paused || live.finished {
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(ink.fill2)
                        Capsule().fill(color).frame(width: g.size.width * (live.finished ? 1 : min(1, live.run.el / total)))
                    }
                }
                .frame(height: 8)
            } else if let range = live.interval {
                // The system's own bar is the only one that moves without updates; it is 4 pt, the design's is 8.
                ProgressView(timerInterval: range, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
                    .progressViewStyle(.linear)
                    .tint(color)
                    .scaleEffect(x: 1, y: 2, anchor: .center)
                    .frame(height: 8)
                    .clipShape(Capsule())
            }
        }
    }
}

struct LiveButtons: View {
    let live: Live
    let ink: Ink
    var height: CGFloat = 48

    var body: some View {
        HStack(spacing: 12) {
            if !live.finished {
                Button(intent: PauseIntent()) { pill(live.run.paused ? "Resume" : "Pause", fill: ink.fill2, text: ink.t1) }
                    .accessibilityLabel(live.run.paused ? "Resume session" : "Pause session")
            }
            Button(intent: FinishIntent()) { pill("Finish", fill: ink.btn, text: ink.btt) }
                .accessibilityLabel("Finish session")
        }
        .buttonStyle(.plain)
    }

    private func pill(_ title: String, fill: Color, text: Color) -> some View {
        Text(title).font(.lh(17, .semibold)).foregroundStyle(text)
            .frame(maxWidth: .infinity).frame(height: height)
            .background(Capsule().fill(fill))
    }
}

struct LockScreenSession: View {
    let live: Live
    var body: some View {
        let ink = Ink(light: live.state.light)
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Mark(size: 40)
                VStack(alignment: .leading, spacing: 0) {
                    Text(live.name).font(.lh(17, .semibold)).tracking(-0.2).lineLimit(1)
                    Text(live.note).font(.lh(15)).foregroundStyle(ink.t2).monospacedDigit().lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                LiveClock(live: live)
                    .font(.lh(36, .semibold)).monospacedDigit().tracking(-1.2)
                    .multilineTextAlignment(.trailing).lineLimit(1).minimumScaleFactor(0.7)
                    .frame(width: live.hasHours ? 136 : 100, alignment: .trailing)
            }
            .accessibilityElement(children: .combine)
            if let end = live.end {
                LiveBar(live: live, ink: ink).padding(.top, 14).padding(.bottom, 6).accessibilityHidden(true)
                HStack {
                    Text(Fmt.clock(live.run.startDate, live.state.h12))
                    Spacer()
                    Text(Fmt.clock(end, live.state.h12))
                }
                .font(.lh(13)).monospacedDigit().foregroundStyle(ink.t2)
            }
            LiveButtons(live: live, ink: ink).padding(.top, 14)
        }
        .padding(EdgeInsets(top: 16, leading: 18, bottom: 18, trailing: 18))
        .foregroundStyle(ink.t1)
    }
}
