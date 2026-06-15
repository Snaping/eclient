const PRESETS = {
  '163': {
    smtpHost: 'smtp.163.com', smtpPort: 465, smtpSecure: 1,
    imapHost: 'imap.163.com', imapPort: 993, imapSecure: 1,
    pop3Host: 'pop.163.com', pop3Port: 995, pop3Secure: 1,
    protocol: 'imap'
  },
  'qq': {
    smtpHost: 'smtp.qq.com', smtpPort: 465, smtpSecure: 1,
    imapHost: 'imap.qq.com', imapPort: 993, imapSecure: 1,
    pop3Host: 'pop.qq.com', pop3Port: 995, pop3Secure: 1,
    protocol: 'imap'
  }
};

const FOLDER_NAMES = { inbox: '收件箱', sent: '已发送', trash: '垃圾箱' };

let state = {
  accounts: [],
  currentAccountId: null,
  currentFolder: 'inbox',
  currentPage: 1,
  pageSize: 50,
  currentEmailId: null,
  editingAccountId: null,
  composeAttachments: [],
  isSearchMode: false
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

async function init() {
  await loadAccounts();
  bindEvents();
  setupNotifications();

  if (state.accounts.length > 0) {
    state.currentAccountId = state.accounts[0].id;
    await loadEmailList();
    updateAccountList();
  } else {
    showEmptyState();
  }
}

async function loadAccounts() {
  state.accounts = await window.eclient.getAccounts();
}

function bindEvents() {
  $('#btn-compose').addEventListener('click', openCompose);
  $('#btn-add-account').addEventListener('click', () => openAccountModal());
  $('#btn-sync').addEventListener('click', syncCurrentAccount);
  $('#btn-back').addEventListener('click', goBackToList);
  $('#btn-search').addEventListener('click', doSearch);
  $('#btn-search-clear').addEventListener('click', clearSearch);
  $('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });

  $$('.modal-overlay').forEach(el => el.addEventListener('click', closeAllModals));
  $$('.modal-close').forEach(el => el.addEventListener('click', closeAllModals));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllModals();
    }
  });

  $$('#folder-list .nav-item').forEach(el => {
    el.addEventListener('click', () => {
      state.currentFolder = el.dataset.folder;
      state.currentPage = 1;
      state.isSearchMode = false;
      $$('#folder-list .nav-item').forEach(n => n.classList.remove('active'));
      el.classList.add('active');
      loadEmailList();
    });
  });

  $('#btn-save-account').addEventListener('click', saveAccount);
  $('#btn-delete-account').addEventListener('click', deleteAccount);
  $('#btn-send').addEventListener('click', sendEmail);

  $('#acct-preset').addEventListener('change', onPresetChange);
  $('#acct-protocol').addEventListener('change', onProtocolChange);
  $('#toggle-cc-bcc').addEventListener('click', toggleCcBcc);

  $('#btn-add-attachment').addEventListener('click', addComposeAttachment);

  $('#notification-close').addEventListener('click', () => {
    $('#notification-popup').classList.add('hidden');
  });

  window.eclient.onSyncComplete(() => {
    $('#sync-status').textContent = '';
    loadEmailList();
    updateFolderCounts();
  });

  window.addEventListener('error', (e) => {
    console.error('Renderer error:', e.error || e.message);
  });

  window.eclient.onNavigateToInbox((accountId) => {
    state.currentAccountId = accountId;
    state.currentFolder = 'inbox';
    loadEmailList();
  });
}

function setupNotifications() {
  window.eclient.onNewMail((data) => {
    $('#notification-title').textContent = data.title;
    $('#notification-preview').textContent = data.body;
    $('#notification-popup').classList.remove('hidden');
    setTimeout(() => {
      $('#notification-popup').classList.add('hidden');
    }, 5000);
    updateFolderCounts();
  });
}

