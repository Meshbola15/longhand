import Foundation

/// The JSON the page pushes (see the widgets contract). Every field is tolerant of being missing.
struct Snapshot: Codable, Equatable {
    /// One round of a pomodoro or step of a routine: its length in seconds, and what to say when it ends.
    struct Phase: Codable, Hashable {
        var m: Double = 0
        var brk = false
        var n = ""
        var t: String? = nil
        var b: String? = nil
    }
    struct Run: Codable, Equatable {
        var mode = "session"
        var name = ""
        var brk = false
        var start: Double? = nil
        var end: Double? = nil
        var total: Double? = nil
        var el: Double = 0
        var paused = false
        /// Whether its time counts towards today. False for a break, a breathing minute and a routine.
        var focus: Bool? = nil
        /// The part that is running, then the ones that follow it by themselves.
        var ph: [Phase] = []
    }
    struct Item: Codable, Equatable {
        var id: Int = 0
        var n = ""
        var s = 0
        var d = 0
        var st = "up"
    }
    struct Next: Codable, Equatable {
        var n = ""
        var s = 0
        var today = true
        /// The day, in a word, when it is not today: "Tomorrow", "Mon".
        var w = ""
    }
    struct Routine: Codable, Equatable {
        var id = ""
        var n = ""
        var t = 0
        var done = false
        var h = ""
    }

    var at: Double = 0
    var day = ""
    var h12 = true
    var light = false
    var run: Run? = nil
    var goal: Double = 0
    var focused: Double = 0
    var left: Double = 0
    var items: [Item] = []
    var next: Next? = nil
    var streak = 0
    var heat: [Double] = []
    var heatDay = 0
    var best: Double = 0
    var rts: [Routine] = []
    var waiting = 0
    /// Whether the live timer is turned on in the app.
    var live = true
}

private extension KeyedDecodingContainer {
    func opt<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }
}

extension Snapshot {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = c.opt(.at, 0); day = c.opt(.day, ""); h12 = c.opt(.h12, true); light = c.opt(.light, false)
        run = (try? c.decodeIfPresent(Run.self, forKey: .run)) ?? nil
        goal = c.opt(.goal, 0); focused = c.opt(.focused, 0); left = c.opt(.left, 0)
        items = c.opt(.items, []); next = (try? c.decodeIfPresent(Next.self, forKey: .next)) ?? nil
        streak = c.opt(.streak, 0); heat = c.opt(.heat, []); heatDay = c.opt(.heatDay, 0)
        best = c.opt(.best, 0); rts = c.opt(.rts, []); waiting = c.opt(.waiting, 0)
        live = c.opt(.live, true)
    }
}

extension Snapshot.Phase {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        m = c.opt(.m, 0); brk = c.opt(.brk, false); n = c.opt(.n, "")
        t = (try? c.decodeIfPresent(String.self, forKey: .t)) ?? nil
        b = (try? c.decodeIfPresent(String.self, forKey: .b)) ?? nil
    }
}

extension Snapshot.Next {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = c.opt(.n, ""); s = c.opt(.s, 0); today = c.opt(.today, true); w = c.opt(.w, "")
    }
}

// Item ids can be as large as Date.now(); a missing field must not drop the whole list.
extension Snapshot.Item {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.opt(.id, 0); n = c.opt(.n, ""); s = c.opt(.s, 0); d = c.opt(.d, 0); st = c.opt(.st, "up")
    }
}

extension Snapshot.Routine {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.opt(.id, ""); n = c.opt(.n, ""); t = c.opt(.t, 0); done = c.opt(.done, false); h = c.opt(.h, "")
    }
}

extension Snapshot.Run {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = c.opt(.mode, "session"); name = c.opt(.name, ""); brk = c.opt(.brk, false)
        start = (try? c.decodeIfPresent(Double.self, forKey: .start)) ?? nil
        end = (try? c.decodeIfPresent(Double.self, forKey: .end)) ?? nil
        total = (try? c.decodeIfPresent(Double.self, forKey: .total)) ?? nil
        el = c.opt(.el, 0); paused = c.opt(.paused, false)
        focus = (try? c.decodeIfPresent(Bool.self, forKey: .focus)) ?? nil
        ph = c.opt(.ph, [])
    }

    /// The same run in the round or step it has reached by `date`. The page does this too, when it is open.
    func rolled(at date: Date) -> Snapshot.Run {
        var r = self
        while r.ph.count > 1, r.isFinished(at: date), let end = r.end {
            r.ph.removeFirst()
            let p = r.ph[0]
            r.start = end; r.end = end + p.m * 1000; r.total = p.m; r.el = 0; r.brk = p.brk
            r.focus = r.mode == "pomodoro" && !p.brk
        }
        return r
    }

    /// Seconds run so far at `date`, never past the total.
    func elapsed(at date: Date) -> Double {
        let raw = paused ? el : date.timeIntervalSince1970 - (start ?? date.timeIntervalSince1970 * 1000) / 1000
        return max(0, min(raw, total ?? .greatestFiniteMagnitude))
    }
    var startDate: Date { Date(timeIntervalSince1970: (start ?? 0) / 1000) }
    var endDate: Date? { end.map { Date(timeIntervalSince1970: $0 / 1000) } }
    func isFinished(at date: Date) -> Bool {
        guard !paused, let e = endDate else { return false }
        return date >= e
    }
    var isFocus: Bool { focus ?? (!brk && ["session", "pomodoro", "stopwatch"].contains(mode)) }
    var verb: String {
        if paused { return "Paused" }
        if brk { return "Break" }
        switch mode {
        case "breathe": return "Breathing"
        case "routine": return "Routine"
        default: return "Focusing"
        }
    }
}

enum Fmt {
    /// 185 -> "3h 5m", 60 -> "1h", 45 -> "45m"
    static func dur(_ minutes: Double) -> String {
        let m = max(0, Int(minutes.rounded()))
        if m < 60 { return "\(m)m" }
        return m % 60 == 0 ? "\(m / 60)h" : "\(m / 60)h \(m % 60)m"
    }
    /// Minutes after midnight -> "1:00 PM" or "13:00"
    static func clock(_ minutes: Int, _ h12: Bool) -> String {
        let t = ((minutes % 1440) + 1440) % 1440
        let h = t / 60, m = String(format: "%02d", t % 60)
        return h12 ? "\(h % 12 == 0 ? 12 : h % 12):\(m) \(h < 12 ? "AM" : "PM")" : "\(String(format: "%02d", h)):\(m)"
    }
    static func clock(_ date: Date, _ h12: Bool) -> String { clock(minuteOfDay(date), h12) }
    static func minuteOfDay(_ date: Date) -> Int {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return (c.hour ?? 0) * 60 + (c.minute ?? 0)
    }
    /// A still clock, for a paused session: "49:38" or "1:02:03"
    static func timer(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded()))
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
    static func dayKey(_ date: Date) -> String {
        let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}
