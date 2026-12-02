'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  keyStatus: () => ipcRenderer.invoke('key:status'),
  setKey: (key) => ipcRenderer.invoke('key:set', key),
  eodUser: () => ipcRenderer.invoke('eod:user'),
  eodHistory: (ticker, opts) => ipcRenderer.invoke('eod:history', ticker, opts),
  version: () => ipcRenderer.invoke('app:version'),
  libDir: () => ipcRenderer.invoke('lib:dir'),
  libInfo: () => ipcRenderer.invoke('lib:info'),
  libSetSource: (o) => ipcRenderer.invoke('lib:setSource', o),
  libUseDrive: () => ipcRenderer.invoke('lib:useDrive'),
  libChooseDir: () => ipcRenderer.invoke('lib:chooseDir'),
  libResetDir: () => ipcRenderer.invoke('lib:resetDir'),
  libList: () => ipcRenderer.invoke('lib:list'),
  libOpen: () => ipcRenderer.invoke('lib:open'),
  libLoad: (tickers, opts) => ipcRenderer.invoke('lib:load', tickers, opts),
  libSave: (name, rows) => ipcRenderer.invoke('lib:save', name, rows),
  libRemove: (syms) => ipcRenderer.invoke('lib:remove', syms),
  wlGet: () => ipcRenderer.invoke('wl:get'),
  wlSet: (list) => ipcRenderer.invoke('wl:set', list),
  trList: () => ipcRenderer.invoke('tr:list'),
  trAdd: (t) => ipcRenderer.invoke('tr:add', t),
  trUpdate: (id, t) => ipcRenderer.invoke('tr:update', id, t),
  trRemove: (id) => ipcRenderer.invoke('tr:remove', id),
  trExport: () => ipcRenderer.invoke('tr:export'),
  trImport: (mode) => ipcRenderer.invoke('tr:import', mode),
  autoGet: () => ipcRenderer.invoke('auto:get'),
  autoSet: (o) => ipcRenderer.invoke('auto:set', o),
  autoRun: () => ipcRenderer.invoke('auto:run'),
  onAuto: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('auto:status', h); return () => ipcRenderer.removeListener('auto:status', h); },
  onLibChanged: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('lib:changed', h); return () => ipcRenderer.removeListener('lib:changed', h); },
  onLibProgress: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('lib:progress', h); return () => ipcRenderer.removeListener('lib:progress', h); },
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  onUpdate: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('update:status', h);
    return () => ipcRenderer.removeListener('update:status', h);
  }
});
