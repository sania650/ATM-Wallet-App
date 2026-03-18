// ── Config ───────────────────────────────────────────────────
const API = '';

// ── State ────────────────────────────────────────────────────
let currentUser    = null;
let allUsers       = [];
let pinBuffer      = '';
let pendingUserId  = null;
let failedAttempts = {};
const MAX_ATTEMPTS = 3;
const LOCKOUT_TIME = 30000;

let depositAmount  = '0';
let withdrawAmount = '0';
let transferAmount = '0';
let selectedRecipient = null;

// ── Helpers ──────────────────────────────────────────────────
function fmt(n) {
  return '$' + parseFloat(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

// ── API calls ────────────────────────────────────────────────
async function apiFetch(path, method = 'GET', body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res  = await fetch(API + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Server error');
  return data;
}

// ── Screen navigation ─────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-' + id).classList.add('active');
}

// ── Toast ─────────────────────────────────────────────────────
let toastTimer;
function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

// ════════════════════════════════════════════════════════════
// LOGIN — load users from DB
// ════════════════════════════════════════════════════════════
async function loadUsers() {
  try {
    allUsers = await apiFetch('/api/users');
    renderUserCards();
  } catch (err) {
    const el = document.getElementById('loading-users');
    if (el) el.textContent = 'Could not connect to server.';
  }
}

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#00e5ff,#0a7fff)',
  'linear-gradient(135deg,#a8ff3e,#3aaa00)',
  'linear-gradient(135deg,#ffd166,#e07000)',
  'linear-gradient(135deg,#ff6b6b,#cc0000)',
  'linear-gradient(135deg,#a29bfe,#6c5ce7)',
  'linear-gradient(135deg,#fd79a8,#e84393)',
  'linear-gradient(135deg,#55efc4,#00b894)',
];

function renderUserCards() {
  const container = document.getElementById('user-cards');
  if (!container) return;
  container.innerHTML = '';
  if (!allUsers.length) {
    container.innerHTML = '<p class="empty-msg">No users yet. Add one below.</p>';
    return;
  }
  allUsers.forEach(u => container.appendChild(makeUserCard(u)));
}

function makeUserCard(u) {
  const card = document.createElement('div');
  card.className = 'user-card';
  card.dataset.user = String(u.id);

  // Set pointer-events:none on all inner elements so only the card fires the click
  card.innerHTML = `
    <div class="avatar" style="background:${u.avatar_gradient};pointer-events:none">${u.name[0].toUpperCase()}</div>
    <div class="user-info" style="pointer-events:none">
      <span class="uname">${u.name}</span>
      <span class="uid">${u.acct}</span>
    </div>
    <div class="chevron" style="pointer-events:none">›</div>`;

  card.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    openPinScreen(u.id);
  });
  return card;
}

// ════════════════════════════════════════════════════════════
// PIN SCREEN
// ════════════════════════════════════════════════════════════
function openPinScreen(userId) {
  pendingUserId = String(userId);
  pinBuffer     = '';
  updatePinDots();
  document.getElementById('pin-error').textContent = '';

  // Stop any previous countdown
  clearInterval(countdownTimer);

  // Check if THIS specific user is locked
  const att = failedAttempts[pendingUserId];
  if (att && att.count >= MAX_ATTEMPTS && att.lockedAt) {
    const elapsed = Date.now() - att.lockedAt;
    if (elapsed < LOCKOUT_TIME) {
      const secs = Math.ceil((LOCKOUT_TIME - elapsed) / 1000);
      document.getElementById('pin-error').textContent = `ACCOUNT LOCKED. TRY AGAIN IN ${secs}s.`;
      startLockoutCountdown(pendingUserId, secs);
    } else {
      failedAttempts[pendingUserId] = { count: 0, lockedAt: null };
    }
  }

  showScreen('pin');
}

function updatePinDots() {
  for (let i = 0; i < 4; i++) {
    const dot = document.getElementById('pd' + i);
    if (dot) dot.classList.toggle('filled', i < pinBuffer.length);
  }
}

document.getElementById('pin-back').addEventListener('click', () => showScreen('login'));

// Single numpad listener — no duplicates
document.querySelector('#screen-pin .numpad').addEventListener('click', function(e) {
  e.stopPropagation();
  const btn = e.target.closest('.key');
  if (!btn || !btn.dataset.val) return;
  const val = btn.dataset.val;
  if (val === 'C') {
    pinBuffer = pinBuffer.slice(0, -1);
    updatePinDots();
  } else if (val === 'OK') {
    verifyPin();
  } else if (pinBuffer.length < 4) {
    pinBuffer += val;
    updatePinDots();
    if (pinBuffer.length === 4) verifyPin();
  }
});

