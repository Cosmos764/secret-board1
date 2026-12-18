const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const path = require('path');
const cookieParser = require('cookie-parser');

const app = express();
app.use(cors());
app.use(express.json());
app.use(cookieParser());

const db = mysql.createConnection({
  host: '127.0.0.1',
  user: 'site_user',
  password: 'qwe123', 
  database: 'site_db'
});

db.connect((err) => {
  if (err) { console.error('Ошибка БД:', err); return; }
  console.log('Подключено к MySQL');
});

// --- АВТОРИЗАЦИЯ ---
app.post('/api/register', (req, res) => {
  const { username, password } = req.body;
  db.query('SELECT * FROM users WHERE username = ?', [username], (err, results) => {
    if (results.length > 0) return res.status(400).json({ message: 'Пользователь уже существует' });
    db.query('INSERT INTO users (username, password, nickname) VALUES (?, ?, ?)', [username, password, username], (err, result) => {
      if (err) return res.status(500).json({ message: 'Ошибка при регистрации' });
      res.status(201).json({ message: 'Регистрация успешна!' });
    });
  });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  db.query('SELECT * FROM users WHERE username = ? AND password = ?', [username, password], (err, results) => {
    if (err) return res.status(500).json({ message: 'Ошибка БД' });
    if (results.length === 0) return res.status(401).json({ message: 'Неверный логин или пароль' });
    const user = results[0];
    res.cookie('username', user.username, { httpOnly: true });
    res.cookie('role', user.role, { httpOnly: true });
    res.cookie('client_role', user.role, { httpOnly: false });
    res.json({ message: 'Вход выполнен', role: user.role });
  });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('username');
  res.clearCookie('role');
  res.clearCookie('client_role');
  res.json({ message: 'Выход выполнен' });
});

// --- ПРОФИЛЬ ---
app.get('/api/profile', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Не авторизован' });
  db.query('SELECT id, username, nickname, role FROM users WHERE username = ?', [req.cookies.username], (err, results) => {
    if (err || results.length === 0) return res.status(500).json({ message: 'Ошибка' });
    res.json(results[0]);
  });
});

app.post('/api/profile/update', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Не авторизован' });
  const { nickname, newPassword } = req.body;
  let query = 'UPDATE users SET nickname = ?';
  let params = [nickname];
  if (newPassword && newPassword.trim() !== '') {
    query += ', password = ?';
    params.push(newPassword);
  }
  query += ' WHERE username = ?';
  params.push(req.cookies.username);
  db.query(query, params, (err, result) => {
    if (err) return res.status(500).json({ message: 'Ошибка при обновлении' });
    res.json({ message: 'Профиль обновлен!' });
  });
});

// --- ПОСТЫ (Доска с пагинацией) ---
app.get('/api/posts', (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = 5;
  const offset = (page - 1) * limit;

  const query = `
    SELECT posts.id, posts.text, posts.created_at, users.nickname, users.username, users.role,
    (SELECT COUNT(*) FROM reactions WHERE post_id = posts.id) as likes
    FROM posts 
    JOIN users ON posts.user_id = users.id 
    ORDER BY posts.created_at DESC
    LIMIT ? OFFSET ?
  `;
  
  db.query(query, [limit, offset], (err, results) => {
    if (err) return res.status(500).json({ message: 'Ошибка БД' });
    db.query('SELECT COUNT(*) as total FROM posts', (err, countResult) => {
      const totalPages = Math.ceil(countResult[0].total / limit);
      res.json({ posts: results, totalPages: totalPages, currentPage: page });
    });
  });
});

app.post('/api/posts', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Войдите, чтобы писать' });
  const { text } = req.body;
  db.query('SELECT id FROM users WHERE username = ?', [req.cookies.username], (err, results) => {
    if (err || results.length === 0) return res.status(500).json({ message: 'Ошибка' });
    db.query('INSERT INTO posts (user_id, text) VALUES (?, ?)', [results[0].id, text], (err, result) => {
      if (err) return res.status(500).json({ message: 'Ошибка при сохранении' });
      res.status(201).json({ message: 'Сообщение добавлено!' });
    });
  });
});

