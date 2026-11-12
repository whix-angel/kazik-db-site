const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ПОДКЛЮЧЕНИЕ К NEON
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Секретный пароль для входа админа
const ADMIN_PASSWORD = "apifay"; 

// Создаем таблицу с колонками роли и пароля
pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    balance INT DEFAULT 1000,
    role VARCHAR(20) DEFAULT 'user',
    password VARCHAR(100)
  );
`).catch(err => console.error("Ошибка создания таблицы:", err));

app.get('/ping', (req, res) => res.status(200).send('Pong!'));

// Регистрация
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body;
  try {
    let role = 'user';
    let dbPassword = null;

    // Если регистрируется админ, проверяем пароль
    if (username.toLowerCase() === 'admin') {
      if (password !== ADMIN_PASSWORD) {
        return res.status(403).json({ success: false, error: 'Неверный пароль для админа!' });
      }
      role = 'admin';
      dbPassword = password;
    }

    const result = await pool.query(
      'INSERT INTO users (username, role, password) VALUES ($1, $2, $3) RETURNING id, username, balance, role',
      [username, role, dbPassword]
    );
    res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    res.status(400).json({ success: false, error: 'Такое имя уже занято' });
  }
});

// Логин
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  try {
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Пользователь не найден' });
    }

    const user = result.rows[0];

    // Если это админ, проверяем пароль
    if (user.role === 'admin' && user.password !== password) {
      return res.status(403).json({ success: false, error: 'Неверный пароль!' });
    }

    res.json({ success: true, user: { id: user.id, username: user.username, balance: user.balance, role: user.role } });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

// Обновление баланса
app.post('/api/update-balance', async (req, res) => {
  const { username, newBalance } = req.body;
  try {
    await pool.query('UPDATE users SET balance = $1 WHERE username = $2', [newBalance, username]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false });
  }
});

// Перевод денег
app.post('/api/send-money', async (req, res) => {
  const { fromUser, toUser, amount } = req.body;
  if (amount <= 0) return res.status(400).json({ success: false, error: 'Сумма > 0' });
  try {
    const toResult = await pool.query('SELECT * FROM users WHERE username = $1', [toUser]);
    if (toResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Игрок не найден' });

    const fromResult = await pool.query('SELECT * FROM users WHERE username = $1', [fromUser]);
    const isAdmin = fromResult.rows[0]?.role === 'admin';

    if (!isAdmin && fromResult.rows[0].balance < amount) {
      return res.status(400).json({ success: false, error: 'Нет денег' });
    }

    await pool.query('UPDATE users SET balance = balance - $1 WHERE username = $2', [amount, fromUser]);
    await pool.query('UPDATE users SET balance = balance + $1 WHERE username = $2', [amount, toUser]);

    const updated = await pool.query('SELECT balance FROM users WHERE username = $1', [fromUser]);
    res.json({ success: true, newBalance: updated.rows[0].balance });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server on port ${PORT}`));