async function verifyPin() {
  const now = Date.now();
  const key = String(pendingUserId); // use string key per user
  const att = failedAttempts[key];

  if (att && att.count >= MAX_ATTEMPTS) {
    const elapsed = now - att.lockedAt;
    if (elapsed < LOCKOUT_TIME) {
      const secs = Math.ceil((LOCKOUT_TIME - elapsed) / 1000);
      document.getElementById('pin-error').textContent = `ACCOUNT LOCKED. TRY AGAIN IN ${secs}s.`;
      startLockoutCountdown(key, secs);
      pinBuffer = ''; updatePinDots();
      return;
    } else {
      failedAttempts[key] = { count: 0, lockedAt: null };
    }
  }

  try {
    const user = await apiFetch('/api/login', 'POST', {
      userId: parseInt(pendingUserId),
      pin: String(pinBuffer)
    });
    failedAttempts[key] = { count: 0, lockedAt: null };
    currentUser = user;
    loadDashboard();
    showScreen('dashboard');
  } catch (err) {
    if (!failedAttempts[key]) failedAttempts[key] = { count: 0, lockedAt: null };
    failedAttempts[key].count++;
    const remaining = MAX_ATTEMPTS - failedAttempts[key].count;
    if (failedAttempts[key].count >= MAX_ATTEMPTS) {
      failedAttempts[key].lockedAt = now;
      document.getElementById('pin-error').textContent = 'ACCOUNT LOCKED. TRY AGAIN IN 30s.';
      startLockoutCountdown(key, 30);
    } else {
      document.getElementById('pin-error').textContent =
        `INCORRECT PIN. ${remaining} ATTEMPT${remaining > 1 ? 'S' : ''} LEFT.`;
    }
    pinBuffer = ''; updatePinDots();
  }
}

let countdownTimer;
function startLockoutCountdown(key, seconds) {
  clearInterval(countdownTimer);
  let secs = seconds;
  countdownTimer = setInterval(() => {
    secs--;
    if (secs <= 0) {
      clearInterval(countdownTimer);
      document.getElementById('pin-error').textContent = 'YOU MAY TRY AGAIN NOW.';
      failedAttempts[key] = { count: 0, lockedAt: null };
    } else {
      document.getElementById('pin-error').textContent = `ACCOUNT LOCKED. TRY AGAIN IN ${secs}s.`;
    }
  }, 1000);
}

// ════════════════════════════════════════════════════════════
// DASHBOARD
// ════════════════════════════════════════════════════════════
function loadDashboard() {
  document.getElementById('dash-avatar').textContent      = currentUser.name[0];
  document.getElementById('dash-name').textContent        = currentUser.name;
  document.getElementById('dash-acct').textContent        = currentUser.acct;
  document.getElementById('dash-avatar').style.background = currentUser.avatar_gradient;
  refreshBalance();
}
function refreshBalance() {
  document.getElementById('dash-balance').textContent = fmt(currentUser.balance);
}

document.getElementById('logout-btn').addEventListener('click', () => {
  currentUser = null;
  showScreen('login');
});
document.getElementById('btn-deposit').addEventListener('click', () => {
  depositAmount = '0';
  document.getElementById('dep-display').textContent = '$0';
  showScreen('deposit');
});
document.getElementById('btn-withdraw').addEventListener('click', () => {
  withdrawAmount = '0';
  document.getElementById('wd-display').textContent = '$0';
  document.getElementById('wd-avail').textContent   = fmt(currentUser.balance);
  document.getElementById('wd-error').textContent   = '';
  showScreen('withdraw');
});
document.getElementById('btn-transfer').addEventListener('click', () => {
  transferAmount    = '0';
  selectedRecipient = null;
  document.getElementById('tr-display').textContent = '$0';
  document.getElementById('tr-avail').textContent   = fmt(currentUser.balance);
  document.getElementById('tr-error').textContent   = '';
  buildRecipientList();
  showScreen('transfer');
});
document.getElementById('btn-history').addEventListener('click', async () => {
  await renderHistory();
  showScreen('history');
});
document.querySelectorAll('.modal-back').forEach(btn => {
  btn.addEventListener('click', () => {
    refreshBalance();
    showScreen('dashboard');
  });
});

