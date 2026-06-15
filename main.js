const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, nativeImage, dialog, shell } = require('electron');
const path = require('path');
const Database = require('./src/db/database');
const SmtpClient = require('./src/mail/smtp');
const ImapClient = require('./src/mail/imap');

let mainWindow = null;
let tray = null;
let db = null;
let imapClients = new Map();
let syncTimers = new Map();

const SYNC_INTERVAL = 60000;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  mainWindow.on('close', (e) => {
    if (tray && app.dock) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let trayIcon;
  try {
    trayIcon = nativeImage.createFromPath(iconPath);
    if (trayIcon.isEmpty()) trayIcon = nativeImage.createEmpty();
  } catch {
    trayIcon = nativeImage.createEmpty();
  }

  tray = new Tray(trayIcon);
  const contextMenu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } else { createWindow(); } } },
    { label: '检查新邮件', click: () => { syncAllAccounts(); } },
    { type: 'separator' },
    { label: '退出', click: () => { cleanupAndQuit(); } }
  ]);

  tray.setToolTip('EClient 邮件客户端');
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
    else { createWindow(); }
  });
}

function cleanupAndQuit() {
  syncTimers.forEach(timer => clearInterval(timer));
  syncTimers.clear();
  imapClients.forEach(client => { try { client.logout(); } catch {} });
  imapClients.clear();
  if (tray) { tray.destroy(); tray = null; }
  if (db) { db.close(); db = null; }
  app.quit();
}

function showNotification(title, body, accountId) {
  if (Notification.isSupported()) {
    const notification = new Notification({ title, body, silent: false });
    notification.on('click', () => {
      if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
      mainWindow?.webContents.send('navigate-to-inbox', accountId);
    });
    notification.show();
  }
  if (mainWindow) {
    mainWindow.webContents.send('new-mail-notification', { title, body, accountId });
  }
}

async function syncAccount(accountId) {
  try {
    const account = db.getAccount(accountId);
    if (!account) return;

    if (account.protocol === 'imap') {
      const client = new ImapClient(account);
      const newEmails = await client.fetchNewEmails((email) => {
        const saved = db.saveEmail(email, accountId, 'inbox');
        return saved;
      });
      if (newEmails > 0) {
        showNotification('新邮件', `${account.email}: 收到 ${newEmails} 封新邮件`, accountId);
      }
    } else if (account.protocol === 'pop3') {
      const { Pop3Client } = require('./src/mail/pop3');
      const client = new Pop3Client(account);
      const newEmails = await client.fetchNewEmails((email) => {
        const saved = db.saveEmail(email, accountId, 'inbox');
        return saved;
      });
      if (newEmails > 0) {
        showNotification('新邮件', `${account.email}: 收到 ${newEmails} 封新邮件`, accountId);
      }
    }
  } catch (err) {
    console.error(`Sync error for account ${accountId}:`, err);
  }
}

async function syncAllAccounts() {
  const accounts = db.getAllAccounts();
  for (const account of accounts) {
    await syncAccount(account.id);
  }
  if (mainWindow) {
    mainWindow.webContents.send('sync-complete');
  }
}

function startAutoSync() {
  const accounts = db.getAllAccounts();
  accounts.forEach(account => {
    if (!syncTimers.has(account.id)) {
      syncAccount(account.id);
      const timer = setInterval(() => syncAccount(account.id), SYNC_INTERVAL);
      syncTimers.set(account.id, timer);
    }
  });
}

