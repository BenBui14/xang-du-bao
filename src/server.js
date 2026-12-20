import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDatabase, hashPassword, verifyPassword } from './db.js';
import {
  refreshMarketSnapshot,
  getLatestMarketSnapshot,
  buildForecastResponse,
  startMarketScheduler
} from './marketService.js';
import { findNearbyStations } from './stationService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const SESSION_COOKIE = 'xdb_session';

initDatabase();
startMarketScheduler();

const app = express();
app.use(express.json());
app.use(cookieParser());

// --- AUTH HELPERS ---
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 86400 * 1000);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(token, userId, expires.toISOString(), now.toISOString());
  return { token, expires };
}

function getUserFromRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.plan, u.plan_expires_at, u.created_at, s.expires_at as session_expires
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);

  if (!row) return null;
  if (new Date(row.session_expires) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  // Check if Pro plan expired
  let effectivePlan = row.plan;
  if (effectivePlan === 'pro' && row.plan_expires_at && new Date(row.plan_expires_at) < new Date()) {
    effectivePlan = 'free';
    db.prepare("UPDATE users SET plan = 'free' WHERE id = ?").run(row.id);
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    plan: effectivePlan,
    planExpiresAt: row.plan_expires_at,
    createdAt: row.created_at
  };
}

function requireAuth(req, res, next) {
  const user = getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Vui lòng đăng nhập để sử dụng XăngDựBáo.' });
  }
  req.user = user;
  next();
}

function setSessionCookie(res, token, expires) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    expires,
    path: '/'
  });
}

// --- PUBLIC AUTH ENDPOINTS ---
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.get('/api/auth/me', (req, res) => {
  const user = getUserFromRequest(req);
  res.json({ user });
});