function updateAccountList() {
  const list = $('#account-list');
  list.innerHTML = '';
  state.accounts.forEach(acct => {
    const li = document.createElement('li');
    li.className = `account-item${state.currentAccountId === acct.id ? ' active' : ''}`;
    li.dataset.id = acct.id;
    li.innerHTML = `
      <span>📧</span>
      <span class="account-email">${escapeHtml(acct.email)}</span>
      <span class="account-edit" data-id="${acct.id}" title="编辑">⚙</span>
    `;

    li.querySelector('.account-edit').addEventListener('click', (e) => {
      e.stopPropagation();
      openAccountModal(acct.id);
    });

    li.addEventListener('click', () => {
      state.currentAccountId = acct.id;
      state.currentFolder = 'inbox';
      state.currentPage = 1;
      state.isSearchMode = false;
      $$('#folder-list .nav-item').forEach(n => n.classList.remove('active'));
      $$('#folder-list .nav-item')[0].classList.add('active');
      updateAccountList();
      loadEmailList();
    });

    list.appendChild(li);
  });
}

async function updateFolderCounts() {
  if (!state.currentAccountId) return;
  const counts = await window.eclient.getFolderCounts(state.currentAccountId);
  Object.keys(counts).forEach(folder => {
    const badge = $(`#badge-${folder}`);
    if (badge) {
      const unread = counts[folder].unread;
      badge.textContent = unread > 0 ? unread : '';
      badge.style.display = unread > 0 ? '' : 'none';
    }
  });
}

async function loadEmailList() {
  if (!state.currentAccountId) return;

  showView('list');
  $('#toolbar-title').textContent = FOLDER_NAMES[state.currentFolder] || state.currentFolder;
  $('#btn-back').classList.add('hidden');

  const result = await window.eclient.getEmails(
    state.currentAccountId, state.currentFolder, state.currentPage, state.pageSize
  );

  const listEl = $('#email-list');
  listEl.innerHTML = '';

  if (result.emails.length === 0) {
    $('#email-list-empty').classList.remove('hidden');
    $('#pagination').innerHTML = '';
    return;
  }

  $('#email-list-empty').classList.add('hidden');

  result.emails.forEach(email => {
    const div = document.createElement('div');
    div.className = `email-item${email.read ? '' : ' unread'}`;
    div.dataset.id = email.id;

    const initials = (email.fromName || email.fromAddr || '?')[0].toUpperCase();
    const dateStr = formatDate(email.date);
    const preview = email.subject;

    div.innerHTML = `
      <span class="email-star${email.starred ? ' active' : ''}" data-id="${email.id}">★</span>
      <div class="email-avatar">${initials}</div>
      <div class="email-content">
        <div class="email-header">
          <span class="email-from">${escapeHtml(email.fromName || email.fromAddr)}</span>
          <span class="email-date">${dateStr}</span>
        </div>
        <div class="email-subject">${escapeHtml(preview)}</div>
      </div>
      <div class="email-meta">
        ${email.attachmentCount > 0 ? '<span class="email-attachment-icon">📎</span>' : ''}
      </div>
    `;

    div.addEventListener('click', (e) => {
      if (e.target.classList.contains('email-star')) {
        toggleStar(parseInt(e.target.dataset.id));
        return;
      }
      openEmail(parseInt(email.id));
    });

    listEl.appendChild(div);
  });

  renderPagination(result.total, result.page, result.pageSize);
  updateFolderCounts();
}

function renderPagination(total, page, pageSize) {
  const totalPages = Math.ceil(total / pageSize);
  const pag = $('#pagination');
  if (totalPages <= 1) { pag.innerHTML = ''; return; }

  let html = '';
  html += `<button class="btn btn-sm btn-secondary" onclick="changePage(${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button>`;
  html += `<span style="font-size:12px;color:var(--text-muted)">${page} / ${totalPages} (共${total}封)</span>`;
  html += `<button class="btn btn-sm btn-secondary" onclick="changePage(${page + 1})" ${page >= totalPages ? 'disabled' : ''}>下一页</button>`;
  pag.innerHTML = html;
}