app.delete('/api/posts/:id', (req, res) => {
  if (req.cookies.role !== 'admin') return res.status(403).json({ message: 'Только админ может удалять' });
  db.query('DELETE FROM posts WHERE id = ?', [req.params.id], (err, result) => {
    if (err) return res.status(500).json({ message: 'Ошибка при удалении' });
    res.json({ message: 'Пост удален' });
  });
});

app.post('/api/posts/:id/like', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Войдите' });
  const postId = req.params.id;
  db.query('SELECT id FROM users WHERE username = ?', [req.cookies.username], (err, results) => {
    if (err || results.length === 0) return res.status(500).json({ message: 'Ошибка' });
    const userId = results[0].id;
    db.query('SELECT * FROM reactions WHERE post_id = ? AND user_id = ?', [postId, userId], (err, reactResults) => {
      if (reactResults.length > 0) {
        db.query('DELETE FROM reactions WHERE post_id = ? AND user_id = ?', [postId, userId], () => {
          res.json({ message: 'Лайк убран' });
        });
      } else {
        db.query('INSERT INTO reactions (post_id, user_id, reaction_type) VALUES (?, ?, "like")', [postId, userId], () => {
          res.json({ message: 'Лайк поставлен' });
        });
      }
    });
  });
});

// --- СООБЩЕНИЯ ---
app.get('/api/users', (req, res) => {
  db.query('SELECT id, username, nickname FROM users', (err, results) => {
    if (err) return res.status(500).json({ message: 'Ошибка БД' });
    res.json(results);
  });
});

app.post('/api/messages', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Войдите' });
  const { receiver_id, text } = req.body;
  db.query('SELECT id FROM users WHERE username = ?', [req.cookies.username], (err, results) => {
    if (err || results.length === 0) return res.status(500).json({ message: 'Ошибка' });
    db.query('INSERT INTO messages (sender_id, receiver_id, text) VALUES (?, ?, ?)', [results[0].id, receiver_id, text], (err, result) => {
      if (err) return res.status(500).json({ message: 'Ошибка при отправке' });
      res.status(201).json({ message: 'Сообщение отправлено!' });
    });
  });
});

app.get('/api/messages/:userId', (req, res) => {
  if (!req.cookies.username) return res.status(401).json({ message: 'Войдите' });
  const otherUserId = req.params.userId;
  db.query('SELECT id FROM users WHERE username = ?', [req.cookies.username], (err, results) => {
    if (err || results.length === 0) return res.status(500).json({ message: 'Ошибка' });
    const myId = results[0].id;
    const query = `
      SELECT * FROM messages 
      WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
      ORDER BY created_at ASC
    `;
    db.query(query, [myId, otherUserId, otherUserId, myId], (err, messages) => {
      if (err) return res.status(500).json({ message: 'Ошибка' });
      res.json(messages);
    });
  });
});

// --- АДМИН-ПАНЕЛЬ ---
app.get('/api/admin-data', (req, res) => {
  if (req.cookies.role !== 'admin') return res.status(403).json({ message: 'Доступ запрещен' });
  db.query('SELECT id, username, nickname, role FROM users', (err, results) => {
    if (err) return res.status(500).json({ message: 'Ошибка БД' });
    res.json(results);
  });
});

app.delete('/api/users/:id', (req, res) => {
  if (req.cookies.role !== 'admin') return res.status(403).json({ message: 'Доступ запрещен' });
  const userId = req.params.id;

  db.query('SELECT username FROM users WHERE id = ?', [userId], (err, results) => {
    if (err) return res.status(500).json({ message: 'Ошибка БД' });
    if (results.length === 0) return res.status(404).json({ message: 'Пользователь не найден' });
    if (results[0].username === req.cookies.username) {
      return res.status(400).json({ message: 'Вы не можете удалить самого себя!' });
    }

    db.query('DELETE FROM users WHERE id = ?', [userId], (err, result) => {
      if (err) return res.status(500).json({ message: 'Ошибка при удалении' });
      res.json({ message: 'Пользователь успешно удален' });
    });
  });
});

// --- СТАТИКА И ЗАПУСК ---
app.use(express.static(path.join(__dirname, 'public')));

app.listen(3000, () => {
  console.log('Сервер запущен на порту 3000');
});