const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'))); // Раздача HTML

// ПОДКЛЮЧЕНИЕ К NEON (ОБЯЗАТЕЛЬНО ЗАМЕНИ НА СВОЮ СТРОКУ ИЗ NEON.TECH!)
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Создаем таблицу пользователей (если её нет)
pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    balance INT DEFAULT 1000
  );
`).catch(err => console.error("Ошибка создания таблицы:", err));

// === ЭНДПОИНТ ДЛЯ UPTIMEROBOT (пинг) ===
app.get('/ping', (req, res) => {
  res.status(200).send('Pong!');
});

// === РЕГИСТРАЦИЯ ===
app.post('/api/register', async (req, res) => {
  const { username } = req.body;
  try {
    const result = await pool.query(
      'INSERT INTO users (username) VALUES ($1) RETURNING id, username, balance',
      [username]
    );
    res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    res.status(400).json({ success: false, error: 'Такое имя уже занято' });
  }
});

// === ЛОГИН (ПОЛУЧЕНИЕ БАЛАНСА) ===
app.post('/api/login', async (req, res) => {
  const { username } = req.body;
  try {
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    if (result.rows.length > 0) {
      res.json({ success: true, user: result.rows[0] });
    } else {
      res.status(404).json({ success: false, error: 'Пользователь не найден' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: 'Ошибка сервера' });
  }
});

// === ОБНОВЛЕНИЕ БАЛАНСА (СЛОТЫ И АДМИНКА) ===
app.post('/api/update-balance', async (req, res) => {
  const { username, newBalance } = req.body;
  try {
    await pool.query('UPDATE users SET balance = $1 WHERE username = $2', [newBalance, username]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false });
  }
});

// === ПЕРЕВОД ДЕНЕГ ДРУГОМУ ИГРОКУ ===
app.post('/api/send-money', async (req, res) => {
  const { fromUser, toUser, amount } = req.body;
  
  if (amount <= 0) return res.status(400).json({ success: false, error: 'Сумма должна быть больше нуля' });

  try {
    const toResult = await pool.query('SELECT * FROM users WHERE username = $1', [toUser]);
    if (toResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Игрок с таким ником не найден' });
    }

    const fromResult = await pool.query('SELECT * FROM users WHERE username = $1', [fromUser]);
    const fromBalance = fromResult.rows[0].balance;
    
    if (fromBalance < amount) {
      return res.status(400).json({ success: false, error: 'Недостаточно средств на балансе' });
    }

    await pool.query('UPDATE users SET balance = balance - $1 WHERE username = $2', [amount, fromUser]);
    await pool.query('UPDATE users SET balance = balance + $1 WHERE username = $2', [amount, toUser]);

    const updatedFrom = await pool.query('SELECT balance FROM users WHERE username = $1', [fromUser]);
    res.json({ success: true, newBalance: updatedFrom.rows[0].balance });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Ошибка на сервере' });
  }
});

// Запуск сервера
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Сервер запущен на порту ${PORT}`);
});