require('dotenv').config();
const express = require('express');
const path = require('path');
const multer = require('multer');
const { Pool } = require('pg');
const fs = require('fs');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// serve uploads and public files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/', express.static(path.join(__dirname, 'public')));

// PostgreSQL pool using env vars
const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

// ensure uploads folder exists
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

// multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    cb(null, name);
  },
});
const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif/;
    const ok = allowed.test(file.mimetype) || allowed.test(path.extname(file.originalname).toLowerCase());
    cb(ok ? null : new Error('Only image files are allowed'), ok);
  },
  limits: { fileSize: 5 * 1024 * 1024 }
});

// API: list movies
app.get('/api/movies', async (req, res) => {
  try {
    const category = req.query.category || null;
    let result;
    if (category) {
      result = await pool.query(
        'SELECT id, name, poster_path, category, created_at FROM movies WHERE category = $1 ORDER BY created_at DESC',
        [category]
      );
    } else {
      result = await pool.query(
        'SELECT id, name, poster_path, category, created_at FROM movies ORDER BY created_at DESC'
      );
    }
    const host = `${req.protocol}://${req.get('host')}`;
    const rows = result.rows.map(r => ({
      ...r,
      poster_url: r.poster_path ? `${host}/uploads/${path.basename(r.poster_path)}` : null
    }));
    res.json({ success: true, movies: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});

// API: add movie
app.post('/api/movies', upload.single('poster'), async (req, res) => {
  try {
    const { name, category } = req.body;

    if (!name || !category) {
      return res.status(400).json({ success: false, error: 'Name and category are required' });
    }

    const posterPath = req.file ? req.file.filename : null;

    const q = `
      INSERT INTO movies (name, poster_path, category)
      VALUES ($1, $2, $3)
      RETURNING id, name, poster_path, category, created_at
    `;
    const values = [name, posterPath, category];

    const result = await pool.query(q, values);
    const row = result.rows[0];

    const host = `${req.protocol}://${req.get('host')}`;
    row.poster_url = row.poster_path
      ? `${host}/uploads/${path.basename(row.poster_path)}`
      : null;

    res.json({ success: true, movie: row });

  } catch (err) {
    console.error('Upload failed:', err);
    res.status(500).json({ success: false, error: err.message || 'Server error' });
  }
});

// API: delete movie
app.delete('/api/movies/:id', async (req, res) => {
  const movieId = req.params.id;

  try {
    // Find movie and get poster path
    const result = await pool.query('SELECT poster_path FROM movies WHERE id = $1', [movieId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Movie not found' });
    }

    const posterPath = result.rows[0].poster_path;

    // Delete movie from DB
    await pool.query('DELETE FROM movies WHERE id = $1', [movieId]);

    // Delete poster from uploads
    if (posterPath) {
      const fullPath = path.join(uploadDir, posterPath);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }

    res.json({ success: true, message: 'Movie deleted successfully' });

  } catch (err) {
    console.error('Delete failed:', err);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
