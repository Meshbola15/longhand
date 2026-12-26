const { contextBridge, ipcRenderer } = require('electron');
const view = new URLSearchParams(location.search).get('v') || 'desk', to = (name, ...a) => ipcRenderer.send('w-' + name, view, ...a);
contextBridge.exposeInMainWorld('lhWidgets', {
  state: ipcRenderer.sendSync('w-state'),
  on: f => ipcRenderer.on('w', (_, m) => f(m)),
  send: c => to('cmd', c),
  over: on => to('over', on),
  place: pos => to('place', pos),
  hide: list => to('hide', list),
  edit: on => to('edit', on),
  menu: key => to('menu', key),
  float: on => to('float', on),
  size: h => to('size', h),
  move: d => to('move', d)
});
