import SwiftUI
import WidgetKit
import AppIntents

/// Every Home Screen card is drawn on the design's own grid (176 pt tall, the large one 368 square)
/// and scaled to whatever size the phone gives it.
struct Card<Content: View>: View {
    let m: Moment
    var base: CGFloat = 176
    var pad: CGFloat = 18
    @ViewBuilder var content: (Ink, CGFloat) -> Content
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        GeometryReader { g in
            let u = min(g.size.height, base > 176 ? g.size.width : g.size.height) / base
            let ink = Ink(light: m.light, tinted: mode != .fullColor)
            content(ink, u)
                .padding(pad * u)
                .frame(width: g.size.width, height: g.size.height)
                .foregroundStyle(ink.t1)
        }
    }
}

private extension View {
    /// Text set tight, as in the design.
    func tight(_ size: CGFloat, _ em: CGFloat) -> some View { tracking(size * em) }
}

private func small(_ text: String, _ ink: Ink, _ u: CGFloat) -> some View {
    Text(text).font(.lh(14 * u)).tight(14 * u, -0.012).foregroundStyle(ink.t2)
}

// MARK: - Timer / next

/// The session's clock, ticking by itself.
struct Clock: View {
    let run: Snapshot.Run
    let elapsed: Double
    var body: some View {
        if run.paused {
            Text(Fmt.timer(run.total.map { $0 - elapsed } ?? elapsed))
        } else if let end = run.endDate, let total = run.total {
            Text(timerInterval: end.addingTimeInterval(-total)...end, countsDown: true)
        } else {
            Text(timerInterval: run.startDate...run.startDate.addingTimeInterval(86400), countsDown: false)
        }
    }
}

struct Ruler: View {
    var progress: Double?
    let ink: Ink
    let u: CGFloat
    var body: some View {
        let needle = progress.map { Int(($0 * 40).rounded()) }
        HStack(spacing: 0) {
            ForEach(0..<41, id: \.self) { i in
                if i == needle {
                    Capsule().fill(ink.acc).frame(width: 4 * u, height: 22 * u).widgetAccentable()
                } else {
                    let past = progress.map { Double(i) / 40 < $0 } ?? false
                    Capsule().fill(past ? ink.t1 : ink.ring0).frame(width: 2 * u, height: (past ? 16 : 10) * u)
                }
                if i < 40 { Spacer(minLength: 0) }
            }
        }
        .frame(height: 22 * u)
        .accessibilityHidden(true)
    }
}

struct RoundButton<I: AppIntent, Label: View>: View {
    let intent: I
    let name: String
    let ink: Ink
    let u: CGFloat
    @ViewBuilder var label: () -> Label
    var body: some View {
        Button(intent: intent) {
            label().frame(width: 44 * u, height: 44 * u).background(Circle().fill(ink.fill2))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
    }
}

struct NextCard: View {
    let m: Moment
    var body: some View {
        Card(m: m) { ink, u in
            VStack(spacing: 0) {
                top(ink, u)
                Spacer(minLength: 0)
                Ruler(progress: progress, ink: ink, u: u)
                Spacer(minLength: 0)
                bottom(ink, u).frame(height: 44 * u)
            }
        }
    }

    private var progress: Double? {
        guard let r = m.run, let total = r.total, total > 0 else { return nil }
        return min(1, m.elapsed / total)
    }

