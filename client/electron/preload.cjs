const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lhMac', {
  h12: process.argv.includes('--lh-h12'),
  alarms: list => ipcRenderer.send('alarms', list),
  onAuth: f => ipcRenderer.on('auth', (_, url) => f(url)),
  onTick: f => ipcRenderer.on('tick', (_, seen) => f(seen)),
  bar: text => ipcRenderer.send('bar', text),
  login: on => ipcRenderer.send('login', on),
  menu: v => ipcRenderer.send('menu', v),
  widgets: data => ipcRenderer.send('widgets', data),
  widgetsSet: v => ipcRenderer.sendSync('widgets-set', v),
  onWidget: f => ipcRenderer.on('widget', (_, c) => f(c)),
  onWidgets: f => ipcRenderer.on('widgets-changed', (_, v) => f(v))
});
