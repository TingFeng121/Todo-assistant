/**
 * 预加载脚本
 * 为渲染进程提供安全的 API 访问
 */

const { contextBridge, ipcRenderer } = require('electron');

// 暴露安全的 API 给渲染进程
contextBridge.exposeInMainWorld('electronAPI', {
  // 数据存储
  getStore: (key) => ipcRenderer.invoke('get-store', key),
  setStore: (key, value) => ipcRenderer.invoke('set-store', key, value),
  deleteStore: (key) => ipcRenderer.invoke('delete-store', key),
  
  // 数据导出
  exportData: (format) => ipcRenderer.invoke('export-data', format),
  
  // 数据备份
  backupData: () => ipcRenderer.invoke('backup-data'),
  saveTextFile: (payload) => ipcRenderer.invoke('save-text-file', payload),
  saveBinaryFile: (payload) => ipcRenderer.invoke('save-binary-file', payload),
  
  // 快捷命令
  clearChat: () => ipcRenderer.send('clear-chat'),
  exportTodos: () => ipcRenderer.send('export-todos'),
  backupDataManual: () => ipcRenderer.send('backup-data'),
  
  // API 请求
  apiGet: (endpoint) => ipcRenderer.invoke('api-get', endpoint),
  apiPost: (endpoint, data) => ipcRenderer.invoke('api-post', endpoint, data)
});
