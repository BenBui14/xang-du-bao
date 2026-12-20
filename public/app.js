const state = {
  user: null,
  authMode: 'login',
  region: 1,
  activeTab: 'overview',
  forecast: null,
  historyRows: [],
  historyRange: '1y',
  billingCycle: 'monthly',
  currentOrderCode: null,
  map: null,
  markersLayer: null,
  mapCenter: { lat: 21.0285, lng: 105.8542 },
  countdownTimer: null
};

const fmtVND = (n) => Math.round(n).toLocaleString('vi-VN') + ' đ';

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ==================== AUTH FLOW ====================
window.switchAuthMode = function (mode) {
  state.authMode = mode;
  document.getElementById('auth-tab-login').classList.toggle('active', mode === 'login');
  document.getElementById('auth-tab-register').classList.toggle('active', mode === 'register');
  document.getElementById('register-name-wrap').classList.toggle('hidden', mode !== 'register');
  document.getElementById('auth-submit-btn').textContent = mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản miễn phí';
  document.getElementById('auth-error').classList.add('hidden');
};

window.handleAuthSubmit = async function (e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-error');
  errEl.classList.add('hidden');

  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const name = document.getElementById('auth-name').value.trim();

  try {
    const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    const body = state.authMode === 'login' ? { email, password } : { email, password, name };
    const { user } = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
    onAuthenticated(user);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
};

window.quickDemoLogin = async function (email, password) {
  const errEl = document.getElementById('auth-error');
  errEl.classList.add('hidden');
  try {
    const { user } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    onAuthenticated(user);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
};

window.handleLogout = async function () {
  await api('/api/auth/logout', { method: 'POST' });
  state.user = null;
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('auth-view').classList.remove('hidden');
};

function updatePlanUI() {
  const isPro = state.user?.plan === 'pro';
  const badge = document.getElementById('user-plan-badge');
  badge.className = `plan-badge ${isPro ? 'pro' : 'free'}`;
  badge.textContent = isPro ? 'Thành viên Pro ★' : 'Gói Miễn phí';
  document.getElementById('user-name-label').textContent = state.user?.name || '';
  document.getElementById('btn-open-upgrade').classList.toggle('hidden', isPro);
  document.getElementById('btn-downgrade-demo').classList.toggle('hidden', !isPro);
}

async function onAuthenticated(user) {
  state.user = user;
  document.getElementById('auth-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  updatePlanUI();
  await Promise.all([
    loadForecast(),
    loadHistory('1y'),
    loadBrands(),
    loadNews(),
    loadAccuracy(),
    loadAlerts()
  ]);
}

// ==================== NAVIGATION & REGION ====================
window.switchTab = function (tab) {
  state.activeTab = tab;
  document.querySelectorAll('.nav-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  ['overview', 'history', 'stations', 'news', 'accuracy', 'tools'].forEach((t) => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
  });
  if (tab === 'stations') {
    initLeafletMapIfNeeded();
    setTimeout(() => state.map && state.map.invalidateSize(), 120);
  }
  if (tab === 'history') renderHistoryChart();
};

window.setRegion = function (r) {
  state.region = r;
  document.getElementById('region-1-btn').classList.toggle('active', r === 1);
  document.getElementById('region-2-btn').classList.toggle('active', r === 2);
  document.querySelectorAll('.region-text').forEach((el) => (el.textContent = 'Vùng ' + r));
  if (state.forecast) {
    renderFuelCards();
    updateCalculator();
  }
  loadBrands();
  renderHistoryChart();
};

// ==================== FORECAST & LIVE MARKET ====================
async function loadForecast() {
  const data = await api('/api/forecast');
  state.forecast = data;
  const m = data.market;
  const syncTime = new Date(m.fetched_at).toLocaleString('vi-VN');
  document.getElementById('last-sync-text').textContent = `Cập nhật: ${syncTime} • ${m.source}`;

  const recBadge = document.getElementById('rec-badge');
  recBadge.textContent = data.recommendation.badge;
  recBadge.className = `badge ${data.recommendation.level === 'warning' ? 'badge-warn' : data.recommendation.level === 'success' ? 'badge-down' : 'badge-neutral'}`;
  document.getElementById('cycle-meta').textContent = `Kỳ điều chỉnh gần nhất: ${data.latestCycleDate}`;
  document.getElementById('rec-headline').textContent = data.recommendation.headline;
  document.getElementById('rec-detail').textContent = data.recommendation.detail;

  document.getElementById('market-drivers-grid').innerHTML = `
    <div class="kpi-tile">
      <div class="kpi-label">Dầu Brent (Live)</div>
      <div class="kpi-value tabular-nums">$${m.brent_usd.toFixed(2)}</div>
      <div style="font-size:12px; font-weight:600; color:${m.brent_change_pct >= 0 ? 'var(--up)' : 'var(--down)'}">
        ${m.brent_change_pct >= 0 ? '▲ +' : '▼ '}${m.brent_change_pct}% (7N)
      </div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">MOPS RON95 (Ước tính)</div>
      <div class="kpi-value tabular-nums">$${m.mops_ron95_usd.toFixed(2)}</div>
      <div style="font-size:12px; color:var(--text-soft);">USD/thùng Singapore</div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">Dầu WTI</div>
      <div class="kpi-value tabular-nums">$${m.wti_usd.toFixed(2)}</div>
      <div style="font-size:12px; color:var(--text-soft);">RBOB: $${m.rbob_usd}</div>
    </div>
    <div class="kpi-tile">
      <div class="kpi-label">Tỷ giá USD/VND</div>
      <div class="kpi-value tabular-nums">${m.usd_vnd.toLocaleString('vi-VN')} đ</div>
      <div style="font-size:12px; font-weight:600; color:var(--warn);">
        ${m.usd_vnd_change_pct >= 0 ? '+' : ''}${m.usd_vnd_change_pct}%
      </div>
    </div>
  `;

  startCountdown(data.nextAdjustmentIso);
  renderFuelCards();
  renderProBreakdown();
  updateCalculator();
}

window.refreshMarketNow = async function () {
  const btn = document.getElementById('btn-refresh-market');
  btn.disabled = true;
  btn.textContent = 'Đang đồng bộ...';
  try {
    await api('/api/market/refresh', { method: 'POST' });
    await loadForecast();
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Cập nhật';
  }
};

function renderFuelCards() {
  const isPro = state.user?.plan === 'pro';
  document.getElementById('precision-label').textContent = isPro
    ? 'Độ chính xác Pro (±55 đ/lít)'
    : 'Chế độ Miễn phí (Biên độ cơ bản ±230 đ/lít)';

  document.getElementById('fuel-cards').innerHTML = state.forecast.items
    .map((item) => {
      const price = state.region === 1 ? item.priceR1 : item.priceR2;
      const deltaStr = `${item.minDelta >= 0 ? '+' : ''}${item.minDelta} ~ ${item.maxDelta >= 0 ? '+' : ''}${item.maxDelta} đ`;
      const trendBadge =
        item.trend === 'up'
          ? '<span class="badge badge-up">▲ Tăng</span>'
          : item.trend === 'down'
            ? '<span class="badge badge-down">▼ Giảm</span>'
            : '<span class="badge badge-neutral">▬ Đi ngang</span>';

      return `
        <button class="fuel-card" onclick="switchTab('history')">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:12px;">
            <div>
              <div style="font-weight:700; font-size:15px;">${item.name}</div>
              <div style="font-size:12px; color:var(--text-soft);">${item.tag}</div>
            </div>
            ${trendBadge}
          </div>
          <div style="display:flex; justify-content:space-between; align-items:baseline; gap:8px; margin-bottom:12px;">
            <div>
              <div style="font-size:12px; color:var(--text-soft);">Giá hiện tại</div>
              <div style="font-size:21px; font-weight:700;" class="tabular-nums">${fmtVND(price)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:12px; color:var(--text-soft);">Dự báo kỳ tới</div>
              <div style="font-size:14px; font-weight:700; color:${item.trend === 'up' ? 'var(--up)' : item.trend === 'down' ? 'var(--down)' : 'var(--text)'};" class="tabular-nums">${deltaStr}</div>
            </div>
          </div>
          <div style="padding-top:10px; border-top:1px solid var(--border); display:flex; justify-content:space-between; font-size:12px; color:var(--text-soft);">
            <span>Độ tin cậy: <strong style="color:var(--text);">${item.confidence}%</strong></span>
            <span>${isPro ? `Điểm ước tính: <strong style="color:var(--primary);">${item.pointEstimate >= 0 ? '+' : ''}${item.pointEstimate} đ</strong>` : '🔒 Mở Pro xem điểm chính xác'}</span>
          </div>
        </button>
      `;
    })
    .join('');
}

function renderProBreakdown() {
  const container = document.getElementById('pro-breakdown-container');
  const pb = state.forecast.proBreakdown;
  if (pb) {
    container.innerHTML = `
      <div class="card" style="border-color:var(--pro-border); background:linear-gradient(180deg, #fffbeb 0%, #ffffff 42%);">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:14px;">
          <div>
            <span class="plan-badge pro" style="margin-bottom:6px;">Phân tích chuyên sâu Pro ★</span>
            <h3 style="margin:0; font-size:15.5px;">Mô hình: ${pb.modelName}</h3>
          </div>
        </div>
        <div class="grid-3">
          <div class="kpi-tile">
            <div class="kpi-label">Tác động từ MOPS & Brent</div>
            <div class="kpi-value tabular-nums" style="color:${pb.mopsImpactVnd >= 0 ? 'var(--up)' : 'var(--down)'}">
              ${pb.mopsImpactVnd >= 0 ? '+' : ''}${pb.mopsImpactVnd} đ/lít
            </div>
          </div>
          <div class="kpi-tile">
            <div class="kpi-label">Tác động từ Tỷ giá USD/VND</div>
            <div class="kpi-value tabular-nums">${pb.fxImpactVnd >= 0 ? '+' : ''}${pb.fxImpactVnd} đ/lít</div>
          </div>
          <div class="kpi-tile">
            <div class="kpi-label">Xác suất Liên Bộ chi Quỹ BOG</div>
            <div class="kpi-value tabular-nums">${pb.bogInterventionProb}%</div>
          </div>
        </div>
        <p style="margin:12px 0 0; font-size:12.5px; color:var(--text-muted);">${pb.taxPolicyNote}</p>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="pro-gate-box">
        <div class="pro-blur-preview">
          <div class="grid-3">
            <div class="kpi-tile"><div class="kpi-label">Tác động MOPS Singapore</div><div class="kpi-value">+410 đ/lít</div></div>
            <div class="kpi-tile"><div class="kpi-label">Tác động Tỷ giá USD/VND</div><div class="kpi-value">+35 đ/lít</div></div>
            <div class="kpi-tile"><div class="kpi-label">Xác suất chi Quỹ BOG</div><div class="kpi-value">14%</div></div>
          </div>
        </div>
        <div class="pro-overlay">
          <span class="plan-badge pro" style="margin-bottom:8px;">Tính năng Pro ★</span>
          <strong style="font-size:15px; margin-bottom:6px;">Mở khóa Dự báo độ chính xác cao (±55 đ/lít) & Phân rã MOPS / Quỹ BOG</strong>
          <span style="font-size:12.5px; color:var(--text-muted); margin-bottom:12px;">Kèm toàn quyền tải bộ dữ liệu lịch sử 10 năm (2016–2026) dạng CSV & JSON.</span>
          <button class="btn btn-pro btn-sm" onclick="openUpgradeModal()">Nâng cấp Pro ngay →</button>
        </div>
      </div>
    `;
  }
}

function startCountdown(targetIso) {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  const target = new Date(targetIso).getTime();
  document.getElementById('next-thu-label').textContent = `15:00 • ${new Date(targetIso).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  const tick = () => {
    const diff = Math.max(0, Math.floor((target - Date.now()) / 1000));
    document.getElementById('cd-d').textContent = String(Math.floor(diff / 86400)).padStart(2, '0');
    document.getElementById('cd-h').textContent = String(Math.floor((diff % 86400) / 3600)).padStart(2, '0');
    document.getElementById('cd-m').textContent = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
    document.getElementById('cd-s').textContent = String(diff % 60).padStart(2, '0');
  };
  tick();
  state.countdownTimer = setInterval(tick, 1000);
}

// ==================== HISTORY CHART & 10-YEAR EXPORT ====================
window.loadHistory = async function (range) {
  try {
    const data = await api(`/api/history?range=${range}`);
    state.historyRange = range;
    state.historyRows = data.rows;
    document.querySelectorAll('#hist-range-group button').forEach((b) => {
      b.classList.toggle('active', b.dataset.range === range);
    });
    document.getElementById('history-subtitle').textContent =
      `Đang hiển thị ${data.count} kỳ điều chỉnh (Tổng kho dữ liệu 10 năm: ${data.totalAvailable10Y} kỳ)`;
    renderHistoryChart();
  } catch (err) {
    if (err.status === 403) {
      openUpgradeModal();
    }
  }
};

window.renderHistoryChart = function () {
  const rows = state.historyRows;
  if (!rows.length) return;
  const fuel = document.getElementById('hist-fuel').value;
  const colKey = `${fuel}_r${state.region}`;

  const W = 760, H = 280, padL = 64, padR = 54, padT = 20, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  const prices = rows.map((r) => r[colKey]);
  const brents = rows.map((r) => r.brent_usd);
  const minP = Math.floor((Math.min(...prices) - 500) / 500) * 500;
  const maxP = Math.ceil((Math.max(...prices) + 500) / 500) * 500;
  const minB = Math.floor(Math.min(...brents) - 5);
  const maxB = Math.ceil(Math.max(...brents) + 5);

  const xFor = (i) => padL + (i / Math.max(1, rows.length - 1)) * plotW;
  const yForP = (v) => padT + (1 - (v - minP) / Math.max(1, maxP - minP)) * plotH;
  const yForB = (v) => padT + (1 - (v - minB) / Math.max(1, maxB - minB)) * plotH;

  let grid = '';
  for (let t = 0; t <= 4; t++) {
    const vp = minP + ((maxP - minP) * t) / 4;
    const vb = minB + ((maxB - minB) * t) / 4;
    const y = yForP(vp);
    grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="3 3"/>`;
    grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="12">${(vp / 1000).toFixed(1)}k</text>`;
    grid += `<text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" fill="#d97706" font-size="12">$${vb.toFixed(0)}</text>`;
  }

  let xLbl = '';
  const step = Math.max(1, Math.floor(rows.length / 7));
  rows.forEach((r, i) => {
    if (i % step === 0 || i === rows.length - 1) {
      xLbl += `<text x="${xFor(i)}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="12">${r.cycle_date.slice(0, 7)}</text>`;
    }
  });

  const vnPts = rows.map((r, i) => `${xFor(i)},${yForP(r[colKey])}`).join(' ');
  const brPts = rows.map((r, i) => `${xFor(i)},${yForB(r.brent_usd)}`).join(' ');

  // Sample hover bands so SVG stays fast even at 400 points
  const hoverStep = Math.max(1, Math.floor(rows.length / 45));
  let hitAreas = '';
  for (let i = 0; i < rows.length; i += hoverStep) {
    const r = rows[i];
    const cx = xFor(i);
    hitAreas += `<rect x="${cx - 9}" y="${padT}" width="18" height="${plotH}" fill="transparent" style="cursor:pointer"
      onmouseenter="showHistTip(event, '${r.cycle_date}', ${r[colKey]}, ${r.brent_usd}, ${r.usd_vnd})"
      onmouseleave="hideHistTip()" />`;
  }

  document.getElementById('history-chart-svg').innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">
      ${grid}
      ${xLbl}
      <polyline fill="none" stroke="#d97706" stroke-width="1.8" stroke-opacity="0.75" points="${brPts}" />
      <polyline fill="none" stroke="#0f766e" stroke-width="2.4" stroke-linejoin="round" points="${vnPts}" />
      ${hitAreas}
    </svg>
  `;
};

window.showHistTip = function (evt, date, price, brent, fx) {
  const tip = document.getElementById('history-tooltip');
  const wrap = tip.parentElement.getBoundingClientRect();
  let left = evt.clientX - wrap.left + 12;
  let top = evt.clientY - wrap.top - 12;
  if (left + 195 > wrap.width) left = Math.max(8, left - 210);
  tip.innerHTML = `
    <div style="font-weight:700; margin-bottom:4px;">Kỳ ${date}</div>
    <div>Giá bán lẻ: <strong>${fmtVND(price)}</strong></div>
    <div>Dầu Brent: <strong>$${brent.toFixed(2)}/thùng</strong></div>
    <div>USD/VND: <strong>${fx.toLocaleString('vi-VN')} đ</strong></div>
  `;
  tip.style.left = left + 'px';
  tip.style.top = Math.max(8, top) + 'px';
  tip.classList.remove('hidden');
};

window.hideHistTip = function () {
  document.getElementById('history-tooltip').classList.add('hidden');
};

window.downloadTenYearData = async function (format) {
  if (state.user?.plan !== 'pro') {
    openUpgradeModal();
    return;
  }
  window.location.href = `/api/export/history?format=${format}`;
};

// ==================== BRANDS & LEAFLET REAL MAP ====================
async function loadBrands() {
  const { brands } = await api('/api/brands');
  const k = state.region === 1 ? 'r1' : 'r2';
  document.getElementById('brands-tbody').innerHTML = brands
    .map(
      (b) => `
      <tr>
        <td><strong>${b.name}</strong><div style="font-size:12px; color:var(--text-soft);">${b.note}</div></td>
        <td class="tabular-nums">${b[k].ron95v ? fmtVND(b[k].ron95v) : '—'}</td>
        <td class="tabular-nums"><strong>${fmtVND(b[k].ron95)}</strong></td>
        <td class="tabular-nums">${fmtVND(b[k].e5)}</td>
        <td class="tabular-nums">${fmtVND(b[k].diesel)}</td>
        <td>${b.perks.join(' • ')}</td>
      </tr>
    `
    )
    .join('');
}

function initLeafletMapIfNeeded() {
  if (state.map) return;
  if (typeof L === 'undefined') {
    document.getElementById('leaflet-map').innerHTML =
      '<div style="padding:20px; color:var(--text-muted);">Không tải được thư viện bản đồ Leaflet.</div>';
    return;
  }
  state.map = L.map('leaflet-map').setView([state.mapCenter.lat, state.mapCenter.lng], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(state.map);
  state.markersLayer = L.layerGroup().addTo(state.map);
  loadStations(state.mapCenter.lat, state.mapCenter.lng);
}

window.selectCityPreset = function () {
  const [lat, lng] = document.getElementById('city-preset').value.split(',').map(Number);
  state.mapCenter = { lat, lng };
  if (state.map) state.map.setView([lat, lng], 14);
  loadStations(lat, lng);
};

window.reloadStationsAtCurrentCenter = function () {
  loadStations(state.mapCenter.lat, state.mapCenter.lng);
};

window.locateUserGPS = function () {
  if (!navigator.geolocation) {
    alert('Trình duyệt không hỗ trợ định vị GPS.');
    return;
  }
  document.getElementById('station-source-label').textContent = 'Đang lấy tọa độ GPS chính xác...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      state.mapCenter = { lat: latitude, lng: longitude };
      if (state.map) state.map.setView([latitude, longitude], 15);
      loadStations(latitude, longitude);
    },
    () => {
      document.getElementById('station-source-label').textContent =
        'Không thể lấy GPS (vui lòng cấp quyền vị trí hoặc chọn thành phố).';
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
};

async function loadStations(lat, lng) {
  const radius = document.getElementById('station-radius').value;
  document.getElementById('station-list').innerHTML = '<div style="padding:14px; color:var(--text-soft);">Đang tìm cây xăng quanh khu vực...</div>';
  const data = await api(`/api/stations?lat=${lat}&lng=${lng}&radius=${radius}`);

  document.getElementById('station-source-label').textContent =
    `Nguồn: ${data.source} • Tìm thấy ${data.stations.length} trạm gần nhất`;

  if (state.markersLayer) {
    state.markersLayer.clearLayers();
    L.circleMarker([lat, lng], {
      radius: 8,
      color: '#0f766e',
      fillColor: '#14b8a6',
      fillOpacity: 0.9
    })
      .bindPopup('<strong>Vị trí tìm kiếm hiện tại</strong>')
      .addTo(state.markersLayer);

    data.stations.forEach((st) => {
      const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lng}`;
      L.marker([st.lat, st.lng])
        .bindPopup(`
          <strong>${st.name}</strong><br/>
          Hãng: ${st.brand}<br/>
          ${st.address}<br/>
          Cách ~${st.distanceKm} km<br/>
          <a href="${mapsUrl}" target="_blank" rel="noopener">Mở chỉ đường Google Maps →</a>
        `)
        .addTo(state.markersLayer);
    });
  }

  document.getElementById('station-list').innerHTML = data.stations
    .map(
      (st) => `
      <button class="station-item" onclick="focusStation(${st.lat}, ${st.lng})">
        <div style="display:flex; justify-content:space-between; gap:8px;">
          <strong style="font-size:13px;">${st.name}</strong>
          <span class="tabular-nums" style="font-weight:700; color:var(--primary); font-size:12.5px;">${st.distanceKm} km</span>
        </div>
        <div style="font-size:12px; color:var(--text-soft); margin-top:3px;">${st.address}</div>
        <div style="font-size:12px; margin-top:4px; display:flex; justify-content:space-between;">
          <span>Hãng: <strong>${st.brand}</strong></span>
          <a href="https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lng}" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:var(--primary); font-weight:600; text-decoration:none;">Chỉ đường ↗</a>
        </div>
      </button>
    `
    )
    .join('');
}