window.changePage = function(page) {
  if (page < 1) return;
  state.currentPage = page;
  if (state.isSearchMode) {
    doSearch();
  } else {
    loadEmailList();
  }
};

async function openEmail(id) {
  const email = await window.eclient.getEmail(id);
  if (!email) return;

  state.currentEmailId = id;

  if (!email.read) {
    await window.eclient.markRead(id, true);
  }

  showView('detail');
  $('#btn-back').classList.remove('hidden');

  const detail = $('#email-detail');
  let bodyHtml = email.htmlBody || nl2br(escapeHtml(email.textBody));

  if (email.attachments && email.attachments.length > 0) {
    email.attachments.forEach(att => {
      if (att.inline && att.contentId) {
        const cid = att.contentId.replace(/[<>]/g, '');
        bodyHtml = bodyHtml.replace(
          new RegExp(`cid:${cid}`, 'g'),
          `attachment://${att.id}`
        );
      }
    });
  }

  bodyHtml = bodyHtml.replace(/attachment:\/\/(\d+)/g, (match, attId) => {
    return `data:application/octet-stream;base64,PLACEHOLDER_${attId}`;
  });

  let attachmentsHtml = '';
  if (email.attachments && email.attachments.length > 0) {
    const nonInline = email.attachments.filter(a => !a.inline);
    if (nonInline.length > 0) {
      attachmentsHtml = `
        <div class="email-detail-attachments">
          <h4>附件 (${nonInline.length})</h4>
          <div class="attachment-list">
            ${nonInline.map(a => `
              <div class="attachment-item" data-att-id="${a.id}" data-filename="${escapeHtml(a.filename)}">
                <span class="attachment-icon">📄</span>
                <span class="attachment-name">${escapeHtml(a.filename)}</span>
                <span class="attachment-size">${formatSize(a.size)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }
  }

  detail.innerHTML = `
    <div class="email-detail-header">
      <div class="email-detail-subject">${escapeHtml(email.subject)}</div>
      <div class="email-detail-meta">
        <span>👤 ${escapeHtml(email.fromName || email.fromAddr)}</span>
        <span>&lt;${escapeHtml(email.fromAddr)}&gt;</span>
        <span>📅 ${formatDateFull(email.date)}</span>
      </div>
      <div class="email-detail-meta" style="margin-top:8px">
        <span>收件人: ${escapeHtml(email.toAddr)}</span>
        ${email.ccAddr ? `<span>抄送: ${escapeHtml(email.ccAddr)}</span>` : ''}
      </div>
      <div class="email-detail-actions">
        <button class="btn btn-sm btn-secondary" onclick="replyEmail(${email.id})">回复</button>
        <button class="btn btn-sm btn-secondary" onclick="forwardEmail(${email.id})">转发</button>
        <button class="btn btn-sm btn-secondary" onclick="moveToTrash(${email.id})">删除</button>
        <button class="btn btn-sm btn-secondary" onclick="toggleStar(${email.id})">${email.starred ? '取消星标' : '星标'}</button>
        <button class="btn btn-sm btn-secondary" onclick="toggleRead(${email.id})">${email.read ? '标为未读' : '标为已读'}</button>
      </div>
    </div>
    <div class="email-detail-body">${bodyHtml}</div>
    ${attachmentsHtml}
  `;

  detail.querySelectorAll('.attachment-item').forEach(el => {
    el.addEventListener('click', async () => {
      const attId = parseInt(el.dataset.attId);
      const filename = el.dataset.filename;
      const savePath = await window.eclient.saveFileDialog(filename);
      if (savePath) {
        try {
          await window.eclient.downloadAttachment(attId, savePath);
        } catch (err) {
          alert('下载附件失败: ' + err.message);
        }
      }
    });
  });

  loadInlineAttachments(email);
}

async function loadInlineAttachments(email) {
  if (!email.attachments) return;
  const inlineAtts = email.attachments.filter(a => a.inline);
  for (const att of inlineAtts) {
    const fullAtt = await window.eclient.getAttachment(att.id);
    if (fullAtt && fullAtt.content) {
      const b64 = uint8ToBase64(fullAtt.content);
      const src = `data:${fullAtt.contentType};base64,${b64}`;
      const body = $('#email-detail .email-detail-body');
      if (body) {
        const imgs = body.querySelectorAll('img');
        imgs.forEach(img => {
          const srcAttr = img.getAttribute('src');
          if (srcAttr && srcAttr.includes(`PLACEHOLDER_${att.id}`)) {
            img.setAttribute('src', src);
          }
        });
      }
    }
  }
}

function uint8ToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

window.replyEmail = async function(id) {
  const email = await window.eclient.getEmail(id);
  if (!email) return;
  openCompose();
  $('#compose-to').value = email.fromAddr;
  $('#compose-subject').value = 'Re: ' + email.subject.replace(/^(Re|Fwd):\s*/i, '');
  $('#compose-body').innerHTML = `<br><hr><p style="color:#999">在 ${formatDateFull(email.date)}，${email.fromName || email.fromAddr} 写道：</p><blockquote style="border-left:3px solid #ccc;padding-left:10px;color:#666">${email.htmlBody || nl2br(escapeHtml(email.textBody))}</blockquote>`;
};

window.forwardEmail = async function(id) {
  const email = await window.eclient.getEmail(id);
  if (!email) return;
  openCompose();
  $('#compose-subject').value = 'Fwd: ' + email.subject.replace(/^(Re|Fwd):\s*/i, '');
  $('#compose-body').innerHTML = `<br><hr><p style="color:#999">---------- 转发邮件 ----------<br>发件人: ${email.fromName || email.fromAddr}<br>日期: ${formatDateFull(email.date)}<br>主题: ${email.subject}</p>${email.htmlBody || nl2br(escapeHtml(email.textBody))}`;
};

window.moveToTrash = async function(id) {
  await window.eclient.moveToFolder(id, 'trash');
  goBackToList();
  loadEmailList();
};

window.toggleStar = async function(id) {
  await window.eclient.toggleStar(id);
  if (state.currentEmailId === id) {
    openEmail(id);
  }
  loadEmailList();
};

window.toggleRead = async function(id) {
  const email = await window.eclient.getEmail(id);
  if (!email) return;
  await window.eclient.markRead(id, !email.read);
  if (state.currentEmailId === id) {
    openEmail(id);
  }
  loadEmailList();
};

function goBackToList() {
  state.currentEmailId = null;
  showView('list');
  $('#btn-back').classList.add('hidden');
  loadEmailList();
}

function showView(view) {
  $('#email-list-view').classList.toggle('hidden', view !== 'list');
  $('#email-detail-view').classList.toggle('hidden', view !== 'detail');
  $('#search-results-view').classList.toggle('hidden', view !== 'search');
}

function showEmptyState() {
  $('#email-list').innerHTML = '';
  $('#email-list-empty').classList.remove('hidden');
}

function openCompose() {
  const modal = $('#compose-modal');
  modal.classList.remove('hidden');

  const select = $('#compose-account');
  select.innerHTML = '';
  state.accounts.forEach(acct => {
    const opt = document.createElement('option');
    opt.value = acct.id;
    opt.textContent = acct.email;
    select.appendChild(opt);
  });

  $('#compose-to').value = '';
  $('#compose-cc').value = '';
  $('#compose-bcc').value = '';
  $('#compose-subject').value = '';
  $('#compose-body').innerHTML = '';
  state.composeAttachments = [];
  renderComposeAttachments();
}

function closeAllModals() {
  $$('.modal').forEach(m => m.classList.add('hidden'));
  state.editingAccountId = null;
  $('#btn-delete-account').classList.add('hidden');
  $('#account-modal-title').textContent = '添加账户';
}

function openAccountModal(editId) {
  closeAllModals();
  const modal = $('#account-modal');
  modal.classList.remove('hidden');

  if (editId) {
    state.editingAccountId = editId;
    const acct = state.accounts.find(a => a.id === editId);
    if (acct) {
      $('#account-modal-title').textContent = '编辑账户';
      $('#btn-delete-account').classList.remove('hidden');
      $('#acct-preset').value = '';
      $('#acct-email').value = acct.email;
      $('#acct-displayname').value = acct.displayName;
      $('#acct-username').value = acct.username;
      $('#acct-password').value = acct.password;
      $('#acct-protocol').value = acct.protocol;
      $('#acct-smtp-host').value = acct.smtpHost;
      $('#acct-smtp-port').value = acct.smtpPort;
      $('#acct-smtp-secure').value = acct.smtpSecure;
      $('#acct-imap-host').value = acct.imapHost;
      $('#acct-imap-port').value = acct.imapPort;
      $('#acct-imap-secure').value = acct.imapSecure;
      $('#acct-pop3-host').value = acct.pop3Host;
      $('#acct-pop3-port').value = acct.pop3Port;
      $('#acct-pop3-secure').value = acct.pop3Secure;
      onProtocolChange();
    }
  } else {
    state.editingAccountId = null;
    $('#account-modal-title').textContent = '添加账户';
    $('#btn-delete-account').classList.add('hidden');
    $('#acct-preset').value = '';
    $('#acct-email').value = '';
    $('#acct-displayname').value = '';
    $('#acct-username').value = '';
    $('#acct-password').value = '';
    $('#acct-protocol').value = 'imap';
    $('#acct-smtp-host').value = '';
    $('#acct-smtp-port').value = '465';
    $('#acct-smtp-secure').value = '1';
    $('#acct-imap-host').value = '';
    $('#acct-imap-port').value = '993';
    $('#acct-imap-secure').value = '1';
    $('#acct-pop3-host').value = '';
    $('#acct-pop3-port').value = '995';
    $('#acct-pop3-secure').value = '1';
    onProtocolChange();
  }

  setTimeout(() => {
    $('#acct-email').focus();
  }, 50);
}

function onPresetChange() {
  const preset = PRESETS[$('#acct-preset').value];
  if (preset) {
    $('#acct-smtp-host').value = preset.smtpHost;
    $('#acct-smtp-port').value = preset.smtpPort;
    $('#acct-smtp-secure').value = preset.smtpSecure;
    $('#acct-imap-host').value = preset.imapHost;
    $('#acct-imap-port').value = preset.imapPort;
    $('#acct-imap-secure').value = preset.imapSecure;
    $('#acct-pop3-host').value = preset.pop3Host;
    $('#acct-pop3-port').value = preset.pop3Port;
    $('#acct-pop3-secure').value = preset.pop3Secure;
    $('#acct-protocol').value = preset.protocol;
    onProtocolChange();

    const email = $('#acct-email').value;
    if (email) {
      const domain = email.split('@')[1];
      if (domain) {
        $('#acct-username').value = email;
      }
    }
  }
}

function onProtocolChange() {
  const protocol = $('#acct-protocol').value;
  $('#imap-settings').classList.toggle('hidden', protocol !== 'imap');
  $('#pop3-settings').classList.toggle('hidden', protocol !== 'pop3');
}

function toggleCcBcc() {
  const body = $('#cc-bcc-fields');
  body.classList.toggle('hidden');
  const arrow = $('#toggle-cc-bcc .collapsible-arrow');
  arrow.style.transform = body.classList.contains('hidden') ? '' : 'rotate(180deg)';
}

async function saveAccount() {
  const data = {
    email: $('#acct-email').value.trim(),
    displayName: $('#acct-displayname').value.trim(),
    protocol: $('#acct-protocol').value,
    smtpHost: $('#acct-smtp-host').value.trim(),
    smtpPort: parseInt($('#acct-smtp-port').value) || 465,
    smtpSecure: parseInt($('#acct-smtp-secure').value),
    imapHost: $('#acct-imap-host').value.trim(),
    imapPort: parseInt($('#acct-imap-port').value) || 993,
    imapSecure: parseInt($('#acct-imap-secure').value),
    pop3Host: $('#acct-pop3-host').value.trim(),
    pop3Port: parseInt($('#acct-pop3-port').value) || 995,
    pop3Secure: parseInt($('#acct-pop3-secure').value),
    username: $('#acct-username').value.trim(),
    password: $('#acct-password').value
  };

  if (!data.email || !data.smtpHost || !data.username || !data.password) {
    alert('请填写必填项：邮箱地址、SMTP服务器、用户名、密码');
    return;
  }

  if (data.protocol === 'imap' && !data.imapHost) {
    alert('请填写IMAP服务器地址');
    return;
  }
  if (data.protocol === 'pop3' && !data.pop3Host) {
    alert('请填写POP3服务器地址');
    return;
  }

  try {
    if (state.editingAccountId) {
      data.id = state.editingAccountId;
      await window.eclient.updateAccount(data);
    } else {
      const id = await window.eclient.addAccount(data);
      if (!state.currentAccountId) {
        state.currentAccountId = id;
      }
    }

    await loadAccounts();
    updateAccountList();
    await window.eclient.restartSync();
    closeAllModals();

    if (!state.currentEmailId) {
      loadEmailList();
    }
  } catch (err) {
    alert('保存失败: ' + err.message);
  }
}

async function deleteAccount() {
  if (!state.editingAccountId) return;
  if (!confirm('确定要删除此账户吗？所有关联的邮件也将被删除。')) return;

  try {
    await window.eclient.deleteAccount(state.editingAccountId);
    await loadAccounts();

    if (state.currentAccountId === state.editingAccountId) {
      state.currentAccountId = state.accounts.length > 0 ? state.accounts[0].id : null;
    }

    updateAccountList();
    closeAllModals();

    if (state.currentAccountId) {
      loadEmailList();
    } else {
      showEmptyState();
    }
  } catch (err) {
    alert('删除账户失败: ' + err.message);
  }
}

async function sendEmail() {
  const accountId = parseInt($('#compose-account').value);
  const to = $('#compose-to').value.trim();
  const cc = $('#compose-cc').value.trim();
  const bcc = $('#compose-bcc').value.trim();
  const subject = $('#compose-subject').value.trim();
  const html = $('#compose-body').innerHTML;

  if (!to) { alert('请输入收件人'); return; }
  if (!subject) { alert('请输入主题'); return; }

  const attachments = state.composeAttachments.map(a => ({
    filename: a.name,
    content: Array.from(new Uint8Array(a.content)),
    contentType: a.type
  }));

  try {
    $('#btn-send').disabled = true;
    $('#btn-send').textContent = '发送中...';

    await window.eclient.sendMail({
      accountId,
      to: to.split(/[,;]\s*/),
      cc: cc ? cc.split(/[,;]\s*/) : undefined,
      bcc: bcc ? bcc.split(/[,;]\s*/) : undefined,
      subject,
      html,
      attachments
    });

    closeAllModals();
    loadEmailList();
  } catch (err) {
    alert('发送失败: ' + err.message);
  } finally {
    $('#btn-send').disabled = false;
    $('#btn-send').textContent = '发送';
  }
}

function addComposeAttachment() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.addEventListener('change', (e) => {
    Array.from(e.target.files).forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        state.composeAttachments.push({
          name: file.name,
          type: file.type,
          content: reader.result,
          size: file.size
        });
        renderComposeAttachments();
      };
      reader.readAsArrayBuffer(file);
    });
  });
  input.click();
}

