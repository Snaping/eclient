const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eclient', {
  getAccounts: () => ipcRenderer.invoke('db:getAccounts'),
  getAccount: (id) => ipcRenderer.invoke('db:getAccount', id),
  addAccount: (account) => ipcRenderer.invoke('db:addAccount', account),
  updateAccount: (account) => ipcRenderer.invoke('db:updateAccount', account),
  deleteAccount: (id) => ipcRenderer.invoke('db:deleteAccount', id),

  getEmails: (accountId, folder, page, pageSize) =>
    ipcRenderer.invoke('db:getEmails', accountId, folder, page, pageSize),
  getEmail: (id) => ipcRenderer.invoke('db:getEmail', id),
  deleteEmail: (id) => ipcRenderer.invoke('db:deleteEmail', id),
  moveToFolder: (id, folder) => ipcRenderer.invoke('db:moveToFolder', id, folder),
  markRead: (id, read) => ipcRenderer.invoke('db:markRead', id, read),
  toggleStar: (id) => ipcRenderer.invoke('db:toggleStar', id),
  searchEmails: (accountId, query, dateFrom, dateTo) =>
    ipcRenderer.invoke('db:searchEmails', accountId, query, dateFrom, dateTo),
  getFolderCounts: (accountId) => ipcRenderer.invoke('db:getFolderCounts', accountId),

  sendMail: (opts) => ipcRenderer.invoke('mail:send', opts),
  syncMail: (accountId) => ipcRenderer.invoke('mail:sync', accountId),
  downloadAttachment: (attachmentId, savePath) =>
    ipcRenderer.invoke('mail:downloadAttachment', attachmentId, savePath),
  saveFileDialog: (defaultName) => ipcRenderer.invoke('dialog:saveFile', defaultName),
  restartSync: () => ipcRenderer.invoke('app:restartSync'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  onNewMail: (callback) => {
    ipcRenderer.on('new-mail-notification', (_, data) => callback(data));
  },
  onSyncComplete: (callback) => {
    ipcRenderer.on('sync-complete', () => callback());
  },
  onNavigateToInbox: (callback) => {
    ipcRenderer.on('navigate-to-inbox', (_, accountId) => callback(accountId));
  }
});