window.focusStation = function (lat, lng) {
  if (state.map) state.map.setView([lat, lng], 16);
};

// ==================== NEWS, ACCURACY, TOOLS ====================
async function loadNews() {
  const { items } = await api('/api/news');
  document.getElementById('news-grid').innerHTML = items
    .map(
      (n) => `
      <article class="card">
        <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:8px;">
          <span class="badge ${n.impact === 'up' ? 'badge-up' : n.impact === 'down' ? 'badge-down' : 'badge-neutral'}">${n.impactLabel}</span>
          <span style="font-size:12px; color:var(--text-soft);">${n.catLabel} • ${n.time}</span>
        </div>
        <h4 style="margin:0 0 8px; font-size:15px;">${n.title}</h4>
        <p style="margin:0 0 10px; font-size:13px; color:var(--text-muted);">${n.summary}</p>
        <div class="kpi-tile" style="font-size:12.5px;"><strong>Tác động:</strong> ${n.impactNote}</div>
      </article>
    `
    )
    .join('');
}

async function loadAccuracy() {
  const data = await api('/api/accuracy');
  document.getElementById('accuracy-kpis').innerHTML = `
    <div class="card"><div class="kpi-label">Độ chính xác xu hướng</div><div class="kpi-value tabular-nums" style="font-size:24px; color:var(--down);">${data.directionAccuracyPct}%</div><div style="font-size:12px; color:var(--text-soft);">Đúng ${data.hits}/${data.total} kỳ</div></div>
    <div class="card"><div class="kpi-label">Sai số trung bình (MAE)</div><div class="kpi-value tabular-nums" style="font-size:24px;">±${data.maeVnd} đ/lít</div><div style="font-size:12px; color:var(--text-soft);">Mô hình chuẩn thị trường</div></div>
    <div class="card"><div class="kpi-label">Chu kỳ đối chiếu</div><div class="kpi-value" style="font-size:18px;">Tự động mỗi Thứ Năm</div><div style="font-size:12px; color:var(--text-soft);">Công khai minh bạch</div></div>
  `;
  document.getElementById('accuracy-tbody').innerHTML = data.log
    .map(
      (r) => `
      <tr>
        <td class="tabular-nums"><strong>${r.date}</strong></td>
        <td class="tabular-nums">${r.predictedDelta >= 0 ? '+' : ''}${r.predictedDelta} đ</td>
        <td class="tabular-nums"><strong>${r.actualDelta >= 0 ? '+' : ''}${r.actualDelta} đ</strong></td>
        <td class="tabular-nums">±${r.absError} đ</td>
        <td><span class="badge ${r.status === 'high' ? 'badge-down' : r.status === 'hit' ? 'badge-warn' : 'badge-neutral'}">${r.status === 'high' ? 'Chính xác cao' : r.status === 'hit' ? 'Đúng xu hướng' : 'Lệch nhẹ'}</span></td>
      </tr>
    `
    )
    .join('');
}

