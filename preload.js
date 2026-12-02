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
  onLibProgress: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('lib:progress', h); return () => ipcRenderer.removeListener('lib:progress', h); },
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  onUpdate: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('update:status', h);
    return () => ipcRenderer.removeListener('update:status', h);
  }
});
