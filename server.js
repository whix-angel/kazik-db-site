const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const ADMIN_PASSWORD = "apifay"; 

pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    balance INT DEFAULT 1000,
    role VARCHAR(20) DEFAULT 'user',
    password VARCHAR(100),
    win_chance INT DEFAULT 15
  );
`).catch(err => console.error("Ошибка создания таблицы:", err));

app.get('/ping', (req, res) => res.status(200).send('Pong!'));

app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  try {
    let role = 'user';
    let dbPassword = null;
    if (username.toLowerCase() === 'admin') {
      if (password !== ADMIN_PASSWORD) return res.status(403).json({ success: false, error: 'Неверный пароль для главного админа!' });
      role = 'admin';
      dbPassword = password;
    }
    const result = await pool.query(
      'INSERT INTO users (username, role, password) VALUES ($1, $2, $3) RETURNING id, username, balance, role, win_chance',
      [username, role, dbPassword]
    );
    res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    res.status(400).json({ success: false, error: 'Такое имя уже занято' });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  try {
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
    const user = result.rows[0];
    // Если это админ и у него есть пароль в базе, проверяем его
    if (user.role === 'admin' && user.password !== null && user.password !== password) {
        return res.status(403).json({ success: false, error: 'Неверный пароль!' });
    }
    res.json({ success: true, user: { id: user.id, username: user.username, balance: user.balance, role: user.role, win_chance: user.win_chance } });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

app.post('/api/update-balance', async (req, res) => {
  const { username, newBalance } = req.body;
  try {
    await pool.query('UPDATE users SET balance = $1 WHERE username = $2', [newBalance, username]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false });
  }
});

app.post('/api/send-money', async (req, res) => {
  const { fromUser, toUser, amount } = req.body;
  if (amount <= 0) return res.status(400).json({ success: false, error: 'Сумма > 0' });
  try {
    const toResult = await pool.query('SELECT * FROM users WHERE username = $1', [toUser]);
    if (toResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Игрок не найден' });
    const fromResult = await pool.query('SELECT * FROM users WHERE username = $1', [fromUser]);
    if (fromResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Отправитель не найден' });
    const isAdmin = fromResult.rows[0].role === 'admin';
    if (!isAdmin && fromResult.rows[0].balance < amount) return res.status(400).json({ success: false, error: 'Недостаточно средств' });

    await pool.query('UPDATE users SET balance = balance - $1 WHERE username = $2', [amount, fromUser]);
    await pool.query('UPDATE users SET balance = balance + $1 WHERE username = $2', [amount, toUser]);
    const updated = await pool.query('SELECT balance FROM users WHERE username = $1', [fromUser]);
    res.json({ success: true, newBalance: updated.rows[0].balance });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

// === ОБНОВЛЕННАЯ ВЫДАЧА АДМИНКИ С ПАРОЛЕМ ===
app.post('/api/make-admin', async (req, res) => {
  const { adminUser, targetUser, newPassword } = req.body;
  try {
    const adminCheck = await pool.query('SELECT role FROM users WHERE username = $1', [adminUser]);
    if (adminCheck.rows.length === 0 || adminCheck.rows[0].role !== 'admin') return res.status(403).json({ success: false, error: 'Доступ запрещен' });

    const targetCheck = await pool.query('SELECT username FROM users WHERE username = $1', [targetUser]);
    if (targetCheck.rows.length === 0) return res.status(404).json({ success: false, error: 'Игрок не найден' });

    // Меняем роль и ставим пароль на панель
    await pool.query("UPDATE users SET role = 'admin', password = $1 WHERE username = $2", [newPassword, targetUser]);
    res.json({ success: true, message: `Игрок ${targetUser} теперь админ. Пароль панели: ${newPassword}` });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

app.post('/api/set-chance', async (req, res) => {
  const { adminUser, targetUser, chance } = req.body;
  try {
    const adminCheck = await pool.query('SELECT role FROM users WHERE username = $1', [adminUser]);
    if (adminCheck.rows.length === 0 || adminCheck.rows[0].role !== 'admin') return res.status(403).json({ success: false, error: 'Доступ запрещен' });
    const targetCheck = await pool.query('SELECT username FROM users WHERE username = $1', [targetUser]);
    if (targetCheck.rows.length === 0) return res.status(404).json({ success: false, error: 'Игрок не найден' });

    await pool.query("UPDATE users SET win_chance = $1 WHERE username = $2", [chance, targetUser]);
    res.json({ success: true, message: `Шанс победы для ${targetUser} установлен на ${chance}%` });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

app.post('/api/set-all-chance', async (req, res) => {
  const { adminUser, chance } = req.body;
  try {
    const adminCheck = await pool.query('SELECT role FROM users WHERE username = $1', [adminUser]);
    if (adminCheck.rows.length === 0 || adminCheck.rows[0].role !== 'admin') return res.status(403).json({ success: false, error: 'Доступ запрещен' });

    await pool.query("UPDATE users SET win_chance = $1 WHERE role != 'admin'", [chance]);
    res.json({ success: true, message: `Шанс победы для ВСЕХ игроков установлен на ${chance}%` });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

app.post('/api/wipe-users', async (req, res) => {
  const { adminUser } = req.body;
  try {
    const adminCheck = await pool.query('SELECT role FROM users WHERE username = $1', [adminUser]);
    if (adminCheck.rows.length === 0 || adminCheck.rows[0].role !== 'admin') return res.status(403).json({ success: false, error: 'Только админ может вайпать базу' });
    await pool.query("DELETE FROM users WHERE role != 'admin'");
    res.json({ success: true, message: 'Все юзеры успешно снесены!' });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка при очистке' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server on port ${PORT}`));