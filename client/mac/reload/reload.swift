// Asks macOS to redraw Longhand's widgets. macOS only listens to the app itself, so this is loaded into the app rather than run beside it.
import WidgetKit

@_cdecl("lh_reload_widgets")
public func reloadWidgets() { WidgetCenter.shared.reloadAllTimelines() }