    private func head(_ label: String, _ title: String, _ ink: Ink, _ u: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 1 * u) {
            small(label, ink, u).lineLimit(1)
            Text(title).font(.lh(21 * u, .bold)).tight(21 * u, -0.025).lineLimit(1).minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func big(_ text: some View, _ u: CGFloat) -> some View {
        text.font(.lh(44 * u, .semibold)).monospacedDigit().tight(44 * u, -0.045)
            .lineLimit(1).minimumScaleFactor(0.6)
    }

    @ViewBuilder private func top(_ ink: Ink, _ u: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 12 * u) {
            if let r = m.run {
                head(m.session == .finished ? "Finished" : r.verb, r.name.isEmpty ? "Session" : r.name, ink, u)
                if m.session == .finished {
                    big(Text(Fmt.dur(m.elapsed / 60)), u)
                } else {
                    big(Clock(run: r, elapsed: m.elapsed).multilineTextAlignment(.trailing), u)
                        .frame(width: ((r.total ?? 0) - (r.paused ? m.elapsed : 0) >= 3600 ? 168 : 124) * u, alignment: .trailing)
                }
            } else if let n = m.next {
                head(m.nextLabel, n.name, ink, u)
                if n.length > 0 { big(Text(Fmt.dur(Double(n.length))), u).fixedSize() }
            } else {
                head("Nothing planned yet", "Free", ink, u)
            }
        }
        .frame(height: 46 * u, alignment: .top)
    }

