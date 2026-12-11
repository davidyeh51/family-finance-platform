// =====================================================================
// 大衛家庭理財管理平台｜前端核心邏輯 (Zero-Build Vanilla JS)
// 安全架構：僅含公開 Supabase anon key 與 Google Client ID；
// 所有財務資料於 Google 登入驗證家庭白名單後，透過 SECURITY DEFINER RPC 載入。
// =====================================================================

const SUPABASE_URL = "https://cowljafosekwvxithwjd.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNvd2xqYWZvc2Vrd3Z4aXRod2pkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NTYzODcsImV4cCI6MjA5NDIzMjM4N30.c8YXP7EXDeTOw-mJEmnYZ_DJeZv6Qt6HVDzEf8J2K_I";
const GOOGLE_CLIENT_ID = "383996846126-nnif0oek12u5iat0j61tst9hfsulv2t4.apps.googleusercontent.com";

const FX_RATES = {
  TWD: 1, USD: 32.5, JPY: 0.215, EUR: 35.0, HKD: 4.15,
  CNY: 4.5, SGD: 24.0, THB: 0.95, KRW: 0.024, GBP: 41.0, AUD: 21.0
};

const PALETTE = [
  "#051C2C", "#0066CC", "#0D9488", "#D97706", "#4F46E5",
  "#0284C7", "#64748B", "#059669", "#7C3AED", "#E11D48",
  "#2563EB", "#475569"
];

const DOW_LABELS = ["", "週一", "週二", "週三", "週四", "週五", "週六", "週日"];

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: "family-finance-platform-auth"
  }
});

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtNum = (n) => Math.round(Number(n) || 0).toLocaleString("zh-TW");
const fmtNT = (n) => "NT$ " + fmtNum(n);
const fmtPct = (v) => (Number(v) || 0).toFixed(1) + "%";

const state = {
  nonce: "",
  member: null,
  meta: null,
  filters: null,
  lastSync: null,
  syncLogs: [],
  settings: {
    google_sheet_id: "1vcpGonC8ox4rfFGc-EqBmpCOHGEDwPAJRotWNqDy7gc",
    google_sheet_name: "AndroMoney",
    google_drive_folder_id: "1nJUjB_vXZI30omLHTRaG75YnRUi5Ghga",
    google_drive_folder_label: "A4.2.1.2 預算控制"
  },
  sheetIframeLoadedId: "",
  notes: [],
  members: [],
  analytics: null,
  activeTab: "executive",
  timeSubchart: "yearly",
  charts: {},
  search: {
    query: "",
    type: "ALL",
    start: "",
    end: "",
    category: "",
    account: "",
    project: "",
    page: 0,
    limit: 50,
    total: 0,
    lastRows: []
  }
};

// ==================== AUTH & BOOTSTRAP ====================
function showLoginError(msg) {
  const el = $("login-error");
  el.textContent = msg || "";
  el.hidden = !msg;
}

function setLoginLoading(on) {
  $("login-loading").hidden = !on;
}

async function generateNoncePair() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const raw = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { raw, hashed };
}

async function initGoogleSignIn(attempt = 0) {
  const box = $("google-signin-container");
  if (!window.google?.accounts?.id) {
    if (attempt < 40) return setTimeout(() => initGoogleSignIn(attempt + 1), 200);
    $("google-fallback-btn").hidden = false;
    return;
  }
  $("google-fallback-btn").hidden = true;
  const pair = await generateNoncePair();
  state.nonce = pair.raw;

  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredential,
    nonce: pair.hashed,
    use_fedcm_for_prompt: true
  });
  box.innerHTML = "";
  google.accounts.id.renderButton(box, {
    theme: "outline",
    size: "large",
    text: "signin_with",
    width: 320,
    locale: "zh_TW"
  });
}

async function handleGoogleCredential(resp) {
  showLoginError("");
  if (!resp?.credential) return showLoginError("未取得 Google 登入憑證，請再試一次。");
  setLoginLoading(true);
  const { error } = await sb.auth.signInWithIdToken({
    provider: "google",
    token: resp.credential,
    nonce: state.nonce
  });
  if (error) {
    setLoginLoading(false);
    showLoginError("Google 身分驗證失敗：" + error.message);
    return initGoogleSignIn();
  }
  await bootstrapApp();
}

function showGate(errMsg = "") {
  setLoginLoading(false);
  $("app-shell").hidden = true;
  $("login-gate").hidden = false;
  if (errMsg) showLoginError(errMsg);
  initGoogleSignIn();
}

async function bootstrapApp() {
  setLoginLoading(true);
  const { data, error } = await sb.rpc("fin_bootstrap");
  if (error) {
    const m = error.message || "";
    await sb.auth.signOut().catch(() => {});
    if (m.includes("not_whitelisted")) {
      return showGate("此 Google 帳號尚未加入家庭成員名單，請聯絡管理者 David 新增權限。");
    }
    if (m.includes("account_disabled")) {
      return showGate("此帳號已被管理者停用，請聯絡管理者。");
    }
    return showGate("登入驗證失敗：" + m);
  }

  state.member = data.member;
  state.meta = data.meta;
  state.filters = data.filters;
  state.lastSync = data.last_sync;
  state.syncLogs = data.sync_logs || [];
  if (data.settings) {
    state.settings = { ...state.settings, ...data.settings };
  }
  state.notes = data.notes || [];
  state.members = data.members || [];

  setLoginLoading(false);
  $("login-gate").hidden = true;
  $("app-shell").hidden = false;

  // Populate user info
  $("user-label").textContent = state.member.label || state.member.email;
  const roleEl = $("user-role-badge");
  if (state.member.role === "admin") {
    roleEl.textContent = "管理者";
    roleEl.classList.add("admin");
    $("nav-admin").hidden = false;
  } else {
    roleEl.textContent = "家庭成員";
    roleEl.classList.remove("admin");
    $("nav-admin").hidden = true;
  }

  $("data-freshness").textContent =
    `AndroMoney 雲端資料庫 · ${fmtNum(state.meta.total_rows)} 筆 (${state.meta.min_date || "—"} ~ ${state.meta.max_date || "—"})`;

  populateFilterSelects();
  renderNotes();
  renderSheetWorkbench();
  if (state.member.role === "admin") renderAdminPanel();

  // Default period: 2026 今年
  applyQuickRange("2026", true);
}

// ==================== FILTERS & DATA FETCH ====================
function populateFilterSelects() {
  const fill = (id, items, defaultLabel) => {
    const sel = $(id);
    sel.innerHTML = `<option value="">${defaultLabel}</option>` +
      (items || []).map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  };
  fill("f-project", state.filters.projects, "全部專案");
  fill("f-category", state.filters.categories, "全部分類");
  fill("f-account", state.filters.accounts, "全部帳戶");

  fill("s-project", state.filters.projects, "全部專案");
  fill("s-category", state.filters.categories, "全部分類");
  fill("s-account", state.filters.accounts, "全部帳戶");
}