// ════════════════════════════════════════════════════════════
// DEPOSIT
// ════════════════════════════════════════════════════════════
document.querySelector('#screen-deposit .numpad').addEventListener('click', e => {
  e.stopPropagation();
  const btn = e.target.closest('.key'); if (!btn) return;
  const val = btn.dataset.val;
  if (val === 'C')       { depositAmount = depositAmount.length > 1 ? depositAmount.slice(0,-1) : '0'; }
  else if (val === 'OK') { processDeposit(); return; }
  else { depositAmount = depositAmount === '0' ? val : (depositAmount.length < 8 ? depositAmount + val : depositAmount); }
  document.getElementById('dep-display').textContent = '$' + depositAmount;
});
document.querySelectorAll('#screen-deposit .quick-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    depositAmount = btn.dataset.amt;
    document.getElementById('dep-display').textContent = '$' + depositAmount;
  });
});
async function processDeposit() {
  const amt = parseFloat(depositAmount);
  if (!amt || amt <= 0) { toast('Enter a valid amount', true); return; }
  try {
    const res = await apiFetch('/api/deposit', 'POST', { userId: currentUser.id, amount: amt });
    currentUser.balance = res.balance;
    toast(`✓ Deposited ${fmt(amt)}`);
    refreshBalance();
    showScreen('dashboard');
  } catch (err) { toast(err.message, true); }
}

// ════════════════════════════════════════════════════════════
// WITHDRAW
// ════════════════════════════════════════════════════════════
document.querySelector('#screen-withdraw .numpad').addEventListener('click', e => {
  e.stopPropagation();
  const btn = e.target.closest('.key'); if (!btn) return;
  const val = btn.dataset.val;
  if (val === 'C')       { withdrawAmount = withdrawAmount.length > 1 ? withdrawAmount.slice(0,-1) : '0'; }
  else if (val === 'OK') { processWithdraw(); return; }
  else { withdrawAmount = withdrawAmount === '0' ? val : (withdrawAmount.length < 8 ? withdrawAmount + val : withdrawAmount); }
  document.getElementById('wd-display').textContent = '$' + withdrawAmount;
  document.getElementById('wd-error').textContent   = '';
});
document.querySelectorAll('#screen-withdraw .quick-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    withdrawAmount = btn.dataset.amt;
    document.getElementById('wd-display').textContent = '$' + withdrawAmount;
    document.getElementById('wd-error').textContent   = '';
  });
});
async function processWithdraw() {
  const amt = parseFloat(withdrawAmount);
  if (!amt || amt <= 0) { document.getElementById('wd-error').textContent = 'Enter a valid amount.'; return; }
  try {
    const res = await apiFetch('/api/withdraw', 'POST', { userId: currentUser.id, amount: amt });
    currentUser.balance = res.balance;
    toast(`✓ Withdrew ${fmt(amt)}`);
    refreshBalance();
    showScreen('dashboard');
  } catch (err) {
    document.getElementById('wd-error').textContent = err.message;
    document.getElementById('wd-display').style.color = 'var(--red)';
    setTimeout(() => document.getElementById('wd-display').style.color = '', 800);
  }
}

// ════════════════════════════════════════════════════════════
// TRANSFER
// ════════════════════════════════════════════════════════════
function buildRecipientList() {
  const list = document.getElementById('recipient-list');
  list.innerHTML = '';
  allUsers.filter(u => String(u.id) !== String(currentUser.id)).forEach(u => {
    const chip = document.createElement('div');
    chip.className = 'rec-chip';
    chip.innerHTML = `
      <div class="mini-avatar" style="background:${u.avatar_gradient};pointer-events:none">${u.name[0].toUpperCase()}</div>
      <span style="pointer-events:none">${u.name}</span>`;
    chip.addEventListener('click', () => {
      document.querySelectorAll('.rec-chip').forEach(c => c.classList.remove('selected'));
      chip.classList.add('selected');
      selectedRecipient = u;
      document.getElementById('tr-error').textContent = '';
    });
    list.appendChild(chip);
  });
}
document.querySelector('#screen-transfer .numpad').addEventListener('click', e => {
  e.stopPropagation();
  const btn = e.target.closest('.key'); if (!btn) return;
  const val = btn.dataset.val;
  if (val === 'C')       { transferAmount = transferAmount.length > 1 ? transferAmount.slice(0,-1) : '0'; }
  else if (val === 'OK') { processTransfer(); return; }
  else { transferAmount = transferAmount === '0' ? val : (transferAmount.length < 8 ? transferAmount + val : transferAmount); }
  document.getElementById('tr-display').textContent = '$' + transferAmount;
  document.getElementById('tr-error').textContent   = '';
});
async function processTransfer() {
  if (!selectedRecipient) { document.getElementById('tr-error').textContent = 'Please select a recipient.'; return; }
  const amt = parseFloat(transferAmount);
  if (!amt || amt <= 0)   { document.getElementById('tr-error').textContent = 'Enter a valid amount.'; return; }
  try {
    const res = await apiFetch('/api/transfer', 'POST', {
      fromId: currentUser.id, toId: selectedRecipient.id, amount: amt
    });
    currentUser.balance = res.balance;
    toast(`✓ Sent ${fmt(amt)} to ${selectedRecipient.name}`);
    refreshBalance();
    showScreen('dashboard');
  } catch (err) {
    document.getElementById('tr-error').textContent = err.message;
    document.getElementById('tr-display').style.color = 'var(--red)';
    setTimeout(() => document.getElementById('tr-display').style.color = '', 800);
  }
}