    @ViewBuilder private func bottom(_ ink: Ink, _ u: CGFloat) -> some View {
        HStack(spacing: 8 * u) {
            if let r = m.run {
                if let total = r.total {
                    // A paused session has no settled end; say where it would land if resumed now.
                    let end = r.paused ? m.date.addingTimeInterval(total - m.elapsed) : (r.endDate ?? m.date)
                    small("\(Fmt.clock(r.startDate, m.h12)) to \(Fmt.clock(end, m.h12))", ink, u).monospacedDigit().lineLimit(1)
                } else {
                    small("Since \(Fmt.clock(r.startDate, m.h12))", ink, u).monospacedDigit()
                }
                Spacer(minLength: 0)
                if m.session != .finished {
                    RoundButton(intent: PauseIntent(), name: r.paused ? "Resume" : "Pause", ink: ink, u: u) {
                        if r.paused { PlayGlyph().frame(width: 20 * u, height: 20 * u) } else { PauseGlyph().frame(width: 20 * u, height: 20 * u) }
                    }
                    if r.total != nil {
                        RoundButton(intent: MoreIntent(), name: "Add 5 minutes", ink: ink, u: u) {
                            Text("+5").font(.lh(15 * u, .semibold))
                        }
                    }
                }
            } else if let n = m.next, n.length > 0, n.day == nil {
                small("\(Fmt.clock(n.at, m.h12)) to \(Fmt.clock(n.at + n.length, m.h12))", ink, u).monospacedDigit().lineLimit(1)
                Spacer(minLength: 0)
                RoundButton(intent: StartIntent(minutes: n.length, task: n.id), name: "Start \(n.name)", ink: ink, u: u) {
                    PlayGlyph().frame(width: 20 * u, height: 20 * u)
                }
            } else {
                Spacer()
            }
        }
    }
}

// MARK: - Focused today

struct RingCard: View {
    let m: Moment
    var body: some View {
        Card(m: m, pad: 14) { ink, u in
            VStack(spacing: 0) {
                ZStack {
                    Circle().stroke(ink.ring0, lineWidth: 14 * u)
                    if m.share > 0 {
                        Circle().trim(from: 0, to: m.share)
                            .stroke(ink.acc, style: StrokeStyle(lineWidth: 14 * u, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                            .widgetAccentable()
                    }
                    Text(Fmt.dur(m.focused)).font(.lh(20 * u, .bold)).monospacedDigit().tight(20 * u, -0.03)
                        .lineLimit(1).minimumScaleFactor(0.7).frame(width: 74 * u)
                }
                .frame(width: 99 * u, height: 99 * u)
                .frame(width: 118 * u, height: 118 * u)
                Spacer(minLength: 0)
                small(m.goal > 0 ? "of \(Fmt.dur(m.goal)) today" : "today", ink, u).lineLimit(1).minimumScaleFactor(0.8)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Focused today, \(Fmt.dur(m.focused))" + (m.goal > 0 ? " of \(Fmt.dur(m.goal))" : ""))
        }
    }
}

// MARK: - Streak

struct StreakCard: View {
    let m: Moment
    var body: some View {
        Card(m: m) { ink, u in
            let lit = min(m.streak, 14)
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 7 * u) {
                    ForEach(0..<2, id: \.self) { row in
                        HStack(spacing: 7 * u) {
                            ForEach(0..<7, id: \.self) { col in
                                let i = row * 7 + col
                                Circle().fill(i == lit - 1 ? ink.acc : (i < lit ? ink.t1 : ink.ring0))
                                    .frame(width: 10 * u, height: 10 * u)
                                    .widgetAccentable(i == lit - 1)
                            }
                        }
                    }
                }
                .padding(.top, 4 * u)
                Spacer(minLength: 0)
                Text(m.streak == 1 ? "1 day" : "\(m.streak) days").font(.lh(30 * u, .bold)).monospacedDigit().tight(30 * u, -0.035)
                    .lineLimit(1).minimumScaleFactor(0.7)
                small("Weekends never break your streak", ink, u).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Streak, \(m.streak) days. Weekends never break your streak")
        }
    }
}

// MARK: - Your day

/// An arc on the 12 hour dial, between two times of day.
private struct DialArc: Shape {
    let from: Double
    let to: Double
    func path(in r: CGRect) -> Path {
        let u = r.width / 332
        var p = Path()
        p.addArc(center: CGPoint(x: r.midX, y: r.midY), radius: 148 * u,
                 startAngle: .degrees(from / 720 * 360 - 90), endAngle: .degrees(to / 720 * 360 - 90), clockwise: false)
        return p
    }
}

struct Dial: View {
    let m: Moment
    let ink: Ink
    let u: CGFloat

    /// A 12 hour face can't hold a longer day, so a long one shows the hours around now.
    private var shown: [Snapshot.Item] {
        let all = m.items.sorted { $0.s < $1.s }
        guard let first = all.first, let last = all.map({ $0.s + $0.d }).max(), last - first.s > 720 else { return all }
        let from = m.minute - 240, to = m.minute + 480
        return all.filter { $0.s + $0.d > from && $0.s + $0.d <= to || $0.s >= from && $0.s < to }
    }

    var body: some View {
        let c = CGPoint(x: 166 * u, y: 166 * u)
        func point(_ turn: Double, _ r: CGFloat) -> CGPoint {
            CGPoint(x: c.x + sin(turn * 2 * .pi) * r * u, y: c.y - cos(turn * 2 * .pi) * r * u)
        }
        let face = ink.tinted ? Color.white.opacity(0.14) : Color(hex: 0xFBF9F7)
        let mark = ink.tinted ? Color.white : Color(hex: 0x141110)
        return ZStack {
            Circle().stroke(Color.black.opacity(ink.tinted ? 0.12 : (ink.light ? 0.07 : 0.24)), lineWidth: 32 * u).frame(width: 296 * u, height: 296 * u)
            Circle().stroke(face, lineWidth: 42 * u).frame(width: 216 * u, height: 216 * u)
            ForEach([true, false], id: \.self) { hour in
                Path { p in
                    for i in 0..<60 where (i % 5 == 0) == hour {
                        p.move(to: point(Double(i) / 60, 126))
                        p.addLine(to: point(Double(i) / 60, hour ? 116 : 121))
                    }
                }
                .stroke(mark.opacity(hour ? 1 : 0.55), style: StrokeStyle(lineWidth: (hour ? 2.2 : 1.1) * u, lineCap: .round))
            }
            ForEach(1...12, id: \.self) { h in
                Text("\(h)").font(.lh(14 * u, .semibold)).foregroundStyle(mark).position(point(Double(h) / 12, 101))
            }
            ForEach(shown, id: \.id) { i in
                let from = Double(i.s + 5), to = Double(max(i.s + 6, i.s + i.d - 5))
                DialArc(from: from, to: to)
                    .stroke(i.st == "done" ? ink.fill2 : (i.st == "cur" ? ink.t1 : (ink.light && !ink.tinted ? Color(hex: 0x17120F, 0.3) : Color.white.opacity(0.34))),
                            style: StrokeStyle(lineWidth: 22 * u, lineCap: .round))
                    .widgetAccentable(i.st == "cur")
            }
            Path { p in
                p.move(to: point(Double(m.minute) / 720, 94))
                p.addLine(to: point(Double(m.minute) / 720, 134))
            }
            .stroke(ink.needle, style: StrokeStyle(lineWidth: 4.5 * u, lineCap: .round))
            .widgetAccentable()
        }
        .frame(width: 332 * u, height: 332 * u)
    }
}

struct DayCard: View {
    let m: Moment
    var body: some View {
        Card(m: m, base: 368) { ink, u in
            let empty = m.items.isEmpty && m.left < 0.5
            ZStack {
                Dial(m: m, ink: ink, u: u)
                VStack(spacing: 1 * u) {
                    Text(empty ? "Free" : Fmt.dur(m.left)).font(.lh(30 * u, .bold)).monospacedDigit().tight(30 * u, -0.035)
                    small(empty ? "Nothing planned yet" : "of work left", ink, u)
                }
                .frame(width: 160 * u)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(empty ? "Today on a clock. Free, nothing planned yet" : "Today on a clock, \(Fmt.dur(m.left)) of work left, \(m.items.count) planned")
        }
    }
}

// MARK: - Last 16 weeks

struct YearCard: View {
    let m: Moment
    var body: some View {
        Card(m: m) { ink, u in
            VStack(spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 12 * u) {
                    Text("Last 16 weeks").font(.lh(21 * u, .bold)).tight(21 * u, -0.025).lineLimit(1)
                    Spacer(minLength: 0)
                    if m.best > 0 { small("Longest day \(Fmt.dur(m.best))", ink, u).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8) }
                }
                Spacer(minLength: 0)
                ZStack {
                    dots(ink, u, today: false)
                    dots(ink, u, today: true).widgetAccentable()
                }
                .frame(height: 98 * u)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Focus over the last 16 weeks" + (m.best > 0 ? ", longest day \(Fmt.dur(m.best))" : ""))
        }
    }

    private func dots(_ ink: Ink, _ u: CGFloat, today: Bool) -> some View {
        Canvas { g, size in
            let cw = (size.width - 45 * u) / 16, ch = (size.height - 18 * u) / 7
            for i in 0..<112 where (i == m.heatDay && !m.heat.isEmpty) == today {
                let v = i < m.heat.count ? m.heat[i] : 0
                let d = (v > 0 ? min(12.5, 4 + v / 300 * 8) : 3) * u
                let x = CGFloat(i / 7) * (cw + 3 * u) + cw / 2, y = CGFloat(i % 7) * (ch + 3 * u) + ch / 2
                g.fill(Path(ellipseIn: CGRect(x: x - d / 2, y: y - d / 2, width: d, height: d)),
                       with: .color(today ? ink.acc : (v > 0 ? ink.t1 : ink.ring0)))
            }
        }
    }
}

// MARK: - Start fast

struct StartCard: View {
    let m: Moment
    var body: some View {
        Card(m: m) { ink, u in
            VStack(alignment: .leading, spacing: 0) {
                Text("Start fast").font(.lh(14 * u, .semibold)).tight(14 * u, -0.012).foregroundStyle(ink.t2)
                Spacer(minLength: 0)
                VStack(spacing: 8 * u) {
                    ForEach([[15, 25], [50, 90]], id: \.self) { row in
                        HStack(spacing: 8 * u) {
                            ForEach(row, id: \.self) { n in button(n, ink, u) }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func button(_ minutes: Int, _ ink: Ink, _ u: CGFloat) -> some View {
        let current = m.run != nil && m.session != .finished && m.run?.total == Double(minutes * 60)
        return Button(intent: StartIntent(minutes: minutes)) {
            Text("\(minutes)m").font(.lh(15 * u, .semibold))
                .foregroundStyle(current ? ink.btt : ink.t1)
                .frame(maxWidth: .infinity)
                .frame(height: 50 * u)
                .background(RoundedRectangle(cornerRadius: 17 * u, style: .continuous).fill(current ? ink.btn : ink.fill))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Start \(minutes) minutes")
    }
}

// MARK: - Date and next

struct DateCard: View {
    let m: Moment

    private func format(_ pattern: String) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = pattern
        return f.string(from: m.date)
    }

    var body: some View {
        Card(m: m) { ink, u in
            VStack(alignment: .leading, spacing: 0) {
                Text(format("EEEE")).font(.lh(14 * u, .bold)).foregroundStyle(ink.acc).widgetAccentable()
                Text(format("d")).font(.lh(46 * u, .semibold)).monospacedDigit().tight(46 * u, -0.045)
                    .frame(height: 48 * u)
                Spacer(minLength: 0)
                Text(m.next?.name ?? "Free").font(.lh(14.5 * u, .semibold)).tight(14.5 * u, -0.012).lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                small(m.next == nil ? "Nothing planned yet" : m.nextLabel, ink, u).monospacedDigit().lineLimit(1).minimumScaleFactor(0.75)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }
}

// MARK: - Routines

/// One ring per routine, innermost first: the last four weeks, with gaps where it was missed.
struct Orbits: View {
    let routines: [Snapshot.Routine]
    let ink: Ink
    let u: CGFloat

    var body: some View {
        Canvas { g, _ in draw(&g, dots: false) }
            .overlay(Canvas { g, _ in draw(&g, dots: true) }.widgetAccentable())
            .frame(width: 140 * u, height: 140 * u)
    }

    private func draw(_ g: inout GraphicsContext, dots: Bool) {
        let c = CGPoint(x: 70 * u, y: 70 * u)
        if dots {
            g.stroke(Path { p in p.move(to: CGPoint(x: c.x, y: 2 * u)); p.addLine(to: CGPoint(x: c.x, y: 52 * u)) },
                     with: .color(ink.needle), lineWidth: 2 * u)
        }
        for ring in 0..<max(routines.count, routines.isEmpty ? 3 : 0) {
            let r = (24 + CGFloat(ring) * 10) * u
            let routine = ring < routines.count ? routines[ring] : nil
            if !dots {
                g.stroke(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(ink.fill2), lineWidth: 1 * u)
                guard let history = routine.map({ Array($0.h) }) else { continue }
                // Position k runs from 27 days ago (0) to yesterday (26); today sits at the top.
                var first: Int? = nil, last = 0
                // Each run is stroked by itself, or the path would draw a chord across the gap.
                func end() {
                    guard let a = first else { return }
                    let angle = { (k: Int) in Angle.radians(Double(k + 1) / 28 * 2 * .pi - .pi / 2) }
                    var arc = Path()
                    arc.addArc(center: c, radius: r, startAngle: angle(a), endAngle: angle(last) + .radians(a == last ? 0.001 : 0), clockwise: false)
                    g.stroke(arc, with: .color(ink.t1), style: StrokeStyle(lineWidth: 5 * u, lineCap: .round))
                    first = nil
                }
                for k in 0..<27 {
                    let ago = 27 - k
                    let mark: Character = ago < history.count ? history[ago] : "0"
                    if mark == "0" { end() } else if mark == "1" { if first == nil { first = k }; last = k }
                }
                end()
            } else if let routine {
                let dot = Path(ellipseIn: CGRect(x: c.x - 4 * u, y: c.y - r - 4 * u, width: 8 * u, height: 8 * u))
                if routine.done {
                    g.fill(dot, with: .color(ink.acc))
                } else {
                    g.fill(dot, with: .color(ink.light && !ink.tinted ? .white : Color(hex: 0x0C1440, ink.tinted ? 0 : 1)))
                    g.stroke(dot, with: .color(ink.t1), lineWidth: 1.5 * u)
                }
            }
        }
    }
}

struct RoutinesCard: View {
    let m: Moment

    /// Five rings fit; with more, the window follows the next one due.
    private var rings: [Snapshot.Routine] {
        let all = m.routines
        guard all.count > 5 else { return all }
        let at = all.firstIndex { !$0.done } ?? all.count - 1
        let start = min(max(0, at - 2), all.count - 5)
        return Array(all[start..<start + 5])
    }

    var body: some View {
        Card(m: m) { ink, u in
            let next = m.nextRoutine
            HStack(spacing: 20 * u) {
                Orbits(routines: rings, ink: ink, u: u)
                    .accessibilityElement()
                    .accessibilityLabel("Routines over the last four weeks")
                VStack(alignment: .leading, spacing: 0) {
                    VStack(alignment: .leading, spacing: 0) {
                        if !m.routines.isEmpty { small("\(m.routinesDone) of \(m.routines.count) routines", ink, u).lineLimit(1) }
                        Text(m.routines.isEmpty ? "No routines today" : (next?.n ?? "All done"))
                            .font(.lh(19 * u, .bold)).tight(19 * u, -0.025).lineLimit(m.routines.isEmpty ? 2 : 1).minimumScaleFactor(0.85)
                            .padding(.top, 3 * u).padding(.bottom, 4 * u)
                        if !m.routines.isEmpty {
                            small(next.map { "Next, at \(Fmt.clock($0.t, m.h12))" } ?? "See you tomorrow", ink, u).monospacedDigit().lineLimit(1)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    Spacer(minLength: 0)
                    if let next {
                        Button(intent: RoutineIntent(id: next.id)) { pill("Done", ink, u) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Mark \(next.n) done")
                    } else if !m.routines.isEmpty {
                        pill("Finished", ink, u).opacity(0.5)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        }
    }

    private func pill(_ title: String, _ ink: Ink, _ u: CGFloat) -> some View {
        Text(title).font(.lh(15 * u, .semibold))
            .foregroundStyle(ink.btt)
            .frame(maxWidth: .infinity).frame(height: 44 * u)
            .background(Capsule().fill(ink.btn))
    }
}

// MARK: - Lock Screen accessories

struct PlanCircle: View {
    let m: Moment
    var body: some View {
        VStack(spacing: -1) {
            Text("\(Int((m.share * 100).rounded()))%").font(.lh(20, .bold)).monospacedDigit().tracking(-0.4).widgetAccentable()
            Text("of plan").font(.lh(12, .medium))
        }
        .lineLimit(1).minimumScaleFactor(0.7)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(Int((m.share * 100).rounded())) percent of today's plan")
    }
}

struct StreakCircle: View {
    let m: Moment
    var body: some View {
        VStack(spacing: -1) {
            Text("\(m.streak)").font(.lh(20, .bold)).monospacedDigit().tracking(-0.4).widgetAccentable()
            Text(m.streak == 1 ? "day" : "days").font(.lh(12, .medium))
        }
        .lineLimit(1).minimumScaleFactor(0.7)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Streak, \(m.streak) days")
    }
}

struct NextRectangle: View {
    let m: Moment
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(m.next.map { _ in m.nextLabel.replacingOccurrences(of: ",", with: "") } ?? "Free")
                .font(.lh(13, .medium)).lineLimit(1).minimumScaleFactor(0.8)
            Text(m.next?.name ?? "Nothing planned yet")
                .font(.lh(17, .bold)).tracking(-0.3).lineLimit(2).minimumScaleFactor(0.85).widgetAccentable()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct NextInline: View {
    let m: Moment
    var body: some View {
        if let n = m.next {
            Text("\(Fmt.clock(n.at, m.h12)) \(n.name)").accessibilityLabel("\(m.nextLabel), \(n.name)")
        } else {
            Text("Free").accessibilityLabel("Nothing planned yet")
        }
    }
}