function applyQuickRange(range, autoLoad = true) {
  const maxD = state.meta?.max_date || "2026-12-10";
  const minD = state.meta?.min_date || "2016-01-01";
  const endObj = new Date(maxD + "T00:00:00");
  let start = minD;
  let end = maxD;

  if (range === "2026") {
    start = "2026-01-01";
    end = maxD;
  } else if (range === "2025") {
    start = "2025-01-01";
    end = "2025-12-31";
  } else if (range === "12m") {
    const d = new Date(endObj);
    d.setFullYear(d.getFullYear() - 1);
    start = d.toISOString().slice(0, 10);
  } else if (range === "90d") {
    const d = new Date(endObj);
    d.setDate(d.getDate() - 89);
    start = d.toISOString().slice(0, 10);
  } else if (range === "30d") {
    const d = new Date(endObj);
    d.setDate(d.getDate() - 29);
    start = d.toISOString().slice(0, 10);
  } else {
    start = minD;
    end = maxD;
  }

  $("f-start").value = start;
  $("f-end").value = end;

  document.querySelectorAll("#quick-periods .pill-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.range === range);
  });

  if (autoLoad) loadAnalytics();
}

async function loadAnalytics() {
  $("loading-bar").hidden = false;
  const params = {
    p_start_date: $("f-start").value || null,
    p_end_date: $("f-end").value || null,
    p_project: $("f-project").value || null,
    p_category: $("f-category").value || null,
    p_account: $("f-account").value || null
  };

  const { data, error } = await sb.rpc("fin_analytics", params);
  $("loading-bar").hidden = true;
  if (error) {
    alert("載入財務分析失敗：" + error.message);
    return;
  }
  state.analytics = data;
  renderAllAnalytics();
}

// ==================== CHART HELPER ====================
function upsertChart(canvasId, config) {
  if (state.charts[canvasId]) {
    state.charts[canvasId].destroy();
  }
  const ctx = $(canvasId)?.getContext("2d");
  if (!ctx) return;
  state.charts[canvasId] = new Chart(ctx, config);
}

// ==================== RENDER ALL ANALYTICS ====================
function renderAllAnalytics() {
  const a = state.analytics;
  if (!a) return;
  renderExecutiveTab(a);
  renderTimeTab(a);
  renderCategoryTab(a);
  renderAccountTab(a);
}

// ---------- TAB 1: EXECUTIVE SUMMARY (McKinsey Pyramid + SCQA) ----------
function renderExecutiveTab(a) {
  const k = a.kpi;
  const totalExp = Number(k.total_expense) || 0;
  const totalInc = Number(k.total_income) || 0;
  const net = Number(k.net_cashflow) || 0;
  const days = Math.max(Number(k.days_span) || 1, 1);
  const months = Math.max(days / 30.4375, 1);
  const dailyAvg = totalExp / days;
  const monthlyAvg = totalExp / months;
  const savingsRate = totalInc > 0 ? (net / totalInc) * 100 : null;

  const topCat = a.categories[0];
  const top3CatSum = a.categories.slice(0, 3).reduce((s, x) => s + Number(x.expense || 0), 0);
  const top3CatPct = totalExp > 0 ? (top3CatSum / totalExp) * 100 : 0;

  const topAcct = a.accounts[0];
  const top3AcctSum = a.accounts.slice(0, 3).reduce((s, x) => s + Number(x.expense || 0), 0);
  const top3AcctPct = totalExp > 0 ? (top3AcctSum / totalExp) * 100 : 0;

  // Dynamic McKinsey Action Title
  const netPhrase = net >= 0
    ? `淨現金流結餘 ${fmtNT(net)}${savingsRate !== null ? `（儲蓄率 ${fmtPct(savingsRate)}）` : ""}`
    : `現金流淨流出 ${fmtNT(Math.abs(net))}`;

  $("exec-action-title").textContent =
    `${k.start_date} 至 ${k.end_date} 總支出 ${fmtNT(totalExp)}，${netPhrase}；前三大類別高度集中佔總花費 ${fmtPct(top3CatPct)}`;

  $("exec-action-sub").textContent =
    `共計 ${fmtNum(k.expense_count)} 筆支出紀錄（平均單筆 ${fmtNT(k.avg_ticket)}），第一大支出類別為「${topCat ? topCat.name : "—"}」，第一大支付帳戶為「${topAcct ? topAcct.name : "—"}」。`;

  // KPIs
  $("kpi-expense").textContent = fmtNT(totalExp);
  $("kpi-expense-meta").textContent = `${fmtNum(k.expense_count)} 筆支出 · 平均單筆 ${fmtNT(k.avg_ticket)}`;

  $("kpi-income").textContent = fmtNT(totalInc);
  $("kpi-income-meta").textContent = `${fmtNum(k.income_count)} 筆收入紀錄`;

  const netEl = $("kpi-net");
  netEl.textContent = (net >= 0 ? "+" : "-") + fmtNT(Math.abs(net));
  netEl.className = "kpi-value " + (net >= 0 ? "positive" : "negative");
  $("kpi-net-meta").textContent = savingsRate !== null ? `儲蓄率 ${fmtPct(savingsRate)}` : "本區間無收入基數";

  $("kpi-burn").textContent = fmtNT(dailyAvg) + " / 日";
  $("kpi-burn-meta").textContent = `換算月均 ${fmtNT(monthlyAvg)} · 活躍消費 ${fmtNum(k.active_days)} 天`;

  // SCQA Knowledge Extraction
  const topDriver = a.top_expenses[0];
  const scqa = [
    {
      cls: "",
      letter: "S · SITUATION（現況盤點）",
      title: `區間 ${days} 天，月均支出 ${fmtNT(monthlyAvg)}`,
      body: `家庭與個人於 ${k.start_date}～${k.end_date} 累計支出 ${fmtNT(totalExp)}、收入 ${fmtNT(totalInc)}，日均花費 ${fmtNT(dailyAvg)}，涵蓋 ${a.categories.length} 個消費類別與 ${a.accounts.length} 個資金帳戶。`
    },
    {
      cls: "c-card",
      letter: "C · COMPLICATION（結構張力）",
      title: `80/20 高度集中：Top 3 類別佔 ${fmtPct(top3CatPct)}`,
      body: `前三大類別（${a.categories.slice(0, 3).map((x) => x.name).join("、") || "—"}）合計支出 ${fmtNT(top3CatSum)}；資金流向集中於前三大帳戶（${a.accounts.slice(0, 3).map((x) => x.name).join("、") || "—"}），佔 ${fmtPct(top3AcctPct)}。`
    },
    {
      cls: "q-card",
      letter: "Q · QUESTION（關鍵決策提問）",
      title: "如何針對核心支出與異常大額項目建立護欄？",
      body: topDriver
        ? `本期最大單筆支出為 ${topDriver.tx_date}「${topDriver.category} / ${topDriver.subcategory}」${fmtNT(topDriver.amount_twd)}（${topDriver.pay_account}）。應區分「一次性資本/大額支出」與「經常性生活花費」以精準控管月度基準線。`
        : "目前篩選條件下無大額支出紀錄。"
    },
    {
      cls: "a-card",
      letter: "A · ANSWER（麥肯錫行動建議）",
      title: "三軌並進：預算上限 × 帳戶整併 × 月度覆盤",
      body: `1) 優先為「${topCat ? topCat.name : "核心類別"}」設定月度天花板；2) 檢視「呼宅生活 / 個人 / 大衛工作」專案歸屬，避免公私混帳；3) 每月匯出 AndroMoney CSV 同步並於右側記錄家庭共識。`
    }
  ];

  $("scqa-grid").innerHTML = scqa.map((item) => `
    <div class="scqa-card ${item.cls}">
      <div class="scqa-letter">${esc(item.letter)}</div>
      <div class="scqa-title">${esc(item.title)}</div>
      <div class="scqa-body">${esc(item.body)}</div>
    </div>
  `).join("");

  // Chart 1: Executive Yearly Cashflow
  upsertChart("chart-exec-yearly", {
    type: "bar",
    data: {
      labels: a.yearly.map((x) => x.period),
      datasets: [
        { label: "年度支出", data: a.yearly.map((x) => x.expense), backgroundColor: "#051C2C", borderRadius: 4 },
        { label: "年度收入", data: a.yearly.map((x) => x.income), backgroundColor: "#0D9488", borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "top" } },
      scales: { y: { ticks: { callback: (v) => fmtNum(v) } } }
    }
  });

  // Chart 2: Executive Top 8 Categories
  const top8 = a.categories.filter((c) => Number(c.expense) > 0).slice(0, 8);
  upsertChart("chart-exec-cat", {
    type: "doughnut",
    data: {
      labels: top8.map((x) => x.name),
      datasets: [{ data: top8.map((x) => x.expense), backgroundColor: PALETTE, borderWidth: 1 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } } },
      onClick: (_, els) => {
        if (els.length > 0) {
          const cat = top8[els[0].index]?.name;
          if (cat) drillToSearch({ category: cat });
        }
      }
    }
  });

  // Top 10 Expenses Table
  $("exec-top-expenses").innerHTML = a.top_expenses.slice(0, 10).map((r) => `
    <tr>
      <td style="white-space:nowrap">${esc(r.tx_date)}</td>
      <td><strong>${esc(r.category)}</strong><br><span style="color:#64748B;font-size:11px">${esc(r.subcategory)}</span></td>
      <td>${esc(r.pay_account)}</td>
      <td class="note-cell">${esc([r.merchant, r.note].filter(Boolean).join(" · ").slice(0, 75))}</td>
      <td class="num"><strong>${fmtNT(r.amount_twd)}</strong></td>
    </tr>
  `).join("") || `<tr><td colspan="5" style="text-align:center;color:#94A3B8">無支出資料</td></tr>`;
}

