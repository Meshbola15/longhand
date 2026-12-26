import ActivityKit
import Capacitor
import UIKit
import WidgetKit

@objc(LonghandWidgetsPlugin)
public class LonghandWidgetsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LonghandWidgetsPlugin"
    public let jsName = "LonghandWidgets"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "live", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveSettings", returnType: CAPPluginReturnPromise)
    ]
    /// Activity changes run one after another, or two quick updates could start two activities.
    private var last: Task<Void, Never>?

    public override func load() {
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(),
            { _, observer, _, _, _ in
                guard let observer else { return }
                let plugin = Unmanaged<LonghandWidgetsPlugin>.fromOpaque(observer).takeUnretainedValue()
                DispatchQueue.main.async { plugin.notifyListeners("command", data: [:]) }
            },
            Store.queued as CFString, nil, .deliverImmediately)
        // An activity can only start while the app is on screen, so one that could not start yet gets another chance.
        NotificationCenter.default.addObserver(self, selector: #selector(opened), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func opened() { show(Store.snapshot()) }

    private func show(_ s: Snapshot?, alerts: Bool = false) {
        let previous = last
        last = Task {
            await previous?.value
            if alerts { await SessionAlerts.sync(s) }
            if #available(iOS 17.0, *) { await SessionActivity.sync(s) }
        }
    }

    deinit {
        CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), let data = json.data(using: .utf8), Store.decode(data) != nil else {
            call.reject("update needs a snapshot in `json`")
            return
        }
        let before = Store.snapshot().map(Store.signature)
        Store.save(data)
        let now = Store.snapshot()
        if before != now.map(Store.signature) { WidgetCenter.shared.reloadAllTimelines() }
        show(now, alerts: true)
        call.resolve()
    }

    /// Whether the phone lets the live timer show.
    @objc func live(_ call: CAPPluginCall) {
        if #available(iOS 17.0, *) { call.resolve(["ok": ActivityAuthorizationInfo().areActivitiesEnabled]) } else { call.resolve(["ok": false]) }
    }

    /// Opens the phone's own settings for the app, where Live Activities is a switch.
    @objc func liveSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    @objc func take(_ call: CAPPluginCall) {
        call.resolve(["json": Store.take()])
    }
}