window.updateCalculator = function () {
  if (!state.forecast) return;
  const fuelId = document.getElementById('calc-fuel').value;
  const liters = Math.max(0, Number(document.getElementById('calc-liters').value) || 0);
  const item = state.forecast.items.find((i) => i.id === fuelId) || state.forecast.items[0];
  const pToday = state.region === 1 ? item.priceR1 : item.priceR2;
  const estDelta = item.pointEstimate ?? Math.round((item.minDelta + item.maxDelta) / 2);
  const pNext = pToday + estDelta;
  const diff = (pNext - pToday) * liters;

  document.getElementById('calc-today').textContent = fmtVND(liters * pToday);
  document.getElementById('calc-next').textContent = fmtVND(liters * pNext);
  document.getElementById('calc-diff').textContent =
    diff >= 0
      ? `Đổ trước 15h Thứ Năm giúp tiết kiệm ước tính: ~${fmtVND(diff)}`
      : `Chờ sau 15h Thứ Năm có thể rẻ hơn khoảng: ~${fmtVND(Math.abs(diff))}`;
};

async function loadAlerts() {
  const { alerts } = await api('/api/alerts');
  const el = document.getElementById('saved-alerts-list');
  el.innerHTML = alerts.length
    ? `<strong>Cảnh báo đã lưu (${alerts.length}):</strong><br/>` +
      alerts.map((a) => `• ${a.channel}: ${a.contact} (${a.threshold})`).join('<br/>')
    : 'Bạn chưa đăng ký cảnh báo nào.';
}