function setupIpcHandlers() {
  ipcMain.handle('db:getAccounts', () => {
    try { return db.getAllAccounts(); }
    catch (err) { console.error('getAccounts error:', err); throw err; }
  });

  ipcMain.handle('db:getAccount', (_, id) => {
    try { return db.getAccount(id); }
    catch (err) { console.error('getAccount error:', err); throw err; }
  });

  ipcMain.handle('db:addAccount', (_, account) => {
    try { return db.addAccount(account); }
    catch (err) { console.error('addAccount error:', err); throw err; }
  });

  ipcMain.handle('db:updateAccount', (_, account) => {
    try { return db.updateAccount(account); }
    catch (err) { console.error('updateAccount error:', err); throw err; }
  });

  ipcMain.handle('db:deleteAccount', (_, id) => {
    try {
      db.deleteAccount(id);
      if (syncTimers.has(id)) {
        clearInterval(syncTimers.get(id));
        syncTimers.delete(id);
      }
      if (imapClients.has(id)) {
        try { imapClients.get(id).logout(); } catch {}
        imapClients.delete(id);
      }
      return true;
    } catch (err) { console.error('deleteAccount error:', err); throw err; }
  });

  ipcMain.handle('db:getEmails', (_, accountId, folder, page, pageSize) => {
    try { return db.getEmails(accountId, folder, page, pageSize); }
    catch (err) { console.error('getEmails error:', err); throw err; }
  });

  ipcMain.handle('db:getEmail', (_, id) => {
    try { return db.getEmail(id); }
    catch (err) { console.error('getEmail error:', err); throw err; }
  });

  ipcMain.handle('db:deleteEmail', (_, id) => {
    try { return db.deleteEmail(id); }
    catch (err) { console.error('deleteEmail error:', err); throw err; }
  });

  ipcMain.handle('db:moveToFolder', (_, id, folder) => {
    try { return db.moveToFolder(id, folder); }
    catch (err) { console.error('moveToFolder error:', err); throw err; }
  });

  ipcMain.handle('db:markRead', (_, id, read) => {
    try { return db.markRead(id, read); }
    catch (err) { console.error('markRead error:', err); throw err; }
  });

  ipcMain.handle('db:toggleStar', (_, id) => {
    try { return db.toggleStar(id); }
    catch (err) { console.error('toggleStar error:', err); throw err; }
  });

  ipcMain.handle('db:searchEmails', (_, accountId, query, dateFrom, dateTo) => {
    try { return db.searchEmails(accountId, query, dateFrom, dateTo); }
    catch (err) { console.error('searchEmails error:', err); throw err; }
  });

  ipcMain.handle('db:getFolderCounts', (_, accountId) => {
    try { return db.getFolderCounts(accountId); }
    catch (err) { console.error('getFolderCounts error:', err); throw err; }
  });

  ipcMain.handle('db:saveAttachment', (_, attachment) => {
    try { return db.saveAttachment(attachment); }
    catch (err) { console.error('saveAttachment error:', err); throw err; }
  });

  ipcMain.handle('db:getAttachment', (_, id) => {
    try { return db.getAttachment(id); }
    catch (err) { console.error('getAttachment error:', err); throw err; }
  });

  ipcMain.handle('mail:send', async (_, { accountId, to, cc, bcc, subject, html, attachments }) => {
    try {
      const account = db.getAccount(accountId);
      if (!account) throw new Error('账户不存在');
      const smtp = new SmtpClient(account);
      const result = await smtp.send({ to, cc, bcc, subject, html, attachments });

      const attachBuffers = (attachments || []).map(a => ({
        ...a,
        content: a.content && Array.isArray(a.content) ? Buffer.from(a.content) : a.content
      }));

      db.saveEmail({
        messageId: result.messageId || `<sent-${Date.now()}@eclient>`,
        from: account.email,
        fromName: account.displayName || account.email,
        to: Array.isArray(to) ? to.join(', ') : to,
        cc: cc ? (Array.isArray(cc) ? cc.join(', ') : cc) : '',
        bcc: bcc ? (Array.isArray(bcc) ? bcc.join(', ') : bcc) : '',
        subject,
        date: new Date().toISOString(),
        text: html ? html.replace(/<[^>]*>/g, '') : '',
        html: html || '',
        attachments: attachBuffers,
        read: 1,
        starred: 0
      }, accountId, 'sent');

      return result;
    } catch (err) {
      console.error('mail:send error:', err);
      throw err;
    }
  });

  ipcMain.handle('mail:sync', async (_, accountId) => {
    try {
      if (accountId) {
        await syncAccount(accountId);
      } else {
        await syncAllAccounts();
      }
      return true;
    } catch (err) {
      console.error('mail:sync error:', err);
      throw err;
    }
  });

  ipcMain.handle('mail:downloadAttachment', async (_, attachmentId, savePath) => {
    try {
      const attachment = db.getAttachment(attachmentId);
      if (!attachment) throw new Error('附件不存在');
      const fs = require('fs');
      fs.writeFileSync(savePath, attachment.content);
      return true;
    } catch (err) {
      console.error('downloadAttachment error:', err);
      throw err;
    }
  });

  ipcMain.handle('dialog:saveFile', async (_, defaultName) => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        defaultPath: defaultName,
        filters: [{ name: '所有文件', extensions: ['*'] }]
      });
      return result.filePath;
    } catch (err) {
      console.error('saveFile dialog error:', err);
      throw err;
    }
  });

  ipcMain.handle('app:restartSync', () => {
    try {
      syncTimers.forEach(timer => clearInterval(timer));
      syncTimers.clear();
      startAutoSync();
    } catch (err) {
      console.error('restartSync error:', err);
    }
  });

  ipcMain.handle('shell:openExternal', (_, url) => shell.openExternal(url));
}

app.whenReady().then(async () => {
  db = new Database();
  await db.init();

  const accountsDir = path.join(__dirname, 'data', 'attachments');
  const fs = require('fs');
  if (!fs.existsSync(accountsDir)) fs.mkdirSync(accountsDir, { recursive: true });

  createWindow();
  createTray();
  setupIpcHandlers();
  startAutoSync();
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) {
    cleanupAndQuit();
  }
});

app.on('before-quit', () => {
  cleanupAndQuit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else if (mainWindow) mainWindow.show();
});
