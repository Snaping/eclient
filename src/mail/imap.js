const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

class ImapClient {
  constructor(account) {
    this.account = account;
  }

  _createClient() {
    const options = {
      host: this.account.imapHost,
      port: this.account.imapPort,
      secure: this.account.imapSecure === 1,
      auth: {
        user: this.account.username,
        pass: this.account.password
      },
      logger: false,
      emitError: true
    };

    if (!options.secure) {
      options.tls = { rejectUnauthorized: false };
    }

    return new ImapFlow(options);
  }

  async fetchNewEmails(onEmail) {
    const client = this._createClient();
    let newCount = 0;

    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');

      try {
        const status = await client.status('INBOX', { messages: true, unseen: true });
        const totalMessages = status.messages;

        if (totalMessages === 0) return 0;

        const fetchRange = Math.max(1, totalMessages - 49) + ':' + totalMessages;

        for await (const message of client.fetch(fetchRange, {
          uid: true,
          flags: true,
          source: true
        })) {
          try {
            const parsed = await simpleParser(message.source);

            const fromAddr = parsed.from?.value?.[0]?.address || '';
            const fromName = parsed.from?.value?.[0]?.name || '';
            const toAddrs = parsed.to?.value?.map(v => v.address).filter(Boolean).join(', ') || '';
            const ccAddrs = parsed.cc?.value?.map(v => v.address).filter(Boolean).join(', ') || '';
            const bccAddrs = parsed.bcc?.value?.map(v => v.address).filter(Boolean).join(', ') || '';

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
              bcc: bccAddrs,
              subject: parsed.subject || '(无主题)',
              date: parsed.date ? parsed.date.toISOString() : new Date().toISOString(),
              text: parsed.text || '',
              html: parsed.html || '',
              attachments,
              read: message.flags?.has('\\Seen') ? 1 : 0,
              starred: message.flags?.has('\\Flagged') ? 1 : 0,
              uid: message.uid || 0
            };

            onEmail(emailData);
            newCount++;
          } catch (parseErr) {
            console.error('Parse error:', parseErr);
          }
        }
      } finally {
        lock.release();
      }
    } catch (err) {
      console.error('IMAP fetch error:', err);
      throw err;
    } finally {
      try { await client.logout(); } catch {}
    }

    return newCount;
  }
}

module.exports = ImapClient;