window.submitAlertForm = async function (e) {
  e.preventDefault();
  const msg = document.getElementById('alert-form-msg');
  try {
    await api('/api/alerts', {
      method: 'POST',
      body: JSON.stringify({
        channel: document.getElementById('alert-channel').value,
        contact: document.getElementById('alert-contact').value.trim(),
        threshold: document.getElementById('alert-threshold').value
      })
    });
    document.getElementById('alert-contact').value = '';
    msg.className = 'alert-msg alert-success';
    msg.textContent = 'Đã lưu đăng ký cảnh báo vào tài khoản của bạn.';
    msg.classList.remove('hidden');
    loadAlerts();
  } catch (err) {
    msg.className = 'alert-msg alert-error';
    msg.textContent = err.message;
    msg.classList.remove('hidden');
  }
};

// ==================== BILLING / UPGRADE PRO ====================
window.openUpgradeModal = function () {
  document.getElementById('order-payment-box').classList.add('hidden');
  document.getElementById('btn-create-order').classList.remove('hidden');
  document.getElementById('upgrade-modal').classList.remove('hidden');
};

window.closeUpgradeModal = function () {
  document.getElementById('upgrade-modal').classList.add('hidden');
};

window.selectBillingCycle = function (cycle) {
  state.billingCycle = cycle;
  document.getElementById('plan-monthly-btn').classList.toggle('active', cycle === 'monthly');
  document.getElementById('plan-yearly-btn').classList.toggle('active', cycle === 'yearly');
};

