// Imitates the phone's side of Capacitor, so the phone build can be tested in a hidden window, with no simulator.
const calls = window.nativeCalls = [], listeners = {};
const kept = { get: ({ key }) => ({ value: localStorage.getItem('native:' + key) }), set: ({ key, value }) => localStorage.setItem('native:' + key, value), remove: ({ key }) => localStorage.removeItem('native:' + key) };
const plugins = {
  App: { getLaunchUrl: () => (u => u && { url: u })(localStorage.getItem('native-launch')), minimizeApp() {} }, Browser: { open() {}, close() {} }, Preferences: kept, SystemBars: { setStyle() {} }, LonghandWidgets: { update() {}, take: () => ({ json: JSON.stringify((window.nativeQueue || []).splice(0)) }), alarm() {}, live: () => ({ ok: !window.nativeBlocked }), liveSettings() {} },
  LocalNotifications: { getPending: () => ({ notifications: [] }), cancel() {}, checkPermissions: () => ({ display: 'granted' }), schedule: () => ({ notifications: [] }), createChannel() {}, removeAllDeliveredNotifications() {}, getDeliveredNotifications: () => ({ notifications: window.nativeShown || [] }), removeDeliveredNotifications() {} }
};
window.androidBridge = {};
window.Capacitor = {
  PluginHeaders: Object.entries(plugins).map(([name, m]) => ({ name, methods: [...Object.keys(m).map(k => ({ name: k, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener' }] })),
  nativePromise: async (plugin, method, options) => { calls.push([plugin, method, options]); return plugins[plugin][method](options || {}); },
  nativeCallback: (plugin, method, options, callback) => { if (method === 'addListener') (listeners[plugin + '.' + options.eventName] ||= []).push(callback); return 'id'; }
};
window.nativeFire = (name, data) => (listeners[name] || []).forEach(f => f(data));
