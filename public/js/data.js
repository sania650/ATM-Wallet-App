// ── Initial users ──────────────────────────────────────────
const USERS = {
  alice: {
    id: 'alice',
    name: 'Alice',
    pin: '1234',
    balance: 2500.00,
    acct: 'ACC-001',
    transactions: [
      { type: 'deposit', amount: 2500, note: 'Initial deposit', ts: Date.now() - 86400000 * 3 }
    ]
  },
  bob: {
    id: 'bob',
    name: 'Bob',
    pin: '5678',
    balance: 1200.00,
    acct: 'ACC-002',
    transactions: [
      { type: 'deposit', amount: 1200, note: 'Initial deposit', ts: Date.now() - 86400000 * 2 }
    ]
  },
  carol: {
    id: 'carol',
    name: 'Carol',
    pin: '9012',
    balance: 850.00,
    acct: 'ACC-003',
    transactions: [
      { type: 'deposit', amount: 850, note: 'Initial deposit', ts: Date.now() - 86400000 }
    ]
  }
};

// ── Helpers ────────────────────────────────────────────────
function fmt(n) {
  return '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}