window.createProOrder = async function () {
  const { order } = await api('/api/billing/create-order', {
    method: 'POST',
    body: JSON.stringify({ planCycle: state.billingCycle })
  });
  state.currentOrderCode = order.transferCode;
  document.getElementById('order-details').innerHTML = `
    Ngân hàng: <strong>${order.bankName}</strong><br/>
    Số tài khoản: <strong>${order.accountNo}</strong> (${order.accountName})<br/>
    Số tiền: <strong>${fmtVND(order.amountVnd)}</strong><br/>
    Nội dung CK: <strong>${order.transferCode}</strong>
  `;
  document.getElementById('btn-create-order').classList.add('hidden');
  document.getElementById('order-payment-box').classList.remove('hidden');
};

window.confirmDemoPayment = async function () {
  const res = await api('/api/billing/confirm-demo', {
    method: 'POST',
    body: JSON.stringify({ transferCode: state.currentOrderCode, planCycle: state.billingCycle })
  });
  state.user.plan = res.plan;
  updatePlanUI();
  closeUpgradeModal();
  await loadForecast();
  await loadHistory(state.historyRange);
};

window.downgradeToFreeDemo = async function () {
  await api('/api/billing/downgrade-demo', { method: 'POST' });
  state.user.plan = 'free';
  updatePlanUI();
  await loadForecast();
  await loadHistory('1y');
};

// ==================== BOOTSTRAP ====================
(async function init() {
  try {
    const { user } = await api('/api/auth/me');
    if (user) {
      await onAuthenticated(user);
    }
  } catch {
    // Stay on auth view
  }
})();
