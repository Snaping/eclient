const nodemailer = require('nodemailer');

class SmtpClient {
  constructor(account) {
    this.account = account;
  }

  async send({ to, cc, bcc, subject, html, attachments }) {
    const transportOptions = {
      host: this.account.smtpHost,
      port: this.account.smtpPort,
      secure: this.account.smtpSecure === 1,
      auth: {
        user: this.account.username,
        pass: this.account.password
      }
    };

    if (!transportOptions.secure) {
      transportOptions.requireTLS = true;
    }

    const transporter = nodemailer.createTransport(transportOptions);

    const mailOptions = {
      from: this.account.displayName
        ? `"${this.account.displayName}" <${this.account.email}>`
        : this.account.email,
      to,
      cc: cc || undefined,
      bcc: bcc || undefined,
      subject,
      html
    };

    if (attachments && attachments.length > 0) {
      mailOptions.attachments = attachments.map(att => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType,
        cid: att.contentId || undefined
      }));
    }

    const result = await transporter.sendMail(mailOptions);
    return result;
  }
}

module.exports = SmtpClient;
