import Foundation

/// What the snapshot says at a given moment, which may be later than when it was made.
struct Moment {
    enum Session { case none, running, paused, finished }

    let date: Date
    let has: Bool
    let h12: Bool
    let light: Bool
    let stale: Bool
    var session = Session.none
    var run: Snapshot.Run? = nil
    var elapsed: Double = 0
    var goal: Double = 0
    var focused: Double = 0
    var left: Double = 0
    var items: [Snapshot.Item] = []
    /// The next thing planned: name, minutes after midnight, length, and whether it is under way or tomorrow.
    var next: (name: String, at: Int, length: Int, now: Bool, day: String?, id: Int?)? = nil
    var streak = 0
    var heat: [Double] = []
    var heatDay = 0
    var best: Double = 0
    var routines: [Snapshot.Routine] = []

    var minute: Int { Fmt.minuteOfDay(date) }

    /// A finished session stays on the card this long if the app never says otherwise.
    static let lingers: TimeInterval = 15 * 60

    init(_ snapshot: Snapshot?, at date: Date) {
        self.date = date
        let s = snapshot ?? Snapshot()
        has = snapshot != nil
        h12 = s.h12
        light = s.light
        stale = s.day != Fmt.dayKey(date)
        goal = s.goal
        streak = s.streak
        best = s.best

        if let r = s.run {
            if r.isFinished(at: date) {
                if let end = r.endDate, date.timeIntervalSince(end) < Self.lingers { session = .finished }
            } else {
                session = r.paused ? .paused : .running
            }
            run = session == .none ? nil : r
            elapsed = r.elapsed(at: date)
        }
        let counted = s.run.map { $0.isFocus ? $0.elapsed(at: date) / 60 : 0 } ?? 0

        if !stale {
            focused = s.focused + counted
            left = max(0, s.left - (s.run?.mode == "session" ? counted : 0))
            items = s.items
            routines = s.rts
        } else if let r = s.run, r.isFocus, !r.paused {
            focused = min(counted, date.timeIntervalSince(Calendar.current.startOfDay(for: date)) / 60)
        }

        // Next up.
        let m = Fmt.minuteOfDay(date)
        let open = items.filter { $0.st != "done" && !(run != nil && $0.st == "cur") }.sorted { $0.s < $1.s }
        // The page's own pick holds while that item is still open; after that the list decides.
        if let n = s.next, n.today, let i = open.first(where: { $0.n == n.n && $0.s == n.s && $0.s + $0.d > m }) {
            next = (i.n, i.s, i.d, i.s <= m, nil, i.id)
        } else if let i = open.first(where: { $0.s > m }) {
            next = (i.n, i.s, i.d, false, nil, i.id)
        } else if let i = open.first(where: { $0.s + $0.d > m }) {
            next = (i.n, i.s, i.d, true, nil, i.id)
        } else if let n = s.next, !n.today, let made = Self.day(s.day) {
            // The day word is relative to the day the snapshot describes.
            let days = Calendar.current.dateComponents([.day], from: made, to: Calendar.current.startOfDay(for: date)).day ?? 0
            let word = n.w.isEmpty ? "Tomorrow" : n.w
            let weekday = DateFormatter()
            weekday.locale = Locale(identifier: "en_US_POSIX")
            weekday.dateFormat = "EEE"
            let arrived = word == "Tomorrow" ? days == 1 : (days > 0 && days < 8 && weekday.string(from: date) == word)
            if arrived { if n.s > m { next = (n.n, n.s, 0, false, nil, nil) } }
            else if days == 0 || (word != "Tomorrow" && days < 7) { next = (n.n, n.s, 0, false, word, nil) }
        }

        // The dot field slides along as days pass.
        heat = s.heat
        heatDay = s.heatDay
        if stale, !heat.isEmpty, let made = Self.day(s.day) {
            let passed = Calendar.current.dateComponents([.day], from: made, to: Calendar.current.startOfDay(for: date)).day ?? 0
            if passed > 0 {
                var target = s.heatDay + min(passed, 1000)
                while target >= heat.count && heat.count >= 7 {
                    heat.removeFirst(7)
                    heat.append(contentsOf: repeatElement(-1, count: 7))
                    target -= 7
                }
                for i in heat.indices where i <= target && heat[i] < 0 { heat[i] = 0 }
                heatDay = target
            }
        }
    }

    private static func day(_ key: String) -> Date? {
        let p = key.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: p[0], month: p[1], day: p[2]))
    }

    var nextLabel: String {
        guard let n = next else { return "" }
        if let day = n.day { return "\(day), at \(Fmt.clock(n.at, h12))" }
        if n.now { return "Now, until \(Fmt.clock(n.at + n.length, h12))" }
        return "Next, at \(Fmt.clock(n.at, h12))"
    }

    /// Share of today's aim already done.
    var share: Double { goal > 0 ? min(1, focused / goal) : 0 }

    var routinesDone: Int { routines.filter(\.done).count }
    var nextRoutine: Snapshot.Routine? { routines.first { !$0.done } }

    /// Moments at which something on a widget changes by itself.
    static func changes(_ s: Snapshot?, from now: Date, hand: Bool) -> [Date] {
        let cal = Calendar.current
        let start = cal.startOfDay(for: now)
        let midnight = cal.date(byAdding: .day, value: 1, to: start) ?? now.addingTimeInterval(86400)
        var dates: [Date] = [now, midnight]
        if let s {
            for i in s.items {
                for m in [i.s, i.s + i.d] {
                    if let d = cal.date(bySettingHour: m / 60 % 24, minute: m % 60, second: 0, of: now) { dates.append(d) }
                }
            }
            if let n = s.next, let d = cal.date(bySettingHour: n.s / 60 % 24, minute: n.s % 60, second: 0, of: now) { dates.append(d) }
            if let r = s.run, !r.paused {
                if let end = r.endDate, let total = r.total, total > 0 {
                    // One entry per tick of the ruler.
                    let step = max(total / 40, 15)
                    let begin = end.addingTimeInterval(-total)
                    for k in 1...40 { dates.append(begin.addingTimeInterval(Double(k) * step)) }
                    dates.append(contentsOf: [end, end.addingTimeInterval(lingers)])
                } else {
                    for k in 1...48 { dates.append(now.addingTimeInterval(Double(k) * 300)) }
                }
            }
        }
        if hand {
            // The dial's needle: every five minutes for a few hours, then every half hour.
            var t = now
            while t < midnight {
                let step: TimeInterval = t.timeIntervalSince(now) < 4 * 3600 ? 300 : 1800
                t = Date(timeIntervalSince1970: (floor(t.timeIntervalSince1970 / step) + 1) * step)
                dates.append(t)
            }
        }
        return Array(Set(dates.filter { $0 >= now && $0 <= midnight })).sorted()
    }
}
