const net = require('net');
const tls = require('tls');
const { simpleParser } = require('mailparser');

class Pop3Client {
  constructor(account) {
    this.account = account;
    this.socket = null;
    this.buffer = '';
  }

  _connect() {
    return new Promise((resolve, reject) => {
      const host = this.account.pop3Host;
      const port = this.account.pop3Port;
      const secure = this.account.pop3Secure === 1;

      const connectSocket = () => {
        this.socket = net.createConnection({ host, port }, () => {
          if (!secure) {
            resolve();
          }
        });

        this.socket.setEncoding('utf-8');

        if (secure) {
          const tlsSocket = tls.connect({ host, port, rejectUnauthorized: false, socket: this.socket }, () => {
            this.socket = tlsSocket;
            resolve();
          });
          this.socket = tlsSocket;
        }

        this.socket.on('error', reject);
        this.socket.on('data', (data) => {
          this.buffer += data.toString();
        });
      };

      connectSocket();
    });
  }

  _sendCommand(cmd) {
    return new Promise((resolve, reject) => {
      this.buffer = '';
      const handler = (data) => {
        this.buffer += data.toString();
        if (this.buffer.includes('\r\n')) {
          this.socket.removeListener('data', handler);
          if (this.buffer.startsWith('-ERR')) {
            reject(new Error(this.buffer.trim()));
          } else {
            resolve(this.buffer.trim());
          }
        }
      };
      this.socket.on('data', handler);
      this.socket.write(cmd + '\r\n');
    });
  }

  _readMultiline() {
    return new Promise((resolve, reject) => {
      let data = '';
      const handler = (chunk) => {
        data += chunk.toString();
        if (data.includes('\r\n.\r\n')) {
          this.socket.removeListener('data', handler);
          resolve(data.replace(/\r\n\.\r\n$/, ''));
        }
      };
      this.socket.on('data', handler);
    });
  }

  async fetchNewEmails(onEmail) {
    const { host, port } = { host: this.account.pop3Host, port: this.account.pop3Port };
    const secure = this.account.pop3Secure === 1;

    let newCount = 0;

    return new Promise((resolve, reject) => {
      const socket = secure
        ? tls.connect({ host, port, rejectUnauthorized: false })
        : net.createConnection({ host, port });

      let buffer = '';
      let step = 'greeting';
      let messageCount = 0;
      let currentIndex = 1;
      let currentMessageData = '';

      socket.setEncoding('utf-8');

      socket.on('data', async (data) => {
        buffer += data.toString();

        switch (step) {
          case 'greeting':
            if (buffer.includes('\r\n')) {
              socket.write(`USER ${this.account.username}\r\n`);
              buffer = '';
              step = 'user';
            }
            break;

          case 'user':
            if (buffer.includes('\r\n')) {
              if (buffer.startsWith('-ERR')) { socket.end(); reject(new Error(buffer)); return; }
              socket.write(`PASS ${this.account.password}\r\n`);
              buffer = '';
              step = 'pass';
            }
            break;

          case 'pass':
            if (buffer.includes('\r\n')) {
              if (buffer.startsWith('-ERR')) { socket.end(); reject(new Error(buffer)); return; }
              socket.write('STAT\r\n');
              buffer = '';
              step = 'stat';
            }
            break;

          case 'stat':
            if (buffer.includes('\r\n')) {
              const match = buffer.match(/\+OK\s+(\d+)/);
              if (!match) { socket.end(); reject(new Error('STAT failed')); return; }
              messageCount = parseInt(match[1]);
              if (messageCount === 0) { socket.write('QUIT\r\n'); resolve(0); return; }

              const startIndex = Math.max(1, messageCount - 19);
              currentIndex = startIndex;
              socket.write(`RETR ${currentIndex}\r\n`);
              buffer = '';
              currentMessageData = '';
              step = 'retr';
            }
            break;

          case 'retr':
            currentMessageData += buffer;
            buffer = '';
            if (currentMessageData.includes('\r\n.\r\n')) {
              const rawEmail = currentMessageData.replace(/^\+OK[^\r\n]*\r\n/, '').replace(/\r\n\.\r\n$/, '');
              try {
                const parsed = await simpleParser(rawEmail);
                const fromAddr = parsed.from?.value?.[0]?.address || '';
                const fromName = parsed.from?.value?.[0]?.name || '';
                const toAddrs = parsed.to?.value?.map(v => v.address).filter(Boolean).join(', ') || '';
                const ccAddrs = parsed.cc?.value?.map(v => v.address).filter(Boolean).join(', ') || '';

                const attachments = [];
                if (parsed.attachments && parsed.attachments.length > 0) {
                  for (const att of parsed.attachments) {
                    attachments.push({
                      filename: att.filename || 'unnamed',
                      contentType: att.contentType || 'application/octet-stream',
                      size: att.size || 0,
                      contentId: att.contentId || '',
                      content: att.content,
                      inline: att.contentDisposition === 'inline' || !!att.contentId
                    });
                  }
                }

                const emailData = {
                  messageId: parsed.messageId || '',
                  from: fromAddr,
                  fromName,
                  to: toAddrs,
                  cc: ccAddrs,
                  bcc: '',
                  subject: parsed.subject || '(无主题)',
                  date: parsed.date ? parsed.date.toISOString() : new Date().toISOString(),
                  text: parsed.text || '',
                  html: parsed.html || '',
                  attachments,
                  read: 0,
                  starred: 0,
                  uid: currentIndex
                };

                onEmail(emailData);
                newCount++;
              } catch (e) {
                console.error('Parse error:', e);
              }

              currentIndex++;
              if (currentIndex <= messageCount) {
                socket.write(`RETR ${currentIndex}\r\n`);
                currentMessageData = '';
              } else {
                socket.write('QUIT\r\n');
                step = 'quit';
              }
            }
            break;

          case 'quit':
            socket.end();
            resolve(newCount);
            break;
        }
      });

      socket.on('error', (err) => {
        reject(err);
      });

      socket.on('close', () => {
        if (step !== 'quit') resolve(newCount);
      });
    });
  }
}

module.exports = { Pop3Client };
