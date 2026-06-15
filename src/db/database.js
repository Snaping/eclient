const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

class EmailDatabase {
  constructor() {
    this.db = null;
    this.dbPath = null;
    this._saveTimer = null;
  }

  async init() {
    const SQL = await initSqlJs();
    const dataDir = path.join(__dirname, '..', '..', 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.dbPath = path.join(dataDir, 'eclient.db');

    if (fs.existsSync(this.dbPath)) {
      const buffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(buffer);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run('PRAGMA foreign_keys = ON;');
    this._initTables();
  }

  _scheduleSave() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._save(), 500);
  }

  _save() {
    if (!this.db || !this.dbPath) return;
    try {
      const data = this.db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(this.dbPath, buffer);
    } catch (err) {
      console.error('DB save error:', err);
    }
  }

  _initTables() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        displayName TEXT DEFAULT '',
        protocol TEXT DEFAULT 'imap',
        smtpHost TEXT NOT NULL,
        smtpPort INTEGER DEFAULT 465,
        smtpSecure INTEGER DEFAULT 1,
        pop3Host TEXT DEFAULT '',
        pop3Port INTEGER DEFAULT 995,
        pop3Secure INTEGER DEFAULT 1,
        imapHost TEXT DEFAULT '',
        imapPort INTEGER DEFAULT 993,
        imapSecure INTEGER DEFAULT 1,
        username TEXT NOT NULL,
        password TEXT NOT NULL,
        createdAt TEXT DEFAULT (datetime('now'))
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS emails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        accountId INTEGER NOT NULL,
        messageId TEXT,
        folder TEXT DEFAULT 'inbox',
        fromAddr TEXT DEFAULT '',
        fromName TEXT DEFAULT '',
        toAddr TEXT DEFAULT '',
        ccAddr TEXT DEFAULT '',
        bccAddr TEXT DEFAULT '',
        subject TEXT DEFAULT '',
        date TEXT DEFAULT '',
        textBody TEXT DEFAULT '',
        htmlBody TEXT DEFAULT '',
        read INTEGER DEFAULT 0,
        starred INTEGER DEFAULT 0,
        uid INTEGER DEFAULT 0,
        syncedAt TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (accountId) REFERENCES accounts(id) ON DELETE CASCADE
      );
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        emailId INTEGER NOT NULL,
        filename TEXT DEFAULT '',
        contentType TEXT DEFAULT 'application/octet-stream',
        size INTEGER DEFAULT 0,
        contentId TEXT DEFAULT '',
        content BLOB,
        inline INTEGER DEFAULT 0,
        FOREIGN KEY (emailId) REFERENCES emails(id) ON DELETE CASCADE
      );
    `);

    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_emails_account_folder ON emails(accountId, folder)',
      'CREATE INDEX IF NOT EXISTS idx_emails_date ON emails(date DESC)',
      'CREATE INDEX IF NOT EXISTS idx_emails_read ON emails(read)',
      'CREATE INDEX IF NOT EXISTS idx_emails_starred ON emails(starred)',
      'CREATE INDEX IF NOT EXISTS idx_emails_subject ON emails(subject)',
      'CREATE INDEX IF NOT EXISTS idx_emails_from ON emails(fromAddr, fromName)',
      'CREATE INDEX IF NOT EXISTS idx_emails_messageId ON emails(messageId)',
      'CREATE INDEX IF NOT EXISTS idx_attachments_emailId ON attachments(emailId)',
      'CREATE INDEX IF NOT EXISTS idx_attachments_contentId ON attachments(contentId)'
    ];
    indexes.forEach(sql => this.db.run(sql));

    this._save();
  }

  _queryAll(sql, params = []) {
    try {
      const stmt = this.db.prepare(sql);
      stmt.bind(params);
      const results = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
      stmt.free();
      return results;
    } catch (err) {
      console.error('DB query error:', err, 'SQL:', sql);
      throw err;
    }
  }

  _queryOne(sql, params = []) {
    const results = this._queryAll(sql, params);
    return results.length > 0 ? results[0] : undefined;
  }

  _run(sql, params = []) {
    try {
      this.db.run(sql, params);
      this._scheduleSave();
    } catch (err) {
      console.error('DB run error:', err, 'SQL:', sql);
      throw err;
    }
  }

  addAccount(account) {
    try {
      this._run(`
        INSERT INTO accounts (email, displayName, protocol, smtpHost, smtpPort, smtpSecure,
          pop3Host, pop3Port, pop3Secure, imapHost, imapPort, imapSecure, username, password)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        account.email, account.displayName, account.protocol,
        account.smtpHost, account.smtpPort, account.smtpSecure,
        account.pop3Host, account.pop3Port, account.pop3Secure,
        account.imapHost, account.imapPort, account.imapSecure,
        account.username, account.password
      ]);

      const result = this._queryOne('SELECT last_insert_rowid() as id');
      return result.id;
    } catch (err) {
      console.error('addAccount error:', err);
      throw new Error(err.message || '保存账户失败');
    }
  }

  updateAccount(account) {
    this._run(`
      UPDATE accounts SET
        email = ?, displayName = ?, protocol = ?,
        smtpHost = ?, smtpPort = ?, smtpSecure = ?,
        pop3Host = ?, pop3Port = ?, pop3Secure = ?,
        imapHost = ?, imapPort = ?, imapSecure = ?,
        username = ?, password = ?
      WHERE id = ?
    `, [
      account.email, account.displayName, account.protocol,
      account.smtpHost, account.smtpPort, account.smtpSecure,
      account.pop3Host, account.pop3Port, account.pop3Secure,
      account.imapHost, account.imapPort, account.imapSecure,
      account.username, account.password,
      account.id
    ]);
  }

  getAccount(id) {
    return this._queryOne('SELECT * FROM accounts WHERE id = ?', [id]);
  }

  getAllAccounts() {
    return this._queryAll('SELECT * FROM accounts ORDER BY createdAt ASC');
  }

  deleteAccount(id) {
    this._run('DELETE FROM attachments WHERE emailId IN (SELECT id FROM emails WHERE accountId = ?)', [id]);
    this._run('DELETE FROM emails WHERE accountId = ?', [id]);
    this._run('DELETE FROM accounts WHERE id = ?', [id]);
  }

  saveEmail(email, accountId, folder) {
    try {
      const existing = this._queryOne(
        'SELECT id FROM emails WHERE messageId = ? AND accountId = ?',
        [email.messageId, accountId]
      );

      if (existing) return existing.id;

      this._run(`
        INSERT INTO emails (accountId, messageId, folder, fromAddr, fromName, toAddr, ccAddr, bccAddr,
          subject, date, textBody, htmlBody, read, starred, uid)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        accountId,
        email.messageId || '',
        folder || 'inbox',
        email.from || '',
        email.fromName || '',
        email.to || '',
        email.cc || '',
        email.bcc || '',
        email.subject || '(无主题)',
        email.date || new Date().toISOString(),
        email.text || '',
        email.html || '',
        email.read ? 1 : 0,
        email.starred ? 1 : 0,
        email.uid || 0
      ]);

      const result = this._queryOne('SELECT last_insert_rowid() as id');
      const emailId = result.id;

      if (email.attachments && email.attachments.length > 0) {
        for (const att of email.attachments) {
          let contentBuf = att.content;
          if (contentBuf && !Buffer.isBuffer(contentBuf)) {
            contentBuf = Buffer.from(contentBuf);
          }
          this._run(`
            INSERT INTO attachments (emailId, filename, contentType, size, contentId, content, inline)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `, [
            emailId,
            att.filename || 'unnamed',
            att.contentType || 'application/octet-stream',
            att.size || (contentBuf ? contentBuf.length : 0),
            att.contentId || '',
            contentBuf || Buffer.alloc(0),
            att.inline ? 1 : 0
          ]);
        }
      }

      return emailId;
    } catch (err) {
      console.error('saveEmail error:', err);
      throw err;
    }
  }

  getEmails(accountId, folder, page = 1, pageSize = 50) {
    const offset = (page - 1) * pageSize;

    const emails = this._queryAll(`
      SELECT e.id, e.accountId, e.messageId, e.folder, e.fromAddr, e.fromName, e.toAddr, e.ccAddr,
        e.subject, e.date, e.read, e.starred,
        (SELECT COUNT(*) FROM attachments WHERE emailId = e.id) as attachmentCount
      FROM emails e
      WHERE e.accountId = ? AND e.folder = ?
      ORDER BY e.date DESC
      LIMIT ? OFFSET ?
    `, [accountId, folder, pageSize, offset]);

    const totalResult = this._queryOne(
      'SELECT COUNT(*) as count FROM emails WHERE accountId = ? AND folder = ?',
      [accountId, folder]
    );

    return { emails, total: totalResult ? totalResult.count : 0, page, pageSize };
  }

  getEmail(id) {
    const email = this._queryOne('SELECT * FROM emails WHERE id = ?', [id]);

    if (email) {
      email.attachments = this._queryAll(
        'SELECT id, filename, contentType, size, contentId, inline FROM attachments WHERE emailId = ?',
        [id]
      );
    }

    return email;
  }

  deleteEmail(id) {
    this._run('DELETE FROM attachments WHERE emailId = ?', [id]);
    this._run('DELETE FROM emails WHERE id = ?', [id]);
  }

  moveToFolder(id, folder) {
    this._run('UPDATE emails SET folder = ? WHERE id = ?', [folder, id]);
  }

  markRead(id, read) {
    this._run('UPDATE emails SET read = ? WHERE id = ?', [read ? 1 : 0, id]);
  }

  toggleStar(id) {
    this._run('UPDATE emails SET starred = CASE WHEN starred = 1 THEN 0 ELSE 1 END WHERE id = ?', [id]);
  }

  searchEmails(accountId, query, dateFrom, dateTo) {
    let sql = `
      SELECT e.id, e.accountId, e.messageId, e.folder, e.fromAddr, e.fromName, e.toAddr, e.ccAddr,
        e.subject, e.date, e.read, e.starred,
        (SELECT COUNT(*) FROM attachments WHERE emailId = e.id) as attachmentCount
      FROM emails e
      WHERE e.accountId = ?
    `;
    const params = [accountId];

    if (query) {
      sql += ` AND (e.fromAddr LIKE ? OR e.fromName LIKE ? OR e.subject LIKE ?)`;
      const likeQuery = `%${query}%`;
      params.push(likeQuery, likeQuery, likeQuery);
    }

    if (dateFrom) {
      sql += ` AND e.date >= ?`;
      params.push(dateFrom);
    }

    if (dateTo) {
      sql += ` AND e.date <= ?`;
      params.push(dateTo);
    }

    sql += ` ORDER BY e.date DESC`;

    return this._queryAll(sql, params);
  }

  getFolderCounts(accountId) {
    const counts = this._queryAll(`
      SELECT folder, COUNT(*) as count,
        SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END) as unread
      FROM emails
      WHERE accountId = ?
      GROUP BY folder
    `, [accountId]);

    const result = { inbox: { count: 0, unread: 0 }, sent: { count: 0, unread: 0 }, trash: { count: 0, unread: 0 } };
    counts.forEach(row => {
      result[row.folder] = { count: row.count, unread: row.unread || 0 };
    });
    return result;
  }

  saveAttachment(attachment) {
    this._run(`
      INSERT INTO attachments (emailId, filename, contentType, size, contentId, content, inline)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      attachment.emailId,
      attachment.filename,
      attachment.contentType,
      attachment.size,
      attachment.contentId,
      attachment.content,
      attachment.inline
    ]);
  }

  getAttachment(id) {
    return this._queryOne('SELECT * FROM attachments WHERE id = ?', [id]);
  }

  close() {
    this._save();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

module.exports = EmailDatabase;