function renderComposeAttachments() {
  const container = $('#compose-attachments');
  container.innerHTML = '';
  state.composeAttachments.forEach((att, idx) => {
    const div = document.createElement('div');
    div.className = 'compose-attachment-item';
    div.innerHTML = `
      <span>📄 ${escapeHtml(att.name)} (${formatSize(att.size)})</span>
      <span class="compose-attachment-remove" data-idx="${idx}">✕</span>
    `;
    div.querySelector('.compose-attachment-remove').addEventListener('click', () => {
      state.composeAttachments.splice(idx, 1);
      renderComposeAttachments();
    });
    container.appendChild(div);
  });
}

async function syncCurrentAccount() {
  if (!state.currentAccountId) return;
  $('#sync-status').innerHTML = '<span class="loading-spinner"></span> 同步中...';
  try {
    await window.eclient.syncMail(state.currentAccountId);
  } catch (err) {
    $('#sync-status').textContent = '同步失败';
    setTimeout(() => { $('#sync-status').textContent = ''; }, 3000);
  }
}

async function doSearch() {
  if (!state.currentAccountId) return;

  const query = $('#search-input').value.trim();
  const dateFrom = $('#search-date-from').value || null;
  const dateTo = $('#search-date-to').value ? $('#search-date-to').value + 'T23:59:59' : null;

  if (!query && !dateFrom && !dateTo) return;

  state.isSearchMode = true;
  const results = await window.eclient.searchEmails(state.currentAccountId, query, dateFrom, dateTo);

  showView('search');
  $('#toolbar-title').textContent = '搜索结果';
  $('#btn-back').classList.remove('hidden');

  const listEl = $('#search-results');
  listEl.innerHTML = '';

  if (results.length === 0) {
    $('#search-empty').classList.remove('hidden');
    return;
  }

  $('#search-empty').classList.add('hidden');

  results.forEach(email => {
    const div = document.createElement('div');
    div.className = `email-item${email.read ? '' : ' unread'}`;
    div.dataset.id = email.id;

    const initials = (email.fromName || email.fromAddr || '?')[0].toUpperCase();
    const dateStr = formatDate(email.date);

    div.innerHTML = `
      <span class="email-star${email.starred ? ' active' : ''}" data-id="${email.id}">★</span>
      <div class="email-avatar">${initials}</div>
      <div class="email-content">
        <div class="email-header">
          <span class="email-from">${escapeHtml(email.fromName || email.fromAddr)}</span>
          <span class="email-date">${dateStr}</span>
        </div>
        <div class="email-subject">${escapeHtml(email.subject)}</div>
      </div>
      <div class="email-meta">
        ${email.attachmentCount > 0 ? '<span class="email-attachment-icon">📎</span>' : ''}
        <span style="font-size:11px;color:var(--text-muted)">${FOLDER_NAMES[email.folder] || email.folder}</span>
      </div>
    `;

    div.addEventListener('click', (e) => {
      if (e.target.classList.contains('email-star')) {
        toggleStar(parseInt(e.target.dataset.id));
        return;
      }
      openEmail(parseInt(email.id));
    });

    listEl.appendChild(div);
  });
}

function clearSearch() {
  $('#search-input').value = '';
  $('#search-date-from').value = '';
  $('#search-date-to').value = '';
  state.isSearchMode = false;
  showView('list');
  loadEmailList();
}

window.execFormat = function(command) {
  document.execCommand(command, false, null);
};

window.insertLink = function() {
  const url = prompt('请输入链接地址:');
  if (url) {
    document.execCommand('createLink', false, url);
  }
};

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function nl2br(str) {
  return str.replace(/\n/g, '<br>');
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  const diff = now - d;

  if (diff < 86400000 && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }

  if (diff < 604800000) {
    const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return days[d.getDay()];
  }

  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function formatDateFull(dateStr) {
  if (!dateStr) return '';
  return new Date(dateStr).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
}

function formatSize(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + ' ' + units[i];
}

document.addEventListener('DOMContentLoaded', init);
