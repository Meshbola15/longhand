import Foundation

/// The App Group files both processes use: the last snapshot and the queue of commands.
enum Store {
    static let group = "group.app.longhand.focus"
    /// Posted across processes when a command is queued, so a live page can take it.
    static let queued = "app.longhand.focus.command"

    #if os(macOS)
    /// The Mac app is not sandboxed and has no App Group. It keeps these files in its own folder, which the widgets may open.
    private static let dir = URL(fileURLWithPath: String(cString: getpwuid(getuid()).pointee.pw_dir))
        .appendingPathComponent("Library/Application Support/Longhand/widgets", isDirectory: true)
    #else
    private static var dir: URL {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    }
    #endif
    private static var snapshotURL: URL { dir.appendingPathComponent("snapshot.json") }
    private static var queueURL: URL { dir.appendingPathComponent("commands.json") }

    private static func locked<T>(_ url: URL, _ body: () -> T) -> T {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var result: T?
        var error: NSError?
        NSFileCoordinator().coordinate(writingItemAt: url, options: .forMerging, error: &error) { _ in result = body() }
        return result ?? body()
    }

    static func decode(_ data: Data) -> Snapshot? { try? JSONDecoder().decode(Snapshot.self, from: data) }

    /// The stored snapshot, with any presses the page has not taken yet already applied.
    static func snapshot() -> Snapshot? {
        guard let data = try? Data(contentsOf: snapshotURL), var s = decode(data) else { return nil }
        for c in commands() where (c["at"] as? Double ?? 0) > s.at { apply(c, to: &s) }
        return s
    }

    static func save(_ data: Data) {
        locked(snapshotURL) { try? data.write(to: snapshotURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    private static func commands() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: queueURL),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return list
    }

    static func enqueue(_ command: [String: Any]) {
        var c = command
        c["at"] = (Date().timeIntervalSince1970 * 1000).rounded()
        locked(queueURL) {
            let list = commands() + [c]
            if let data = try? JSONSerialization.data(withJSONObject: list) { try? data.write(to: queueURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
        }
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(queued as CFString), nil, nil, true)
    }

    /// Oldest first; reading empties the queue. The presses are folded into the stored
    /// snapshot first, so widgets don't jump back before the page pushes its own.
    static func take() -> String {
        locked(queueURL) {
            let list = commands()
            guard !list.isEmpty else { return "[]" }
            if var s = snapshot() {
                s.at = list.compactMap { $0["at"] as? Double }.max() ?? s.at
                if let data = try? JSONEncoder().encode(s) { save(data) }
            }
            try? FileManager.default.removeItem(at: queueURL)
            let data = (try? JSONSerialization.data(withJSONObject: list)) ?? Data("[]".utf8)
            return String(decoding: data, as: UTF8.self)
        }
    }

    /// What a press changes on screen before the page has answered.
    static func apply(_ c: [String: Any], to s: inout Snapshot) {
        let at = c["at"] as? Double ?? Date().timeIntervalSince1970 * 1000
        let when = Date(timeIntervalSince1970: at / 1000)
        // Rounds that ended before the press come first, and their minutes join today's.
        if let r = s.run {
            let now = r.rolled(at: when), done = r.ph.count - now.ph.count
            if done > 0, r.mode == "pomodoro" { s.focused += r.ph.prefix(done).reduce(0) { $0 + ($1.brk ? 0 : $1.m / 60) } }
            s.run = now
        }
        switch c["a"] as? String {
        case "pause":
            guard var r = s.run else { return }
            if r.paused {
                r.start = at - r.el * 1000
                r.end = r.total.map { at + ($0 - r.el) * 1000 }
            } else {
                r.el = r.elapsed(at: when)
            }
            r.paused.toggle()
            s.run = r
        case "more":
            guard var r = s.run, let total = r.total else { return }
            r.total = total + 300
            if !r.ph.isEmpty { r.ph[0].m = total + 300 }
            if let end = r.end { r.end = max(end, r.paused ? end : at) + 300_000 }
            s.run = r
        case "finish":
            guard let r = s.run else { return }
            if r.isFocus {
                let minutes = r.elapsed(at: when) / 60
                s.focused += minutes
                if r.mode == "session" { s.left = max(0, s.left - minutes) }
                if let i = s.items.firstIndex(where: { $0.st == "cur" && $0.n == r.name }) { s.items[i].st = "done" }
            }
            s.run = nil
        case "routine":
            guard let id = c["id"] as? String, let i = s.rts.firstIndex(where: { $0.id == id }) else { return }
            s.rts[i].done = true
            if !s.rts[i].h.isEmpty { s.rts[i].h = "1" + s.rts[i].h.dropFirst() }
        default:
            break
        }
    }

    /// Everything a widget draws, ignoring the parts that move on their own.
    static func signature(_ s: Snapshot) -> Snapshot {
        var t = s
        t.at = 0
        t.waiting = 0
        if var r = t.run, !r.paused {
            r.el = 0
            r.start = r.start.map { ($0 / 2000).rounded() }
            r.end = r.end.map { ($0 / 2000).rounded() }
            t.run = r
        }
        return t
    }
}