// ---------- TAB 2: TIME DIMENSIONS (Daily / Weekly / Monthly / Yearly) ----------
function renderTimeTab(a) {
  const k = a.kpi;
  const totalExp = Number(k.total_expense) || 0;
  const days = Math.max(Number(k.days_span) || 1, 1);
  const dailyAvg = totalExp / days;
  const weeklyAvg = a.weekly.length ? a.weekly.reduce((s, x) => s + Number(x.expense), 0) / a.weekly.length : 0;
  const monthlyAvg = a.monthly.length ? a.monthly.reduce((s, x) => s + Number(x.expense), 0) / a.monthly.length : 0;

  const peakDow = [...(a.weekday || [])].sort((x, y) => Number(y.expense) - Number(x.expense))[0];

  $("t-kpi-daily").textContent = fmtNT(dailyAvg);
  $("t-kpi-daily-sub").textContent = `消費日均：${fmtNT(k.active_days ? totalExp / k.active_days : 0)}`;

  $("t-kpi-weekly").textContent = fmtNT(weeklyAvg);
  $("t-kpi-weekly-sub").textContent = `涵蓋近 ${a.weekly.length} 週資料`;

  $("t-kpi-monthly").textContent = fmtNT(monthlyAvg);
  $("t-kpi-monthly-sub").textContent = `涵蓋近 ${a.monthly.length} 個月資料`;

  $("t-kpi-peak-dow").textContent = peakDow ? DOW_LABELS[peakDow.dow] : "—";
  $("t-kpi-peak-dow-sub").textContent = peakDow ? `累計 ${fmtNT(peakDow.expense)} (${fmtNum(peakDow.tx_count)} 筆)` : "—";

  // 1. Daily Chart
  upsertChart("chart-daily", {
    type: "bar",
    data: {
      labels: a.daily.map((x) => x.period.slice(5)),
      datasets: [{ label: "每日支出 (TWD)", data: a.daily.map((x) => x.expense), backgroundColor: "#0066CC", borderRadius: 3 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { ticks: { callback: (v) => fmtNum(v) } } },
      onClick: (_, els) => {
        if (els.length > 0) {
          const d = a.daily[els[0].index]?.period;
          if (d) drillToSearch({ start: d, end: d });
        }
      }
    }
  });

  // 2. Weekly Chart
  upsertChart("chart-weekly", {
    type: "line",
    data: {
      labels: a.weekly.map((x) => x.period),
      datasets: [{
        label: "每週支出 (TWD)",
        data: a.weekly.map((x) => x.expense),
        borderColor: "#051C2C",
        backgroundColor: "rgba(5,28,44,0.12)",
        fill: true,
        tension: 0.25,
        pointRadius: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { ticks: { callback: (v) => fmtNum(v) } } }
    }
  });

  // 3. Monthly Chart
  upsertChart("chart-monthly", {
    type: "bar",
    data: {
      labels: a.monthly.map((x) => x.period),
      datasets: [
        { label: "每月支出", data: a.monthly.map((x) => x.expense), backgroundColor: "#051C2C", borderRadius: 3 },
        { label: "每月收入", data: a.monthly.map((x) => x.income), backgroundColor: "#0D9488", borderRadius: 3 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { ticks: { callback: (v) => fmtNum(v) } } },
      onClick: (_, els) => {
        if (els.length > 0) {
          const ym = a.monthly[els[0].index]?.period;
          if (ym) {
            const [y, m] = ym.split("-").map(Number);
            const lastDay = new Date(y, m, 0).getDate();
            drillToSearch({ start: `${ym}-01`, end: `${ym}-${String(lastDay).padStart(2, "0")}` });
          }
        }
      }
    }
  });

  // 4. Yearly or Weekday Subchart
  renderTimeSubchart(a);

  // Yearly Table
  $("yearly-table-body").innerHTML = [...a.yearly].reverse().map((y) => {
    const net = Number(y.income) - Number(y.expense);
    return `
      <tr>
        <td><strong>${esc(y.period)} 年</strong></td>
        <td class="num">${fmtNT(y.expense)}</td>
        <td class="num" style="color:#059669">${fmtNT(y.income)}</td>
        <td class="num" style="color:${net >= 0 ? "#059669" : "#DC2626"}">${net >= 0 ? "+" : "-"}${fmtNT(Math.abs(net))}</td>
        <td class="num">${fmtNT(Number(y.expense) / 12)}</td>
        <td class="num">${fmtNum(y.tx_count)}</td>
        <td class="num"><button class="drill-btn" onclick="drillToSearch({start:'${y.period}-01-01',end:'${y.period}-12-31'})">檢視明細</button></td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="7" style="text-align:center;color:#94A3B8">無年度資料</td></tr>`;
}

function renderTimeSubchart(a) {
  if (state.timeSubchart === "yearly") {
    upsertChart("chart-yearly-or-dow", {
      type: "bar",
      data: {
        labels: a.yearly.map((x) => x.period + "年"),
        datasets: [{ label: "年度總支出", data: a.yearly.map((x) => x.expense), backgroundColor: "#0066CC", borderRadius: 4 }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { ticks: { callback: (v) => fmtNum(v) } } }
      }
    });
  } else {
    const map = Object.fromEntries((a.weekday || []).map((x) => [x.dow, x]));
    const labels = [1, 2, 3, 4, 5, 6, 7].map((d) => DOW_LABELS[d]);
    const vals = [1, 2, 3, 4, 5, 6, 7].map((d) => Number(map[d]?.expense || 0));
    upsertChart("chart-yearly-or-dow", {
      type: "bar",
      data: {
        labels,
        datasets: [{ label: "星期累計支出", data: vals, backgroundColor: "#D97706", borderRadius: 4 }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { ticks: { callback: (v) => fmtNum(v) } } }
      }
    });
  }
}

// ---------- TAB 3: CATEGORY ANALYSIS ----------
function renderCategoryTab(a) {
  const cats = a.categories.filter((c) => Number(c.expense) > 0);
  const totalPos = cats.reduce((s, x) => s + Number(x.expense), 0) || 1;
  const top12 = cats.slice(0, 12);

  let cum = 0;
  const cumPcts = top12.map((x) => {
    cum += (Number(x.expense) / totalPos) * 100;
    return Math.min(Number(cum.toFixed(1)), 100);
  });

  // Find 80% count
  let c80 = 0, run = 0;
  for (const c of cats) {
    run += (Number(c.expense) / totalPos) * 100;
    c80++;
    if (run >= 80) break;
  }
  $("cat-action-title").textContent =
    `前 ${c80} 大類別即佔總支出逾 80%：聚焦「${cats.slice(0, 3).map((x) => x.name).join("、")}」最具控管槓桿`;

  // Pareto Chart
  upsertChart("chart-cat-pareto", {
    data: {
      labels: top12.map((x) => x.name),
      datasets: [
        { type: "bar", label: "支出金額 (TWD)", data: top12.map((x) => x.expense), backgroundColor: "#051C2C", yAxisID: "y", borderRadius: 3 },
        { type: "line", label: "累積佔比 (%)", data: cumPcts, borderColor: "#D97706", backgroundColor: "#D97706", yAxisID: "y1", tension: 0.2 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { position: "left", ticks: { callback: (v) => fmtNum(v) } },
        y1: { position: "right", min: 0, max: 100, grid: { drawOnChartArea: false }, ticks: { callback: (v) => v + "%" } }
      }
    }
  });

  // Project Split Chart
  const projs = (a.projects || []).filter((p) => Number(p.expense) > 0);
  upsertChart("chart-project-split", {
    type: "doughnut",
    data: {
      labels: projs.map((x) => x.name),
      datasets: [{ data: projs.map((x) => x.expense), backgroundColor: ["#051C2C", "#0066CC", "#0D9488", "#94A3B8"] }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom" } }
    }
  });

  // Category Table
  let runPct = 0;
  $("cat-table-body").innerHTML = a.categories.map((c, idx) => {
    const share = totalPos > 0 ? (Number(c.expense) / totalPos) * 100 : 0;
    runPct += share;
    return `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(c.name)}</strong></td>
        <td class="num">${fmtNT(c.expense)}</td>
        <td class="num">${fmtPct(share)}</td>
        <td class="num">${fmtPct(Math.min(runPct, 100))}</td>
        <td class="num">${fmtNum(c.tx_count)}</td>
        <td class="num">${fmtNT(c.avg_ticket)}</td>
        <td class="num"><button class="drill-btn" onclick="drillToSearch({category:${JSON.stringify(c.name === '未分類' ? '' : c.name)}})">明細</button></td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="8" style="text-align:center;color:#94A3B8">無類別資料</td></tr>`;

  // Subcategories Table
  $("subcat-table-body").innerHTML = a.subcategories.map((s, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${esc(s.category)}</td>
      <td><strong>${esc(s.subcategory)}</strong></td>
      <td class="num">${fmtNT(s.expense)}</td>
      <td class="num">${fmtNum(s.tx_count)}</td>
    </tr>
  `).join("") || `<tr><td colspan="5" style="text-align:center;color:#94A3B8">無子分類資料</td></tr>`;
}

// ---------- TAB 4: ACCOUNT ANALYSIS ----------
function renderAccountTab(a) {
  const accts = a.accounts.filter((x) => Number(x.expense) > 0);
  const totalPos = accts.reduce((s, x) => s + Number(x.expense), 0) || 1;
  const top12 = accts.slice(0, 12);
  const top8 = accts.slice(0, 8);

  const top3Sum = accts.slice(0, 3).reduce((s, x) => s + Number(x.expense), 0);
  $("acct-action-title").textContent =
    `共動用 ${accts.length} 個支付帳戶，前三大帳戶（${accts.slice(0, 3).map((x) => x.name).join("、")}）合計佔 ${fmtPct((top3Sum / totalPos) * 100)}`;

  upsertChart("chart-acct-bar", {
    type: "bar",
    data: {
      labels: top12.map((x) => x.name),
      datasets: [{ label: "帳戶總支出 (TWD)", data: top12.map((x) => x.expense), backgroundColor: "#0066CC", borderRadius: 4 }]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { ticks: { callback: (v) => fmtNum(v) } } },
      onClick: (_, els) => {
        if (els.length > 0) {
          const acct = top12[els[0].index]?.name;
          if (acct) drillToSearch({ account: acct });
        }
      }
    }
  });

  upsertChart("chart-acct-donut", {
    type: "doughnut",
    data: {
      labels: top8.map((x) => x.name),
      datasets: [{ data: top8.map((x) => x.expense), backgroundColor: PALETTE }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } } }
    }
  });

  $("acct-table-body").innerHTML = a.accounts.map((x, idx) => {
    const share = (Number(x.expense) / totalPos) * 100;
    return `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(x.name)}</strong></td>
        <td class="num">${fmtNT(x.expense)}</td>
        <td class="num">${fmtPct(share)}</td>
        <td class="num">${fmtNum(x.tx_count)}</td>
        <td class="num">${fmtNT(x.avg_ticket)}</td>
        <td class="num"><button class="drill-btn" onclick="drillToSearch({account:${JSON.stringify(x.name === '未指定帳戶' ? '' : x.name)}})">明細</button></td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="7" style="text-align:center;color:#94A3B8">無帳戶資料</td></tr>`;
}

// ==================== TAB 5: KEYWORD SEARCH & LEDGER ====================
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
  $("filter-strip").hidden = (tabName === "search" || tabName === "admin" || tabName === "sheet");

  if (tabName === "search" && state.search.lastRows.length === 0) {
    runSearch(0);
  }
  if (tabName === "sheet") {
    ensureSheetIframeLoaded();
  }
}

window.drillToSearch = function drillToSearch(opts = {}) {
  $("s-query").value = opts.query ?? "";
  $("s-type").value = opts.type ?? "ALL";
  $("s-start").value = opts.start ?? $("f-start").value ?? "";
  $("s-end").value = opts.end ?? $("f-end").value ?? "";
  $("s-category").value = opts.category ?? $("f-category").value ?? "";
  $("s-account").value = opts.account ?? $("f-account").value ?? "";
  $("s-project").value = opts.project ?? $("f-project").value ?? "";
  switchTab("search");
  runSearch(0);
};

function highlightTerms(text, query) {
  let out = esc(text || "");
  const terms = (query || "").trim().split(/\s+/).filter(Boolean);
  for (const t of terms) {
    const safe = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(${safe})`, "gi"), "<mark>$1</mark>");
  }
  return out;
}

async function runSearch(page = 0) {
  $("loading-bar").hidden = false;
  const s = state.search;
  s.query = $("s-query").value.trim();
  s.type = $("s-type").value;
  s.start = $("s-start").value;
  s.end = $("s-end").value;
  s.category = $("s-category").value;
  s.account = $("s-account").value;
  s.project = $("s-project").value;
  s.page = page;

  const { data, error } = await sb.rpc("fin_search_transactions", {
    p_query: s.query,
    p_type: s.type,
    p_start_date: s.start || null,
    p_end_date: s.end || null,
    p_category: s.category || null,
    p_account: s.account || null,
    p_project: s.project || null,
    p_limit: s.limit,
    p_offset: s.page * s.limit
  });
  $("loading-bar").hidden = true;

  if (error) {
    alert("搜尋失敗：" + error.message);
    return;
  }

  s.total = data.total || 0;
  s.lastRows = data.rows || [];

  $("s-summary").innerHTML =
    `共找到 <strong>${fmtNum(s.total)}</strong> 筆符合紀錄 ｜ 支出合計：<strong style="color:#B91C1C">${fmtNT(data.sum_expense)}</strong> ｜ 收入合計：<strong style="color:#047857">${fmtNT(data.sum_income)}</strong>`;

  const typeBadge = (t) => {
    if (t === "EXPENSE") return `<span class="badge badge-exp">支出</span>`;
    if (t === "INCOME") return `<span class="badge badge-inc">收入</span>`;
    return `<span class="badge badge-trf">轉帳</span>`;
  };

  $("s-tbody").innerHTML = s.lastRows.map((r) => {
    const acctText = r.tx_type === "TRANSFER"
      ? `${r.pay_account} → ${r.recv_account}`
      : (r.pay_account || r.recv_account || "—");
    const desc = [r.merchant, r.note].filter(Boolean).join(" · ");
    return `
      <tr>
        <td style="white-space:nowrap">${esc(r.tx_date || "—")}</td>
        <td>${typeBadge(r.tx_type)}</td>
        <td><strong>${highlightTerms(r.category, s.query)}</strong><br><span style="color:#64748B;font-size:11px">${highlightTerms(r.subcategory, s.query)}</span></td>
        <td>${highlightTerms(acctText, s.query)}</td>
        <td>${highlightTerms(r.project, s.query)}</td>
        <td class="note-cell">${highlightTerms(desc, s.query)}</td>
        <td class="num">${esc(r.currency)} ${fmtNum(r.amount)}</td>
        <td class="num"><strong>${fmtNT(r.amount_twd)}</strong></td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="8" style="text-align:center;color:#94A3B8;padding:24px">查無符合關鍵字或條件的紀錄</td></tr>`;

  const totalPages = Math.max(Math.ceil(s.total / s.limit), 1);
  $("s-page-info").textContent = `第 ${s.page + 1} / ${totalPages} 頁（每頁 ${s.limit} 筆）`;
  $("s-prev").disabled = s.page <= 0;
  $("s-next").disabled = (s.page + 1) >= totalPages;
}

function exportSearchCsv() {
  const rows = state.search.lastRows;
  if (!rows.length) return alert("目前頁面無資料可匯出。");
  const header = ["日期", "類型", "分類", "子分類", "付款帳戶", "收款帳戶", "專案", "商家", "備註", "幣別", "原幣金額", "折合TWD"];
  const csvEsc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    header.map(csvEsc).join(","),
    ...rows.map((r) => [
      r.tx_date, r.tx_type, r.category, r.subcategory, r.pay_account, r.recv_account,
      r.project, r.merchant, r.note, r.currency, r.amount, r.amount_twd
    ].map(csvEsc).join(","))
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `family_finance_export_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ==================== FAMILY NOTES ====================
function renderNotes() {
  const list = $("notes-list");
  if (!state.notes.length) {
    list.innerHTML = `<div style="font-size:12px;color:#94A3B8;text-align:center;padding:16px">尚無家庭財務備忘，歡迎在上方新增共識或提醒。</div>`;
    return;
  }
  list.innerHTML = state.notes.map((n) => {
    const canDel = state.member?.role === "admin" || n.author_email?.toLowerCase() === state.member?.email?.toLowerCase();
    return `
      <div class="note-item">
        <div class="note-item-head">
          <span class="note-item-title">${esc(n.title)}</span>
          <span class="badge badge-trf">${esc(n.tag)}</span>
        </div>
        ${n.content ? `<div class="note-item-body">${esc(n.content)}</div>` : ""}
        <div class="note-item-meta">
          <span>${esc(n.author_label || n.author_email)} · ${new Date(n.created_at).toLocaleString("zh-TW")}</span>
          ${canDel ? `<button class="note-del" onclick="deleteNote(${n.id})">刪除</button>` : ""}
        </div>
      </div>
    `;
  }).join("");
}

window.deleteNote = async function deleteNote(id) {
  if (!confirm("確定要刪除此筆家庭備忘？")) return;
  const { data, error } = await sb.rpc("fin_delete_note", { p_id: id });
  if (error) return alert("刪除失敗：" + error.message);
  state.notes = data || [];
  renderNotes();
};

// ==================== GOOGLE SHEET WORKBENCH & TWO-WAY SYNC ====================
function extractGoogleId(input) {
  const s = String(input || "").trim();
  if (!s) return "";
  const mSheet = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (mSheet) return mSheet[1];
  const mFolder = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (mFolder) return mFolder[1];
  const mFile = s.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (mFile) return mFile[1];
  return s;
}

function renderSheetWorkbench() {
  const cfg = state.settings;
  const isAdmin = state.member?.role === "admin";
  const sheetId = cfg.google_sheet_id || "";
  const sheetName = cfg.google_sheet_name || "AndroMoney";
  const folderId = cfg.google_drive_folder_id || "";
  const folderLabel = cfg.google_drive_folder_label || "AndroMoney 輸出資料夾";

  $("pipe-folder-title").textContent = folderLabel;
  const folderBtn = $("btn-open-drive-folder");
  folderBtn.href = folderId ? `https://drive.google.com/drive/folders/${folderId}` : "https://drive.google.com/";

  $("pipe-sheet-title").textContent = `工作表：${sheetName}`;
  const sheetBtn = $("btn-open-sheet-ext");
  sheetBtn.href = sheetId ? `https://docs.google.com/spreadsheets/d/${sheetId}/edit` : "https://docs.google.com/spreadsheets/";

  document.querySelectorAll(".admin-only-inline").forEach((el) => { el.hidden = !isAdmin; });
  $("member-readonly-hint").hidden = isAdmin;
  $("sheet-config-card").hidden = !isAdmin;

  if (isAdmin) {
    $("cfg-sheet-id").value = sheetId;
    $("cfg-sheet-name").value = sheetName;
    $("cfg-folder-id").value = folderId;
    $("cfg-folder-label").value = folderLabel;
  }

  $("sync-logs-body").innerHTML = (state.syncLogs || []).map((log) => `
    <tr>
      <td style="white-space:nowrap">${new Date(log.created_at).toLocaleString("zh-TW")}</td>
      <td>${esc(log.synced_by)}</td>
      <td><strong>${esc(log.source_name)}</strong></td>
      <td class="num">${fmtNum(log.total_rows)}</td>
      <td class="num">${fmtNum(log.upserted_rows)}</td>
      <td>${esc(log.data_as_of || "—")}</td>
    </tr>
  `).join("") || `<tr><td colspan="6" style="text-align:center;color:#94A3B8">尚無同步紀錄</td></tr>`;

  if (state.activeTab === "sheet") {
    ensureSheetIframeLoaded();
  }
}

function ensureSheetIframeLoaded(force = false) {
  const sheetId = state.settings.google_sheet_id;
  if (!sheetId) return;
  if (!force && state.sheetIframeLoadedId === sheetId) return;
  state.sheetIframeLoadedId = sheetId;
  $("google-sheet-iframe").src = `https://docs.google.com/spreadsheets/d/${sheetId}/edit?rm=minimal`;
}

function setSheetStatus(msg, isError = false) {
  const el = $("sheet-sync-status");
  el.hidden = !msg;
  el.textContent = msg || "";
  el.style.background = isError ? "#FEF2F2" : "#EFF6FF";
  el.style.color = isError ? "#B91C1C" : "#1E40AF";
}

function requestGoogleAccessToken(scope) {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) {
      return reject(new Error("Google OAuth 元件尚未載入，請重新整理網頁後再試。"));
    }
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope,
      hint: state.member?.email || undefined,
      callback: (resp) => {
        if (resp?.error) return reject(new Error(resp.error_description || resp.error));
        if (!resp?.access_token) return reject(new Error("未取得 Google Access Token"));
        resolve(resp.access_token);
      },
      error_callback: (err) => reject(new Error(err?.message || "Google 授權視窗已取消或被封鎖"))
    });
    client.requestAccessToken({ prompt: "" });
  });
}

function parseFlexDate(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === "") return "";
  // Handle Google Sheets serial date number (e.g. 46366)
  if (typeof rawVal === "number" && rawVal > 20000 && rawVal < 80000) {
    const ms = Math.round((rawVal - 25569) * 86400 * 1000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(rawVal).trim();
  if (s === "10100101") return "";
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return "";
}

function normalizeAndroMatrix(allRows) {
  const metaDate = (allRows[0] && allRows[0][2]) ? String(allRows[0][2]).trim() : new Date().toISOString().slice(0, 10);
  const headerIdx = allRows.findIndex((r) => String(r[0] || "").trim().toLowerCase() === "id");
  const dataRows = allRows.slice(headerIdx >= 0 ? headerIdx + 1 : 2).filter((r) => r.length >= 8 && /^\d+$/.test(String(r[0] || "").trim()));

  const map = new Map();
  for (const r of dataRows) {
    const andro_id = String(r[0]).trim();
    const currency = String(r[1] || "TWD").trim() || "TWD";
    const amount = parseFloat(String(r[2] ?? "0").replace(/,/g, "")) || 0;
    const amount_twd = Math.round(amount * (FX_RATES[currency] || 1) * 100) / 100;
    const category = String(r[3] ?? "").trim();
    const subcategory = String(r[4] ?? "").trim();
    const tx_date = parseFlexDate(r[5]);
    const pay_account = String(r[6] ?? "").trim();
    const recv_account = String(r[7] ?? "").trim();
    const note = String(r[8] ?? "").trim();
    const periodic = String(r[9] ?? "").trim();
    const project = String(r[10] ?? "").trim();
    const merchant = String(r[11] ?? "").trim();
    const uid = String(r[12] ?? "").trim();
    const tx_time = String(r[13] ?? "").trim();

    let tx_type = "OTHER";
    if (category === "SYSTEM") tx_type = "SYSTEM";
    else if (pay_account && recv_account) tx_type = "TRANSFER";
    else if (pay_account && !recv_account) tx_type = "EXPENSE";
    else if (!pay_account && recv_account) tx_type = "INCOME";

    map.set(andro_id, {
      andro_id, uid, tx_type, currency, amount, amount_twd,
      category, subcategory, tx_date, tx_time, pay_account, recv_account,
      note, periodic, project, merchant
    });
  }
  return { items: Array.from(map.values()), metaDate };
}

async function upsertTransactionsBatched(items, sourceName, metaDate, onProgress) {
  const BATCH = 500;
  let done = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const chunk = items.slice(i, i + BATCH);
    const isLast = i + BATCH >= items.length;
    if (onProgress) onProgress(Math.min(i + BATCH, items.length), items.length);
    const { error } = await sb.rpc("fin_admin_upsert_transactions", {
      p_rows: chunk,
      p_log_sync: isLast,
      p_source_name: sourceName,
      p_total_rows: items.length,
      p_data_as_of: metaDate
    });
    if (error) throw error;
    done += chunk.length;
  }
  return done;
}

async function syncFromGoogleSheet() {
  const sheetId = state.settings.google_sheet_id;
  const sheetName = state.settings.google_sheet_name || "AndroMoney";
  if (!sheetId) return setSheetStatus("請先於下方設定 Google Sheet 網址或 ID。", true);

  setSheetStatus("步驟 1/3：正在請求 Google 帳號唯讀授權以讀取您的私人 Google Sheet…");
  try {
    const token = await requestGoogleAccessToken("https://www.googleapis.com/auth/spreadsheets.readonly");
    setSheetStatus(`步驟 2/3：正在從 Google Sheet（${sheetName}）讀取完整原始資料…`);

    const range = encodeURIComponent(`${sheetName}!A:P`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Google Sheets API 讀取失敗：${msg}。若尚未開啟 Sheets API，您也可於 Google Sheet 點「檔案 → 下載 → CSV」後點擊左側「選取本機 CSV 同步」立即回傳。`);
    }

    const payload = await res.json();
    const values = payload.values || [];
    const { items, metaDate } = normalizeAndroMatrix(values);
    if (!items.length) {
      throw new Error(`在工作表「${sheetName}」中找不到有效的 AndroMoney 交易列（請確認 A 欄為 Id）。`);
    }

    const done = await upsertTransactionsBatched(
      items,
      `Google Sheet (${sheetName})`,
      metaDate,
      (curr, total) => setSheetStatus(`步驟 3/3：正在將整理後的資料回傳至 Supabase 資料庫（${fmtNum(curr)} / ${fmtNum(total)} 筆）…`)
    );

    setSheetStatus(`✅ 已成功從 Google Sheet 回傳 ${fmtNum(done)} 筆最新整理資料至網頁資料庫！正在刷新全站報表…`);
    await bootstrapApp();
  } catch (err) {
    setSheetStatus("❌ " + (err.message || err), true);
  }
}

async function pushCsvToSheetAndDb(file) {
  if (!file) return;
  const sheetId = state.settings.google_sheet_id;
  const sheetName = state.settings.google_sheet_name || "AndroMoney";
  setSheetStatus(`正在讀取本機檔案 ${file.name}…`);

  try {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("\uFFFD") || (!text.includes("幣別") && !text.includes("Currency"))) {
      try { text = new TextDecoder("big5").decode(buf); } catch (_) {}
    }

    const matrix = parseCSVText(text).filter((r) => r.some((c) => String(c || "").trim() !== ""));
    const { items, metaDate } = normalizeAndroMatrix(matrix);
    if (!items.length) throw new Error("無法解析有效的 AndroMoney 交易列，請確認 CSV 格式。");

    // Step 1: Try pushing raw matrix to Google Sheet
    let sheetUpdated = false;
    if (sheetId) {
      try {
        setSheetStatus("步驟 1/2：正在請求 Google Sheets 寫入授權，將最新原始資料寫入 Google Sheet…");
        const token = await requestGoogleAccessToken("https://www.googleapis.com/auth/spreadsheets");
        const range = encodeURIComponent(`${sheetName}!A1`);
        const clearUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(sheetName)}:clear`;
        await fetch(clearUrl, { method: "POST", headers: { Authorization: `Bearer ${token}` } });

        // Write in chunks of 4000 rows to avoid payload limits
        const CHUNK = 4000;
        for (let i = 0; i < matrix.length; i += CHUNK) {
          const part = matrix.slice(i, i + CHUNK);
          const startRow = i + 1;
          setSheetStatus(`步驟 1/2：寫入 Google Sheet 中（${Math.min(i + CHUNK, matrix.length)} / ${matrix.length} 列）…`);
          const putUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${sheetName}!A${startRow}`)}?valueInputOption=USER_ENTERED`;
          const putRes = await fetch(putUrl, {
            method: "PUT",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ values: part })
          });
          if (!putRes.ok) {
            const eb = await putRes.json().catch(() => ({}));
            throw new Error(eb?.error?.message || `HTTP ${putRes.status}`);
          }
        }
        sheetUpdated = true;
      } catch (sheetErr) {
        console.warn("Google Sheet write skipped:", sheetErr);
        setSheetStatus(`⚠️ Google Sheet 寫入略過（${sheetErr.message}），將繼續同步至 Supabase 網頁資料庫…`);
      }
    }

    // Step 2: Upsert into Supabase
    const done = await upsertTransactionsBatched(
      items,
      sheetUpdated ? `${file.name} (同步至 Sheet+DB)` : file.name,
      metaDate,
      (curr, total) => setSheetStatus(`步驟 2/2：寫入 Supabase 資料庫（${fmtNum(curr)} / ${fmtNum(total)} 筆）…`)
    );

    setSheetStatus(
      sheetUpdated
        ? `✅ 雙向同步完成！已將 ${fmtNum(done)} 筆最新資料同時更新至 Google Sheet 與網頁資料庫。`
        : `✅ 已完成網頁資料庫同步（${fmtNum(done)} 筆）！`
    );
    ensureSheetIframeLoaded(true);
    await bootstrapApp();
  } catch (err) {
    setSheetStatus("❌ 同步失敗：" + (err.message || err), true);
  }
}

// ==================== ADMIN CONSOLE ====================
function renderAdminPanel() {
  if (state.lastSync) {
    $("admin-sync-info").innerHTML =
      `最近同步：<strong>${new Date(state.lastSync.created_at).toLocaleString("zh-TW")}</strong> ｜ 來源：${esc(state.lastSync.source_name)} ｜ 筆數：${fmtNum(state.lastSync.total_rows)} ｜ 資料基準日：${esc(state.lastSync.data_as_of || "—")}`;
  } else {
    $("admin-sync-info").textContent = "尚無同步紀錄";
  }

  $("admin-members-body").innerHTML = (state.members || []).map((m) => `
    <tr>
      <td><strong>${esc(m.email)}</strong></td>
      <td>${esc(m.label)}</td>
      <td><span class="badge ${m.role === "admin" ? "badge-exp" : "badge-trf"}">${m.role === "admin" ? "管理者" : "成員"}</span></td>
      <td><span class="badge ${m.active ? "badge-active" : "badge-off"}">${m.active ? "啟用中" : "已停用"}</span></td>
      <td style="font-size:11px;color:#64748B">${m.last_login_at ? new Date(m.last_login_at).toLocaleString("zh-TW") : "尚未登入"}</td>
      <td class="num">
        ${m.email !== "davidyeh51@gmail.com"
          ? `<button class="drill-btn" onclick="toggleMember('${esc(m.email)}','${esc(m.label)}','${esc(m.role)}',${!m.active})">${m.active ? "停用" : "啟用"}</button>`
          : `<span style="font-size:11px;color:#94A3B8">主管理者</span>`}
      </td>
    </tr>
  `).join("");
}

window.toggleMember = async function toggleMember(email, label, role, active) {
  const { data, error } = await sb.rpc("fin_admin_upsert_member", {
    p_email: email, p_label: label, p_role: role, p_active: active
  });
  if (error) return alert("更新成員狀態失敗：" + error.message);
  state.members = data || [];
  renderAdminPanel();
};

// Client-side AndroMoney CSV Parser (Supports Big5/CP950 & UTF-8)
function parseCSVText(str) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuotes) {
      if (ch === '"') {
        if (str[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\r") {}
      else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

async function handleCsvUpload(file) {
  if (!file) return;
  const prog = $("csv-progress");
  prog.hidden = false;
  prog.textContent = `正在讀取並解析 ${file.name}…`;

  try {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder("utf-8").decode(buf);
    // Auto-detect Big5 if UTF-8 shows replacement chars or missing AndroMoney header
    if (text.includes("\uFFFD") || (!text.includes("幣別") && !text.includes("Currency"))) {
      try {
        text = new TextDecoder("big5").decode(buf);
      } catch (_) {}
    }

    const all = parseCSVText(text);
    const { items, metaDate } = normalizeAndroMatrix(all);

    if (!items.length) {
      prog.textContent = "無法解析有效的 AndroMoney 交易列，請確認檔案格式。";
      return;
    }

    const done = await upsertTransactionsBatched(
      items,
      file.name,
      metaDate,
      (curr, total) => { prog.textContent = `同步至 Supabase 中：${fmtNum(curr)} / ${fmtNum(total)} 筆…`; }
    );

    prog.textContent = `✅ 同步完成！共更新 ${fmtNum(done)} 筆 AndroMoney 資料，正在重新整理儀表板…`;
    await bootstrapApp();
  } catch (err) {
    prog.textContent = "❌ 同步失敗：" + (err.message || err);
  }
}

// ==================== EVENT LISTENERS ====================
function bindEvents() {
  // Navigation tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Quick period pills
  document.querySelectorAll("#quick-periods .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyQuickRange(btn.dataset.range, true));
  });

  // Apply / Reset global filters
  $("f-apply").addEventListener("click", () => loadAnalytics());
  $("f-reset").addEventListener("click", () => {
    $("f-project").value = "";
    $("f-category").value = "";
    $("f-account").value = "";
    applyQuickRange("all", true);
  });

  // Time subchart toggle
  document.querySelectorAll(".mini-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.timeSubchart = btn.dataset.subchart;
      document.querySelectorAll(".mini-btn").forEach((b) => b.classList.toggle("active", b === btn));
      if (state.analytics) renderTimeSubchart(state.analytics);
    });
  });

  // Global top search
  const doGlobalSearch = () => {
    const q = $("global-search-input").value.trim();
    drillToSearch({ query: q, start: "", end: "", category: "", account: "", project: "" });
  };
  $("global-search-btn").addEventListener("click", doGlobalSearch);
  $("global-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") doGlobalSearch();
  });

  // Search tab controls
  $("s-run-btn").addEventListener("click", () => runSearch(0));
  $("s-query").addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(0); });
  $("s-export-btn").addEventListener("click", exportSearchCsv);
  $("s-clear-btn").addEventListener("click", () => {
    $("s-query").value = "";
    $("s-type").value = "ALL";
    $("s-start").value = "";
    $("s-end").value = "";
    $("s-category").value = "";
    $("s-account").value = "";
    $("s-project").value = "";
    runSearch(0);
  });
  $("s-prev").addEventListener("click", () => runSearch(Math.max(0, state.search.page - 1)));
  $("s-next").addEventListener("click", () => runSearch(state.search.page + 1));

  document.querySelectorAll(".hk-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("s-query").value = chip.dataset.q;
      runSearch(0);
    });
  });

  // Family notes form
  $("note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("note-title").value.trim();
    const content = $("note-content").value.trim();
    const tag = $("note-tag").value;
    if (!title) return;
    const { data, error } = await sb.rpc("fin_add_note", { p_title: title, p_content: content, p_tag: tag });
    if (error) return alert("新增失敗：" + error.message);
    state.notes = data || [];
    $("note-title").value = "";
    $("note-content").value = "";
    renderNotes();
  });

  // Admin member form
  $("member-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("m-email").value.trim();
    const label = $("m-label").value.trim();
    const role = $("m-role").value;
    const { data, error } = await sb.rpc("fin_admin_upsert_member", {
      p_email: email, p_label: label, p_role: role, p_active: true
    });
    if (error) return alert("儲存成員失敗：" + error.message);
    state.members = data || [];
    $("m-email").value = "";
    $("m-label").value = "";
    renderAdminPanel();
  });

  // Admin CSV dropzone
  const dz = $("csv-dropzone");
  const fileInput = $("csv-file-input");
  dz.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", (e) => handleCsvUpload(e.target.files[0]));
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleCsvUpload(e.dataTransfer.files[0]);
  });

  // Google Sheet Workbench Controls
  $("btn-reload-sheet-iframe").addEventListener("click", () => ensureSheetIframeLoaded(true));
  $("btn-toggle-sheet-height").addEventListener("click", (e) => {
    const wrap = $("sheet-iframe-wrap");
    const expanded = wrap.classList.toggle("expanded");
    e.currentTarget.textContent = expanded ? "還原高度" : "放大檢視";
  });
  $("btn-sync-from-sheet").addEventListener("click", syncFromGoogleSheet);
  $("btn-pick-folder-csv").addEventListener("click", () => $("sheet-csv-input").click());
  $("sheet-csv-input").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    setSheetStatus(`正在讀取 ${f.name} 並回傳至 Supabase 資料庫…`);
    try {
      const buf = await f.arrayBuffer();
      let text = new TextDecoder("utf-8").decode(buf);
      if (text.includes("\uFFFD") || (!text.includes("幣別") && !text.includes("Currency"))) {
        try { text = new TextDecoder("big5").decode(buf); } catch (_) {}
      }
      const { items, metaDate } = normalizeAndroMatrix(parseCSVText(text));
      if (!items.length) throw new Error("無法解析有效的 AndroMoney 交易列。");
      const done = await upsertTransactionsBatched(
        items,
        f.name,
        metaDate,
        (curr, total) => setSheetStatus(`回傳至 Supabase 中：${fmtNum(curr)} / ${fmtNum(total)} 筆…`)
      );
      setSheetStatus(`✅ 已成功回傳 ${fmtNum(done)} 筆資料至網頁資料庫！`);
      await bootstrapApp();
    } catch (err) {
      setSheetStatus("❌ 匯入失敗：" + (err.message || err), true);
    }
  });
  $("btn-push-csv-to-sheet").addEventListener("click", () => $("push-both-csv-input").click());
  $("push-both-csv-input").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) pushCsvToSheetAndDb(f);
  });
  $("sheet-config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sheetId = extractGoogleId($("cfg-sheet-id").value);
    const sheetName = $("cfg-sheet-name").value.trim() || "AndroMoney";
    const folderId = extractGoogleId($("cfg-folder-id").value);
    const folderLabel = $("cfg-folder-label").value.trim() || "AndroMoney 輸出資料夾";
    if (!sheetId) return alert("請輸入有效的 Google Sheet 網址或 ID。");
    const { data, error } = await sb.rpc("fin_admin_update_settings", {
      p_sheet_id: sheetId,
      p_sheet_name: sheetName,
      p_folder_id: folderId,
      p_folder_label: folderLabel
    });
    if (error) return alert("儲存設定失敗：" + error.message);
    state.settings = { ...state.settings, ...data };
    state.sheetIframeLoadedId = "";
    renderSheetWorkbench();
    setSheetStatus("✅ 已更新 Google Sheet 與資料夾綁定設定。");
  });

  // Fallback Google OAuth button (if GIS script blocked)
  $("google-fallback-btn").addEventListener("click", async () => {
    showLoginError("");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname }
    });
    if (error) showLoginError("Google 登入啟動失敗：" + error.message);
  });

  // Logout
  $("logout-btn").addEventListener("click", async () => {
    await sb.auth.signOut().catch(() => {});
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
    showGate("");
  });
}

// ==================== INIT ====================
(async function init() {
  bindEvents();
  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    await bootstrapApp();
  } else {
    showGate("");
  }
})();
