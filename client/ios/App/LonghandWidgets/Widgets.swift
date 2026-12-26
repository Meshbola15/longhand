import SwiftUI
import WidgetKit
#if os(iOS)
import ActivityKit
#endif

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: Snapshot?
    var moment: Moment { Moment(snapshot, at: date) }
}

struct Provider: TimelineProvider {
    /// Only the dial needs entries for the passing of time itself.
    var hand = false

    func placeholder(in context: Context) -> Entry { Entry(date: Date(), snapshot: nil) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: Date(), snapshot: Store.snapshot()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let s = Store.snapshot()
        let now = Date()
        let dates = Moment.changes(s, from: now, hand: hand)
        // Ends at midnight, then asks again for the new day.
        completion(Timeline(entries: dates.map { Entry(date: $0, snapshot: s) }, policy: .atEnd))
    }
}

/// The card's sky, rim and tap target.
private struct Home<V: View>: View {
    let entry: Entry
    let page: String
    let card: (Moment) -> V
    var body: some View {
        let m = entry.moment
        card(m)
            .widgetURL(URL(string: "longhand://open/\(page)"))
            .containerBackground(for: .widget) { ZStack { Sky(light: m.light); Rim(light: m.light) } }
    }
}

private func home<V: View>(_ kind: String, _ name: String, _ about: String, _ family: WidgetFamily, _ page: String,
                           hand: Bool = false, @ViewBuilder _ card: @escaping (Moment) -> V) -> some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: Provider(hand: hand)) { Home(entry: $0, page: page, card: card) }
        .configurationDisplayName(name)
        .description(about)
        .supportedFamilies([family])
        .contentMarginsDisabled()
}

#if os(iOS)
private func accessory<V: View>(_ kind: String, _ name: String, _ about: String, _ family: WidgetFamily, _ page: String,
                                @ViewBuilder _ view: @escaping (Moment) -> V) -> some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: Provider()) { entry in
        view(entry.moment)
            .widgetURL(URL(string: "longhand://open/\(page)"))
            .containerBackground(for: .widget) { if family == .accessoryCircular { AccessoryWidgetBackground() } }
    }
    .configurationDisplayName(name)
    .description(about)
    .supportedFamilies([family])
}

#endif

struct NextWidget: Widget {
    var body: some WidgetConfiguration { home("next", "Timer and next", "The running session, or what comes next.", .systemMedium, "focus") { NextCard(m: $0) } }
}
struct RingWidget: Widget {
    var body: some WidgetConfiguration { home("ring", "Focused today", "Today's focus against your aim.", .systemSmall, "insights") { RingCard(m: $0) } }
}
struct StreakWidget: Widget {
    var body: some WidgetConfiguration { home("streak", "Streak", "Days in a row.", .systemSmall, "insights") { StreakCard(m: $0) } }
}
struct DayWidget: Widget {
    var body: some WidgetConfiguration { home("day", "Your day", "Today's plan on a clock.", .systemLarge, "today", hand: true) { DayCard(m: $0) } }
}
struct YearWidget: Widget {
    var body: some WidgetConfiguration { home("year", "Last 16 weeks", "A dot for every day.", .systemMedium, "insights") { YearCard(m: $0) } }
}
struct StartWidget: Widget {
    var body: some WidgetConfiguration { home("start", "Start fast", "15, 25, 50 or 90 minutes.", .systemSmall, "focus") { StartCard(m: $0) } }
}
struct DateWidget: Widget {
    var body: some WidgetConfiguration { home("date", "Date and next", "Today's date and what's next.", .systemSmall, "plan") { DateCard(m: $0) } }
}
struct RoutinesWidget: Widget {
    var body: some WidgetConfiguration { home("routines", "Routines", "The next routine, and the last four weeks.", .systemMedium, "routines") { RoutinesCard(m: $0) } }
}
#if os(iOS)
struct PlanCircleWidget: Widget {
    var body: some WidgetConfiguration { accessory("lock.plan", "Share of plan", "How much of today's aim is done.", .accessoryCircular, "today") { PlanCircle(m: $0) } }
}
struct StreakCircleWidget: Widget {
    var body: some WidgetConfiguration { accessory("lock.streak", "Streak", "Days in a row.", .accessoryCircular, "insights") { StreakCircle(m: $0) } }
}
struct NextRectangleWidget: Widget {
    var body: some WidgetConfiguration { accessory("lock.next", "Next task", "What comes next.", .accessoryRectangular, "plan") { NextRectangle(m: $0) } }
}
struct NextInlineWidget: Widget {
    var body: some WidgetConfiguration { accessory("lock.inline", "Next task, one line", "What comes next, beside the date.", .accessoryInline, "plan") { NextInline(m: $0) } }
}

struct SessionLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SessionAttributes.self) { context in
            let live = Live(state: context.state, stale: context.isStale)
            LockScreenSession(live: live)
                .background(Ember(light: live.state.light))
                .activityBackgroundTint(Color(hex: live.state.light ? 0xFFE2CC : 0x8E1D09))
                .activitySystemActionForegroundColor(live.state.light ? Color(hex: 0x17120F) : .white)
                .widgetURL(URL(string: "longhand://open/focus"))
        } dynamicIsland: { context in
            // The island is always black.
            let live = Live(state: context.state, stale: context.isStale)
            let ink = Ink()
            let orange = Color(hex: 0xFFB04A)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Mark(size: 40).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(live.name).font(.lh(17, .semibold)).lineLimit(1)
                        Text(live.note).font(.lh(14)).foregroundStyle(ink.t2).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LiveClock(live: live)
                        .font(.lh(30, .semibold)).monospacedDigit().tracking(-1)
                        .multilineTextAlignment(.trailing).lineLimit(1).minimumScaleFactor(0.6)
                        .frame(width: live.hasHours ? 108 : 84, alignment: .trailing)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 10) {
                        LiveBar(live: live, ink: ink).accessibilityHidden(true)
                        LiveButtons(live: live, ink: ink, height: 40)
                    }
                    .padding(.horizontal, 4)
                    .padding(.top, 4)
                }
            } compactLeading: {
                Mark(size: 22, tile: false)
            } compactTrailing: {
                LiveClock(live: live)
                    .font(.lh(15, .semibold)).monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .frame(width: live.hasHours ? 60 : 44)
                    .foregroundStyle(orange)
                    .accessibilityLabel("Session time")
            } minimal: {
                Group {
                    if let range = live.interval, !live.run.paused, !live.finished {
                        ProgressView(timerInterval: range, countsDown: false, label: { EmptyView() }, currentValueLabel: { Mark(size: 14, tile: false) })
                            .progressViewStyle(.circular)
                            .tint(orange)
                    } else {
                        Mark(size: 22, tile: false)
                    }
                }
                .accessibilityLabel("\(live.name), \(live.note)")
            }
            .keylineTint(orange)
            .widgetURL(URL(string: "longhand://open/focus"))
        }
    }
}

#endif

@main
struct LonghandWidgetsBundle: WidgetBundle {
    var body: some Widget {
        NextWidget()
        RingWidget()
        StreakWidget()
        DayWidget()
        YearWidget()
        moreWidgets
        #if os(iOS)
        lockWidgets
        SessionLiveActivity()
        #endif
    }

    @WidgetBundleBuilder var moreWidgets: some Widget {
        StartWidget()
        DateWidget()
        RoutinesWidget()
    }

    #if os(iOS)
    @WidgetBundleBuilder var lockWidgets: some Widget {
        PlanCircleWidget()
        StreakCircleWidget()
        NextRectangleWidget()
        NextInlineWidget()
    }
    #endif
}
