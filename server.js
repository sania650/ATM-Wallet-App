require('dotenv').config({ path: require('path').resolve(__dirname, '.env') });
const express = require('express');
const mysql   = require('mysql2/promise');
const cors    = require('cors');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── DB Pool ─────────────────────────────────────────────────
const pool = mysql.createPool({
  host:     process.env.DB_HOST,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10
});

// ── Test DB connection ───────────────────────────────────────
(async () => {
  try {
    const conn = await pool.getConnection();
    console.log('✅ MySQL connected successfully');
    conn.release();
  } catch (err) {
    console.error('❌ MySQL connection failed:', err.message);
    process.exit(1);
  }
})();

// ════════════════════════════════════════════════════════════
// ROUTES
// ════════════════════════════════════════════════════════════

// GET /api/users — all users (no PIN, no balance for login screen)
app.get('/api/users', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, name, acct, avatar_gradient FROM users ORDER BY id'
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/login — verify PIN, return user data
app.post('/api/login', async (req, res) => {
  const { userId, pin } = req.body;
  console.log('Login attempt → userId:', userId, '| pin received:', pin);
  if (!userId || !pin) return res.status(400).json({ error: 'userId and pin required' });
  try {
    const [rows] = await pool.query(
      'SELECT id, name, acct, balance, avatar_gradient FROM users WHERE id = ? AND pin = ?',
      [userId, pin]
    );
    if (!rows.length) return res.status(401).json({ error: 'INCORRECT PIN' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users — create new user
app.post('/api/users', async (req, res) => {
  const { name, pin, balance = 0, avatar_gradient } = req.body;
  if (!name || !pin) return res.status(400).json({ error: 'Name and PIN required' });
  if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'PIN must be 4 digits' });
  if (balance < 0) return res.status(400).json({ error: 'Balance cannot be negative' });

  try {
    // Generate next ACC number
    const [countRows] = await pool.query('SELECT COUNT(*) AS cnt FROM users');
    const acct = 'ACC-' + String(countRows[0].cnt + 1).padStart(3, '0');

    const [result] = await pool.query(
      'INSERT INTO users (name, pin, balance, acct, avatar_gradient) VALUES (?,?,?,?,?)',
      [name, pin, balance, acct, avatar_gradient || 'linear-gradient(135deg,#a29bfe,#6c5ce7)']
    );
    const newId = result.insertId;

    // Opening balance transaction
    if (balance > 0) {
      await pool.query(
        'INSERT INTO transactions (user_id, type, amount, note) VALUES (?,?,?,?)',
        [newId, 'deposit', balance, 'Opening balance']
      );
    }

    res.json({ id: newId, name, acct, balance, avatar_gradient });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'User already exists' });
    res.status(500).json({ error: err.message });
  }
});

// POST /api/deposit
app.post('/api/deposit', async (req, res) => {
  const { userId, amount } = req.body;
  if (!userId || !amount || amount <= 0) return res.status(400).json({ error: 'Invalid data' });
  if (amount > 50000) return res.status(400).json({ error: 'Maximum deposit is $50,000' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('UPDATE users SET balance = balance + ? WHERE id = ?', [amount, userId]);
    await conn.query(
      'INSERT INTO transactions (user_id, type, amount, note) VALUES (?,?,?,?)',
      [userId, 'deposit', amount, 'Cash deposit']
    );
    await conn.commit();
    const [[user]] = await conn.query('SELECT balance FROM users WHERE id = ?', [userId]);
    res.json({ balance: user.balance });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// POST /api/withdraw
app.post('/api/withdraw', async (req, res) => {
  const { userId, amount } = req.body;
  if (!userId || !amount || amount <= 0) return res.status(400).json({ error: 'Invalid data' });
  if (amount % 10 !== 0) return res.status(400).json({ error: 'Withdraw in multiples of $10' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [userId]);
    if (user.balance < amount) {
      await conn.rollback();
      return res.status(400).json({ error: 'INSUFFICIENT FUNDS' });
    }
    await conn.query('UPDATE users SET balance = balance - ? WHERE id = ?', [amount, userId]);
    await conn.query(
      'INSERT INTO transactions (user_id, type, amount, note) VALUES (?,?,?,?)',
      [userId, 'withdraw', amount, 'Cash withdrawal']
    );
    await conn.commit();
    const [[updated]] = await conn.query('SELECT balance FROM users WHERE id = ?', [userId]);
    res.json({ balance: updated.balance });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// POST /api/transfer
app.post('/api/transfer', async (req, res) => {
  const { fromId, toId, amount } = req.body;
  if (!fromId || !toId || !amount || amount <= 0) return res.status(400).json({ error: 'Invalid data' });
  if (fromId === toId) return res.status(400).json({ error: 'Cannot transfer to yourself' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[sender]]    = await conn.query('SELECT id, name, balance FROM users WHERE id = ? FOR UPDATE', [fromId]);
    const [[recipient]] = await conn.query('SELECT id, name FROM users WHERE id = ? FOR UPDATE', [toId]);

    if (!sender || !recipient) { await conn.rollback(); return res.status(404).json({ error: 'User not found' }); }
    if (sender.balance < amount) { await conn.rollback(); return res.status(400).json({ error: 'INSUFFICIENT FUNDS' }); }

    await conn.query('UPDATE users SET balance = balance - ? WHERE id = ?', [amount, fromId]);
    await conn.query('UPDATE users SET balance = balance + ? WHERE id = ?', [amount, toId]);

    await conn.query(
      'INSERT INTO transactions (user_id, type, amount, note) VALUES (?,?,?,?)',
      [fromId, 'transfer-out', amount, `To ${recipient.name}`]
    );
    await conn.query(
      'INSERT INTO transactions (user_id, type, amount, note) VALUES (?,?,?,?)',
      [toId, 'transfer-in', amount, `From ${sender.name}`]
    );

    await conn.commit();
    const [[updated]] = await conn.query('SELECT balance FROM users WHERE id = ?', [fromId]);
    res.json({ balance: updated.balance });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// GET /api/transactions/:userId
app.get('/api/transactions/:userId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT type, amount, note, created_at FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [req.params.userId]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
const PDFDocument = require('pdfkit');
const ExcelJS     = require('exceljs');

// GET /api/export/pdf/:userId
app.get('/api/export/pdf/:userId', async (req, res) => {
  try {
    const [user] = await pool.query('SELECT name, acct, balance FROM users WHERE id = ?', [req.params.userId]);
    const [txs]  = await pool.query(
      'SELECT type, amount, note, created_at FROM transactions WHERE user_id = ? ORDER BY created_at DESC',
      [req.params.userId]
    );

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="vaultx-history-${user[0].acct}.pdf"`);
    doc.pipe(res);
    // Header
   doc.rect(0, 0, 612, 60).fill('#ffffff');
doc.fillColor('#000000').fontSize(20).font('Helvetica')
   .text('TRANSACTION HISTORY', 40, 18, { align: 'center' });


    

    // User info box
   

    // Table header
    const tableTop = 80;
    doc.rect(40, tableTop, 515, 24).fill('#f3f4f5');
    doc.fillColor('#7a9bb5').fontSize(8).font('Helvetica-Bold');
    doc.text('SR.NO', 50,  tableTop + 8);
    doc.text('TYPE',  110, tableTop + 8);
    doc.text('NOTE',  220, tableTop + 8);
    doc.text('AMOUNT',370, tableTop + 8);
    doc.text('DATE',  460, tableTop + 8);

    // Table rows
    const TYPE_LABELS = {
      'deposit': 'Deposit', 'withdraw': 'Withdrawal',
      'transfer-out': 'Sent', 'transfer-in': 'Received'
    };
    const TYPE_COLORS = {
      'deposit': '#22c909', 'withdraw': '#e10707',
      'transfer-out': '#e10707', 'transfer-in': '#22c909'
    };

    let y = tableTop + 28;
    txs.forEach((tx, i) => {
      if (y > 750) { doc.addPage(); y = 40; }
      if (i % 2 === 0) doc.rect(40, y, 515, 22).fill('#ffffff');
      else             doc.rect(40, y, 515, 22).fill('#f5f5f5');

      const sign = ['deposit','transfer-in'].includes(tx.type) ? '+' : '-';
      const amt  = sign + '$' + parseFloat(tx.amount).toFixed(2);
      const date = new Date(tx.created_at).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric'
      });

      doc.fillColor('#000000').fontSize(8).font('Helvetica').text(String(i+1), 50, y+7);
doc.fillColor('#000000').text(TYPE_LABELS[tx.type] || tx.type, 110, y+7);
doc.fillColor('#333333').text(tx.note || '-', 220, y+7, { width: 140, ellipsis: true });
doc.fillColor(['deposit','transfer-in'].includes(tx.type) ? '#22c909' : '#e10707').font('Helvetica-Bold').text(amt, 370, y+7);
doc.fillColor('#555555').font('Helvetica').text(date, 460, y+7);
      y += 22;
    });

    // Footer
    doc.rect(40, y+10, 515, 1).fill('#e0e0e0');
    const genDate = new Date().toLocaleString('en-IN', {
  day: '2-digit', month: 'numeric', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: true
});
doc.fillColor('#555555').fontSize(7)
   .text(`Generated on ${genDate} ·`, 40, y+18);

    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/export/excel/:userId
app.get('/api/export/excel/:userId', async (req, res) => {
  try {
    const [user] = await pool.query('SELECT name, acct, balance FROM users WHERE id = ?', [req.params.userId]);
    const [txs]  = await pool.query(
      'SELECT type, amount, note, created_at FROM transactions WHERE user_id = ? ORDER BY created_at DESC',
      [req.params.userId]
    );

    const workbook  = new ExcelJS.Workbook();
    const sheet     = workbook.addWorksheet('Transaction History');

    // Title row
  

    sheet.addRow([]); // empty row

    // Column headers
    sheet.columns = [
      { key: 'srno',   width: 8  },
      { key: 'type',   width: 15 },
      { key: 'amount', width: 15 },
      { key: 'date',   width: 22 },
    ];

    const headerRow = sheet.addRow(['SR.NO', 'TYPE', 'AMOUNT', 'DATE']);
    headerRow.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FF000000' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD0D0D0' } };
      cell.alignment = { horizontal: 'center' };
      cell.border    = { bottom: { style: 'thin', color: { argb: 'FF1E2F42' } } };
    });

    const TYPE_LABELS = {
      'deposit': 'Deposit', 'withdraw': 'Withdrawal',
      'transfer-out': 'Sent', 'transfer-in': 'Received'
    };

    txs.forEach((tx, i) => {
      const sign  = ['deposit','transfer-in'].includes(tx.type) ? '+' : '-';
      const color = ['deposit','transfer-in'].includes(tx.type) ? 'FF00a832' : 'FFcc0000';
      
      const bg = i % 2 === 0 ? 'FFFFFFFF' : 'FFF5F5F5';
      const date  = new Date(tx.created_at).toLocaleString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });

      const row = sheet.addRow([
        i + 1,
        TYPE_LABELS[tx.type] || tx.type,
        sign + '$' + parseFloat(tx.amount).toFixed(2),
        date
      ]);

      row.eachCell((cell, col) => {
        cell.fill      = { type: 'pattern', pattern: 'solid', fgColor: "#f0f0f0" };
        cell.font = { color: { argb: col === 3 ? color : 'FF000000' }, size: 9 };
        cell.alignment = { horizontal: col === 1 ? 'center' : 'left' };
        cell.border    = { bottom: { style: 'thin', color: { argb: 'FF1E2F42' } } };
      });
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="vaultx-history-${user[0].acct}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// ── Start ────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 VaultX server running at http://localhost:${PORT}`);
});