app.post('/api/auth/register', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');

  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email không hợp lệ.' });
  }
  if (!name || name.length < 2) {
    return res.status(400).json({ error: 'Vui lòng nhập họ tên (tối thiểu 2 ký tự).' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Mật khẩu cần tối thiểu 6 ký tự.' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    return res.status(409).json({ error: 'Email này đã được đăng ký. Vui lòng đăng nhập.' });
  }

  const { salt, hash } = hashPassword(password);
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO users (email, name, password_hash, salt, plan, created_at)
    VALUES (?, ?, ?, ?, 'free', ?)
  `).run(email, name, hash, salt, now);

  const userId = Number(result.lastInsertRowid);
  const { token, expires } = createSession(userId);
  setSessionCookie(res, token, expires);

  res.status(201).json({
    user: { id: userId, email, name, plan: 'free', planExpiresAt: null, createdAt: now }
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(password, user.salt, user.password_hash)) {
    return res.status(401).json({ error: 'Email hoặc mật khẩu không đúng.' });
  }

  const { token, expires } = createSession(user.id);
  setSessionCookie(res, token, expires);

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      plan: user.plan,
      planExpiresAt: user.plan_expires_at,
      createdAt: user.created_at
    }
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

// --- PROTECTED APP ENDPOINTS (REQUIRE LOGIN) ---
app.get('/api/forecast', requireAuth, async (req, res) => {
  try {
    let snapshot = getLatestMarketSnapshot();
    if (!snapshot) {
      snapshot = await refreshMarketSnapshot();
    }
    const latestCycle = db.prepare('SELECT * FROM fuel_history ORDER BY cycle_date DESC LIMIT 1').get();
    const isPro = req.user.plan === 'pro';
    const data = buildForecastResponse(snapshot, latestCycle, isPro);
    res.json({ ...data, userPlan: req.user.plan });
  } catch (err) {
    res.status(500).json({ error: 'Không thể tải dữ liệu dự báo: ' + err.message });
  }
});

app.post('/api/market/refresh', requireAuth, async (_req, res) => {
  try {
    const snapshot = await refreshMarketSnapshot();
    res.json({ ok: true, snapshot });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/history', requireAuth, (req, res) => {
  const range = String(req.query.range || '1y');
  const isPro = req.user.plan === 'pro';

  if ((range === '3y' || range === '10y') && !isPro) {
    return res.status(403).json({
      error: 'Lịch sử 3 năm & 10 năm chỉ dành cho tài khoản Pro.',
      upgradeRequired: true
    });
  }

  const limitMap = { '6m': 26, '1y': 52, '3y': 156, '10y': 500 };
  const limit = limitMap[range] || 52;

  const rows = db.prepare(`
    SELECT * FROM (
      SELECT * FROM fuel_history ORDER BY cycle_date DESC LIMIT ?
    ) ORDER BY cycle_date ASC
  `).all(limit);

  const totalCount = db.prepare('SELECT COUNT(*) as cnt FROM fuel_history').get().cnt;
  res.json({ range, count: rows.length, totalAvailable10Y: totalCount, rows });
});

app.get('/api/accuracy', requireAuth, (_req, res) => {
  const recent = db.prepare(`
    SELECT cycle_date, ron95_r1, predicted_ron95_delta, actual_ron95_delta
    FROM fuel_history
    ORDER BY cycle_date DESC
    LIMIT 12
  `).all();

  let directionHits = 0;
  let totalAbsErr = 0;
  const log = recent.map((r) => {
    const err = Math.abs(r.predicted_ron95_delta - r.actual_ron95_delta);
    totalAbsErr += err;
    const sameSign = (r.predicted_ron95_delta >= 0 && r.actual_ron95_delta >= 0) ||
                     (r.predicted_ron95_delta < 0 && r.actual_ron95_delta < 0);
    if (sameSign) directionHits++;
    return {
      date: r.cycle_date,
      predictedDelta: r.predicted_ron95_delta,
      actualDelta: r.actual_ron95_delta,
      absError: err,
      status: err <= 50 ? 'high' : sameSign ? 'hit' : 'miss'
    };
  });

  res.json({
    directionAccuracyPct: Number(((directionHits / Math.max(1, recent.length)) * 100).toFixed(1)),
    hits: directionHits,
    total: recent.length,
    maeVnd: Math.round(totalAbsErr / Math.max(1, recent.length)),
    log
  });
});

// --- PRO-ONLY 10-YEAR DATA EXPORT ---
app.get('/api/export/history', requireAuth, (req, res) => {
  if (req.user.plan !== 'pro') {
    return res.status(403).json({
      error: 'Tính năng tải bộ dữ liệu lịch sử 10 năm (2016–2026) yêu cầu gói Pro.',
      upgradeRequired: true
    });
  }

  const format = String(req.query.format || 'csv').toLowerCase();
  const rows = db.prepare('SELECT * FROM fuel_history ORDER BY cycle_date ASC').all();

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="xangdubao_lich_su_10_nam_2016_2026.json"');
    return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), totalCycles: rows.length, rows }, null, 2));
  }

  const header = [
    'cycle_date', 'ron95_vung1_vnd', 'ron95_vung2_vnd',
    'e5ron92_vung1_vnd', 'e5ron92_vung2_vnd',
    'diesel_vung1_vnd', 'diesel_vung2_vnd',
    'brent_usd_bbl', 'usd_vnd', 'bog_fund_vnd',
    'predicted_ron95_delta', 'actual_ron95_delta'
  ].join(',');

  const lines = rows.map((r) => [
    r.cycle_date, r.ron95_r1, r.ron95_r2,
    r.e5ron92_r1, r.e5ron92_r2,
    r.diesel_r1, r.diesel_r2,
    r.brent_usd, r.usd_vnd, r.bog_fund,
    r.predicted_ron95_delta, r.actual_ron95_delta
  ].join(','));

  const csv = '\uFEFF' + [header, ...lines].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="xangdubao_lich_su_10_nam_2016_2026.csv"');
  res.send(csv);
});

// --- BRAND COMPARISON ---
app.get('/api/brands', requireAuth, (_req, res) => {
  const latest = db.prepare('SELECT * FROM fuel_history ORDER BY cycle_date DESC LIMIT 1').get();
  const brands = [
    {
      name: 'Petrolimex',
      note: 'Mạng lưới lớn nhất (~2.700 trạm)',
      r1: { ron95v: latest.ron95_r1 + 510, ron95: latest.ron95_r1, e5: latest.e5ron92_r1, diesel: latest.diesel_r1 },
      r2: { ron95v: latest.ron95_r2 + 520, ron95: latest.ron95_r2, e5: latest.e5ron92_r2, diesel: latest.diesel_r2 },
      perks: ['Hóa đơn điện tử tức thì', 'QR / Apple Pay', 'Có RON 95-V']
    },
    {
      name: 'PVOIL',
      note: 'Mạnh về khách doanh nghiệp & đội xe',
      r1: { ron95v: null, ron95: latest.ron95_r1, e5: latest.e5ron92_r1, diesel: latest.diesel_r1 },
      r2: { ron95v: null, ron95: latest.ron95_r2, e5: latest.e5ron92_r2, diesel: latest.diesel_r2 },
      perks: ['PVOIL Easy', 'Thanh toán không tiếp xúc']
    },
    {
      name: 'Saigon Petro',
      note: 'Phổ biến tại TP.HCM & khu vực phía Nam',
      r1: { ron95v: null, ron95: latest.ron95_r1 - 30, e5: latest.e5ron92_r1 - 30, diesel: latest.diesel_r1 - 20 },
      r2: { ron95v: null, ron95: latest.ron95_r2 - 30, e5: latest.e5ron92_r2 - 30, diesel: latest.diesel_r2 - 20 },
      perks: ['Giá mềm hơn 20–30 đ/lít', 'Nhiều trạm khu vực miền Nam']
    },
    {
      name: 'Mipec',
      note: 'Phổ biến tại Hà Nội & miền Bắc',
      r1: { ron95v: null, ron95: latest.ron95_r1, e5: latest.e5ron92_r1, diesel: latest.diesel_r1 },
      r2: { ron95v: null, ron95: latest.ron95_r2, e5: latest.e5ron92_r2, diesel: latest.diesel_r2 },
      perks: ['Đo lường chuẩn xác', 'Mở 24/7 tại các trục lớn']
    }
  ];
  res.json({ cycleDate: latest.cycle_date, brands });
});

// --- REAL GAS STATIONS BY GPS ---
app.get('/api/stations', requireAuth, async (req, res) => {
  const lat = Number(req.query.lat) || 21.0285;
  const lng = Number(req.query.lng) || 105.8542;
  const radius = Number(req.query.radius) || 3500;
  try {
    const result = await findNearbyStations(lat, lng, radius);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Không thể tải vị trí cây xăng: ' + err.message });
  }
});

// --- NEWS ---
app.get('/api/news', requireAuth, (_req, res) => {
  res.json({
    items: [
      {
        id: 'n1', cat: 'world', catLabel: 'Dầu thế giới', time: '2 giờ trước', source: 'EIA / Reuters',
        impact: 'up', impactLabel: 'Tác động: Tăng giá ▲',
        title: 'Tồn kho dầu thô Mỹ giảm mạnh hơn dự báo, dầu Brent giữ vững trên mốc $76/thùng',
        summary: 'Báo cáo tồn kho thương mại Mỹ giảm 4,2 triệu thùng kéo giá xăng thành phẩm Singapore (MOPS) đi lên trong 3 phiên liên tiếp.',
        impactNote: 'Tạo áp lực tăng trực tiếp lên giá cơ sở xăng dầu trong nước kỳ điều chỉnh tới.'
      },
      {
        id: 'n2', cat: 'policy', catLabel: 'Chính sách & Quỹ', time: '5 giờ trước', source: 'Bộ Công Thương',
        impact: 'neutral', impactLabel: 'Tác động: Trung lập ▬',
        title: 'Liên Bộ duy trì định hướng hạn chế can thiệp Quỹ Bình ổn giá khi biến động dưới 600 đ/lít',
        summary: 'Giá bán lẻ trong nước tiếp tục bám sát diễn biến thị trường xăng dầu thành phẩm Singapore và tỷ giá ngoại tệ.',
        impactNote: 'Giúp mô hình dự báo Pro đạt độ chính xác cao do ít biến số hành chính bất ngờ.'
      },
      {
        id: 'n3', cat: 'vn', catLabel: 'Trong nước', time: 'Hôm qua', source: 'Thị trường ngoại hối',
        impact: 'up', impactLabel: 'Tác động: Tăng nhẹ ▲',
        title: 'Tỷ giá USD/VND giao dịch quanh 25.440 đ, làm tăng nhẹ chi phí nhập khẩu',
        summary: 'Mỗi 100 đồng tăng của tỷ giá USD/VND thường cộng thêm khoảng 40–50 đ/lít vào giá cơ sở xăng bán lẻ.',
        impactNote: 'Đóng góp khoảng +30 đến +50 đ/lít vào dự báo tăng kỳ này.'
      },
      {
        id: 'n4', cat: 'world', catLabel: 'Dầu thế giới', time: '2 ngày trước', source: 'OPEC+ Watch',
        impact: 'down', impactLabel: 'Tác động: Kìm đà tăng ▼',
        title: 'Nguồn cung dầu ngoài OPEC+ tiếp tục mở rộng, kìm hãm đà tăng nóng của dầu Diesel',
        summary: 'Sản lượng khai thác ổn định tại châu Mỹ giúp biên lợi nhuận lọc dầu Diesel hạ nhiệt so với xăng RON 95.',
        impactNote: 'Dầu Diesel 0.05S kỳ tới dự kiến chỉ đi ngang hoặc giảm nhẹ.'
      }
    ]
  });
});

// --- BILLING & PRO UPGRADE ---
app.post('/api/billing/create-order', requireAuth, (req, res) => {
  const cycle = req.body?.planCycle === 'yearly' ? 'yearly' : 'monthly';
  const amount = cycle === 'yearly' ? 890000 : 99000;
  const code = `XDB${req.user.id}${Math.floor(1000 + Math.random() * 9000)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO payment_orders (user_id, plan_cycle, amount_vnd, transfer_code, status, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?)
  `).run(req.user.id, cycle, amount, code, now);

  res.json({
    order: {
      planCycle: cycle,
      amountVnd: amount,
      transferCode: code,
      bankName: 'MB Bank (VietQR)',
      accountNo: '090123456789',
      accountName: 'XANGDUBAO VN'
    }
  });
});

app.post('/api/billing/confirm-demo', requireAuth, (req, res) => {
  const transferCode = String(req.body?.transferCode || '').trim();
  const cycle = req.body?.planCycle === 'yearly' ? 'yearly' : 'monthly';
  const days = cycle === 'yearly' ? 365 : 30;
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
  const now = new Date().toISOString();

  if (transferCode) {
    db.prepare("UPDATE payment_orders SET status = 'paid', paid_at = ? WHERE transfer_code = ? AND user_id = ?")
      .run(now, transferCode, req.user.id);
  }
  db.prepare("UPDATE users SET plan = 'pro', plan_expires_at = ? WHERE id = ?")
    .run(expiresAt, req.user.id);

  res.json({ ok: true, plan: 'pro', planExpiresAt: expiresAt });
});

app.post('/api/billing/downgrade-demo', requireAuth, (req, res) => {
  db.prepare("UPDATE users SET plan = 'free', plan_expires_at = NULL WHERE id = ?").run(req.user.id);
  res.json({ ok: true, plan: 'free' });
});

// --- ALERT SUBSCRIPTIONS ---
app.get('/api/alerts', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT id, channel, contact, threshold, created_at FROM alert_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(req.user.id);
  res.json({ alerts: rows });
});

app.post('/api/alerts', requireAuth, (req, res) => {
  const channel = String(req.body?.channel || 'telegram');
  const contact = String(req.body?.contact || '').trim();
  const threshold = String(req.body?.threshold || 'Tăng từ +300 đ/lít trở lên');
  if (!contact) return res.status(400).json({ error: 'Vui lòng nhập thông tin liên hệ.' });

  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO alert_subscriptions (user_id, channel, contact, threshold, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.user.id, channel, contact, threshold, now);

  res.status(201).json({
    alert: { id: Number(result.lastInsertRowid), channel, contact, threshold, created_at: now }
  });
});

// --- STATIC FRONTEND ---
app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[XangDuBao] Server running at http://localhost:${PORT}`);
});