// ════════════════════════════════════════════════════════════
// HISTORY
// ════════════════════════════════════════════════════════════
const TX_META = {
  'deposit':      {  cls: 'dep',    label: 'Deposit',    sign: '+' },
  'withdraw':     { cls: 'wd',     label: 'Withdrawal', sign: '-' },
  'transfer-out': {  cls: 'tr-out', label: 'Sent',       sign: '-' },
  'transfer-in':  {  cls: 'tr-in',  label: 'Received',   sign: '+' }
};
async function renderHistory() {
  const list = document.getElementById('history-list');
  list.innerHTML = '<p class="empty-msg">Loading...</p>';
  try {
    const txs = await apiFetch(`/api/transactions/${currentUser.id}`);
    if (!txs.length) {
      list.innerHTML = '<p class="empty-msg">No transactions yet.</p>';
      return;
    }
    list.innerHTML = `
    
      <table class="history-table">
        <thead>
          <tr>
            <th>SR.NO</th>
            <th>TYPE</th>
            <th>AMOUNT</th>
            <th>DATE</th>
          </tr>
        </thead>
        <tbody id="history-tbody"></tbody>
      </table>
      <div class="export-btns">
        <button class="export-btn pdf-btn" onclick="downloadPDF()">⬇ Download PDF</button>
        <button class="export-btn excel-btn" onclick="downloadExcel()">⬇ Download Excel</button>
      </div>`;
      

    const tbody = document.getElementById('history-tbody');
    txs.forEach((tx, index) => {
      const meta = TX_META[tx.type];
      const row  = document.createElement('tr');
      row.innerHTML = `
        <td>${index + 1}</td>
        <td>
          <div style="display:flex;align-items:center;gap:.5rem">
            <div ${meta.cls}"></div>
            <span>${meta.label}</span>
          </div>
        </td>
        <td class="tbl-amt ${meta.sign === '+' ? 'pos' : 'neg'}">${meta.sign}${fmt(tx.amount)}</td>
        <td class="tbl-date">${fmtDate(tx.created_at)}</td>`;
      tbody.appendChild(row);
    });
  } catch (err) {
    list.innerHTML = '<p class="empty-msg">Failed to load history.</p>';
  }
}

// ════════════════════════════════════════════════════════════
// ADD NEW USER
// ════════════════════════════════════════════════════════════
document.getElementById('add-user-btn').addEventListener('click', () => {
  document.getElementById('new-name').value         = '';
  document.getElementById('new-pin').value          = '';
  document.getElementById('new-balance').value      = '';
  document.getElementById('form-error').textContent = '';
  document.getElementById('add-user-modal').style.display = 'flex';
});
document.getElementById('cancel-user-btn').addEventListener('click', () => {
  document.getElementById('add-user-modal').style.display = 'none';
});
document.getElementById('create-user-btn').addEventListener('click', async () => {
  const name    = document.getElementById('new-name').value.trim();
  const pin     = document.getElementById('new-pin').value.trim();
  const balance = parseFloat(document.getElementById('new-balance').value) || 0;
  const errEl   = document.getElementById('form-error');
  if (!name)                { errEl.textContent = 'Name is required.'; return; }
  if (!/^\d{4}$/.test(pin)) { errEl.textContent = 'PIN must be exactly 4 digits.'; return; }
  if (balance < 0)          { errEl.textContent = 'Balance cannot be negative.'; return; }
  const gradient = AVATAR_GRADIENTS[allUsers.length % AVATAR_GRADIENTS.length];
  try {
    const newUser = await apiFetch('/api/users', 'POST', { name, pin, balance, avatar_gradient: gradient });
    allUsers.push(newUser);
    renderUserCards();
    document.getElementById('add-user-modal').style.display = 'none';
    toast(`✓ User "${name}" created!`);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

// ── Accounts dropdown toggle ─────────────────────────────────
const accountsToggle = document.getElementById('accounts-toggle');
const userCardsWrapper = document.getElementById('user-cards-wrapper');

if (accountsToggle) {
  accountsToggle.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    accountsToggle.classList.toggle('open');
    userCardsWrapper.classList.toggle('open');
  });
}
function downloadPDF() {
  window.open(`/api/export/pdf/${currentUser.id}`, '_blank');
}
function downloadExcel() {
  window.open(`/api/export/excel/${currentUser.id}`, '_blank');
}
// ── Boot ─────────────────────────────────────────────────────
loadUsers();