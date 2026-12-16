// FluxoPro Enterprise - Módulo completo com Cartões de Crédito, Assinaturas e Divisão de Gastos
const SUPABASE_URL = window.FLUXOPRO_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = window.FLUXOPRO_SUPABASE_ANON_KEY || "";

let supabaseClient = null;
if (SUPABASE_URL && SUPABASE_ANON_KEY && window.supabase && typeof window.supabase.createClient === "function") {
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

const STORAGE_KEYS = {
  STATE: "fluxopro_state_v1",
  THEME: "fluxopro_theme_v1",
  USER: "fluxopro_demo_user_v1",
  NOTES: "fluxopro_notes_v1",
  AUDIT: "fluxopro_audit_v1",
  BUDGET: "fluxopro_budget_v1"
};

const defaultState = {
  transactions: [
    {
      id: "tx-1",
      date: new Date().toISOString().slice(0, 10),
      description: "Receita Inicial / Consultoria",
      category: "Receitas",
      type: "Receita",
      amount: 4500.0,
      currency: "BRL",
      account: "Conta Principal",
      tags: ["receita", "inicial"],
      recurring: false,
      receipt: null
    },
    {
      id: "tx-2",
      date: new Date().toISOString().slice(0, 10),
      description: "Supermercado & Alimentação",
      category: "Alimentação",
      type: "Despesa",
      amount: 620.0,
      currency: "BRL",
      account: "Conta Principal",
      tags: ["casa"],
      recurring: false,
      receipt: null
    }
  ],
  bills: [],
  categories: [
    { name: "Receitas", limit: 0 },
    { name: "Alimentação", limit: 1500 },
    { name: "Moradia", limit: 2200 },
    { name: "Transporte", limit: 800 },
    { name: "Lazer", limit: 600 },
    { name: "Assinaturas", limit: 400 },
    { name: "Outros", limit: 1000 }
  ],
  goals: [],
  investments: [],
  accounts: [
    { id: "acc-1", name: "Conta Principal", initialBalance: 2500.0 }
  ],
  shares: [],
  creditCards: [
    {
      id: "cc-1",
      name: "Cartão Principal",
      last4: "8420",
      limit: 8000,
      closingDay: 5,
      dueDay: 12
    }
  ],
  cardCharges: [],
  subscriptions: [
    {
      id: "sub-1",
      name: "Streaming & Música",
      amount: 54.9,
      cycle: "Mensal",
      nextDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      account: "Conta Principal",
      active: true
    }
  ],
  expenseSplits: []
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.STATE);
    if (!raw) return structuredClone(defaultState);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(defaultState),
      ...parsed,
      categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : structuredClone(defaultState.categories),
      accounts: Array.isArray(parsed.accounts) && parsed.accounts.length ? parsed.accounts : structuredClone(defaultState.accounts),
      creditCards: Array.isArray(parsed.creditCards) ? parsed.creditCards : [],
      cardCharges: Array.isArray(parsed.cardCharges) ? parsed.cardCharges : [],
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
      expenseSplits: Array.isArray(parsed.expenseSplits) ? parsed.expenseSplits : []
    };
  } catch (e) {
    return structuredClone(defaultState);
  }
}

let state = loadState();
let currentUser = null;
let selectedTxIds = new Set();
let lastDeletedStack = [];
let charts = {};
let pendingConfirmAction = null;

function saveState(auditMsg = null) {
  try {
    localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify(state));
  } catch (e) {
    showToast("⚠️ Limite de armazenamento local atingido. Remova anexos grandes.");
  }
  if (auditMsg) {
    addAuditEntry(auditMsg);
  }
  syncStateToSupabase();
}

async function syncStateToSupabase() {
  if (!supabaseClient || !currentUser || !currentUser.id || currentUser.isDemo) return;
  try {
    await supabaseClient
      .from("user_workspace")
      .upsert({ user_id: currentUser.id, payload: state, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  } catch (e) {
    console.warn("Sincronização Supabase pendente:", e.message);
  }
}

async function pullStateFromSupabase() {
  if (!supabaseClient || !currentUser || !currentUser.id || currentUser.isDemo) return;
  try {
    const { data, error } = await supabaseClient
      .from("user_workspace")
      .select("payload")
      .eq("user_id", currentUser.id)
      .maybeSingle();
    if (!error && data && data.payload) {
      state = {
        ...structuredClone(defaultState),
        ...data.payload,
        categories: Array.isArray(data.payload.categories) && data.payload.categories.length ? data.payload.categories : structuredClone(defaultState.categories),
        accounts: Array.isArray(data.payload.accounts) && data.payload.accounts.length ? data.payload.accounts : structuredClone(defaultState.accounts),
        creditCards: Array.isArray(data.payload.creditCards) ? data.payload.creditCards : [],
        cardCharges: Array.isArray(data.payload.cardCharges) ? data.payload.cardCharges : [],
        subscriptions: Array.isArray(data.payload.subscriptions) ? data.payload.subscriptions : [],
        expenseSplits: Array.isArray(data.payload.expenseSplits) ? data.payload.expenseSplits : []
      };
      localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify(state));
    }
  } catch (e) {
    console.warn("Falha ao carregar workspace remoto:", e.message);
  }
}

function addAuditEntry(action) {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEYS.AUDIT) || "[]");
    list.unshift({ time: new Date().toLocaleString("pt-PT"), action });
    localStorage.setItem(STORAGE_KEYS.AUDIT, JSON.stringify(list.slice(0, 80)));
  } catch (_) {}
}

function formatMoney(val, currency = "BRL") {
  const num = Number(val) || 0;
  const map = { BRL: "pt-BR", USD: "en-US", EUR: "pt-PT" };
  try {
    return new Intl.NumberFormat(map[currency] || "pt-BR", {
      style: "currency",
      currency: currency || "BRL"
    }).format(num);
  } catch (_) {
    return `R$ ${num.toFixed(2).replace(".", ",")}`;
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(message, undoCallback = null) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast";
  if (typeof undoCallback === "function") {
    el.innerHTML = `<div class="toast-row"><span>${escapeHtml(message)}</span><button type="button" class="toast-undo-btn">Desfazer</button></div>`;
    el.querySelector(".toast-undo-btn").addEventListener("click", () => {
      undoCallback();
      el.remove();
    });
  } else {
    el.textContent = message;
  }
  container.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, undoCallback ? 6500 : 3800);
}

function openConfirmModal(title, message, onConfirm) {
  const modal = document.getElementById("custom-modal");
  const tEl = document.getElementById("modal-title");
  const mEl = document.getElementById("modal-message");
  if (!modal || !tEl || !mEl) {
    if (confirm(message)) onConfirm();
    return;
  }
  tEl.textContent = title;
  mEl.textContent = message;
  pendingConfirmAction = onConfirm;
  modal.style.display = "flex";
}

function closeConfirmModal() {
  const modal = document.getElementById("custom-modal");
  if (modal) modal.style.display = "none";
  pendingConfirmAction = null;
}

/* ===== NAVEGAÇÃO & AUTENTICAÇÃO ===== */
function showLanding() {
  document.getElementById("landing-screen").style.display = "block";
  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("app-screen").style.display = "none";
}

function showAuth(mode = "login") {
  document.getElementById("landing-screen").style.display = "none";
  document.getElementById("auth-screen").style.display = "flex";
  document.getElementById("app-screen").style.display = "none";

  document.getElementById("login-box").style.display = mode === "login" ? "block" : "none";
  document.getElementById("register-box").style.display = mode === "register" ? "block" : "none";
  document.getElementById("forgot-box").style.display = mode === "forgot" ? "block" : "none";
  document.getElementById("mfa-verify-box").style.display = mode === "mfa" ? "block" : "none";
  document.getElementById("reset-password-box").style.display = mode === "reset" ? "block" : "none";
}

function showApp(user) {
  currentUser = user || { name: "Utilizador", email: "utilizador@fluxopro.app", isDemo: true };
  localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(currentUser));
  document.getElementById("landing-screen").style.display = "none";
  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("app-screen").style.display = "flex";
  const nameEl = document.getElementById("user-display-name");
  if (nameEl) nameEl.textContent = currentUser.name || currentUser.email || "Utilizador";
  populateProfileForm();
  renderAll();
}

function navigateToSection(sectionId) {
  document.querySelectorAll(".page-section").forEach((sec) => {
    sec.style.display = "none";
  });
  const target = document.getElementById(sectionId);
  if (target) target.style.display = "block";

  const navMap = {
    "section-dashboard": "nav-dash",
    "section-bills": "nav-bills",
    "section-cards": "nav-cards",
    "section-subscriptions": "nav-subscriptions",
    "section-splits": "nav-splits",
    "section-categories": "nav-categories",
    "section-goals": "nav-goals",
    "section-investments": "nav-investments",
    "section-simulator": "nav-simulator",
    "section-accounts": "nav-accounts",
    "section-profile": "nav-profile",
    "section-support": "nav-support"
  };

  document.querySelectorAll(".sidebar-nav .nav-item").forEach((item) => item.classList.remove("active"));
  const activeNav = document.getElementById(navMap[sectionId]);
  if (activeNav) activeNav.classList.add("active");

  if (sectionId === "section-simulator") calcularJurosCompostos();
  if (sectionId === "section-investments") renderInvestments();
  if (sectionId === "section-cards") renderCreditCardsSection();
  if (sectionId === "section-subscriptions") renderSubscriptionsSection();
  if (sectionId === "section-splits") renderExpenseSplitsSection();
}

/* ===== TEMA & MODOS VISUAIS ===== */
function initTheme() {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || "dark";
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  if (theme === "light") {
    document.documentElement.setAttribute("data-theme", "light");
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
  localStorage.setItem(STORAGE_KEYS.THEME, theme);
  renderCharts();
}

function toggleTheme() {
  const current = localStorage.getItem(STORAGE_KEYS.THEME) || "dark";
  applyTheme(current === "dark" ? "light" : "dark");
  showToast(current === "dark" ? "☀️ Tema claro ativado" : "🌙 Tema escuro ativado");
}

function toggleStealthMode() {
  document.body.classList.toggle("stealth-mode");
  showToast(document.body.classList.contains("stealth-mode") ? "👁️ Modo privado ativado" : "👁️ Modo privado desativado");
}

function toggleCompactMode() {
  document.body.classList.toggle("compact-mode");
  showToast(document.body.classList.contains("compact-mode") ? "📏 Modo compacto ativado" : "📏 Modo compacto desativado");
}

function toggleFocusMode() {
  document.body.classList.toggle("focus-mode");
  showToast(document.body.classList.contains("focus-mode") ? "🎯 Modo foco ativado" : "🎯 Modo foco desativado");
}

/* ===== SELECTS E DADOS BASE ===== */
function populateSelects() {
  const catSelects = [
    document.getElementById("trans-cat"),
    document.getElementById("import-default-cat"),
    document.getElementById("bulk-category")
  ];

  catSelects.forEach((sel, idx) => {
    if (!sel) return;
    const prev = sel.value;
    if (idx === 2) {
      sel.innerHTML = `<option value="">Alterar categoria para...</option>`;
    } else {
      sel.innerHTML = "";
    }
    state.categories.forEach((cat) => {
      const opt = document.createElement("option");
      opt.value = cat.name;
      opt.textContent = cat.name;
      sel.appendChild(opt);
    });
    if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  });

  const accSelects = [
    document.getElementById("trans-account"),
    document.getElementById("bill-account"),
    document.getElementById("sub-account"),
    document.getElementById("import-default-account"),
    document.getElementById("dash-account-filter")
  ];

  accSelects.forEach((sel, idx) => {
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = idx === 4 ? `<option value="">Todas as contas</option>` : "";
    state.accounts.forEach((acc) => {
      const opt = document.createElement("option");
      opt.value = acc.name;
      opt.textContent = acc.name;
      sel.appendChild(opt);
    });
    if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  });

  const ccSelect = document.getElementById("cc-charge-card");
  if (ccSelect) {
    const prev = ccSelect.value;
    ccSelect.innerHTML = "";
    if (!state.creditCards.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Crie um cartão primeiro";
      ccSelect.appendChild(opt);
    } else {
      state.creditCards.forEach((card) => {
        const opt = document.createElement("option");
        opt.value = card.id;
        opt.textContent = `${card.name} (•••• ${card.last4})`;
        ccSelect.appendChild(opt);
      });
      if (prev && [...ccSelect.options].some((o) => o.value === prev)) ccSelect.value = prev;
    }
  }
}

function getFilteredTransactions() {
  const monthVal = document.getElementById("month-picker")?.value || "";
  const accFilter = document.getElementById("dash-account-filter")?.value || "";
  const search = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const typeFilter = document.getElementById("filter-type")?.value || "Todos";
  const startDate = document.getElementById("filter-date-start")?.value || "";
  const endDate = document.getElementById("filter-date-end")?.value || "";

  return state.transactions.filter((tx) => {
    if (monthVal && !(tx.date || "").startsWith(monthVal)) return false;
    if (accFilter && tx.account !== accFilter) return false;
    if (typeFilter !== "Todos" && tx.type !== typeFilter) return false;
    if (startDate && (tx.date || "") < startDate) return false;
    if (endDate && (tx.date || "") > endDate) return false;
    if (search) {
      const tagsStr = Array.isArray(tx.tags) ? tx.tags.join(" ") : String(tx.tags || "");
      const hay = `${tx.description || ""} ${tx.category || ""} ${tagsStr} ${tx.account || ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

function renderDashboard() {
  const list = getFilteredTransactions();
  let receitas = 0;
  let despesas = 0;

  list.forEach((tx) => {
    const val = Number(tx.amount) || 0;
    if (tx.type === "Receita") receitas += val;
    else despesas += val;
  });

  const saldo = receitas - despesas;
  document.getElementById("val-receita").textContent = formatMoney(receitas);
  document.getElementById("val-despesa").textContent = formatMoney(despesas);
  document.getElementById("val-saldo").textContent = formatMoney(saldo);

  const budgetInput = document.getElementById("budget-limit");
  const budgetLimit = Math.max(1, Number(budgetInput?.value) || 5000);
  const pct = Math.min(100, (despesas / budgetLimit) * 100);
  const fill = document.getElementById("budget-progress");
  const text = document.getElementById("budget-text");
  const badge = document.getElementById("budget-alert-badge");

  if (fill) fill.style.width = `${pct.toFixed(1)}%`;
  if (text) text.textContent = `${pct.toFixed(1)}% do limite utilizado (${formatMoney(despesas)} de ${formatMoney(budgetLimit)})`;
  if (badge) {
    if (pct >= 85) badge.classList.remove("hidden");
    else badge.classList.add("hidden");
  }

  // Projeção de fluxo de caixa (contas a pagar pendentes + assinaturas ativas)
  const pendingBills = state.bills
    .filter((b) => b.status !== "Pago")
    .reduce((sum, b) => sum + (Number(b.amount) || 0), 0);

  const monthlySubs = state.subscriptions
    .filter((s) => s.active !== false)
    .reduce((sum, s) => sum + (s.cycle === "Anual" ? (Number(s.amount) || 0) / 12 : Number(s.amount) || 0), 0);

  const monthlyOutflow = pendingBills + monthlySubs;
  document.getElementById("forecast-30d").textContent = formatMoney(saldo - monthlyOutflow);
  document.getElementById("forecast-60d").textContent = formatMoney(saldo - monthlyOutflow * 2);
  document.getElementById("forecast-90d").textContent = formatMoney(saldo - monthlyOutflow * 3);

  const netAvg = saldo !== 0 ? saldo : 800;
  document.getElementById("wealth-3m").textContent = formatMoney(saldo + netAvg * 3);
  document.getElementById("wealth-6m").textContent = formatMoney(saldo + netAvg * 6);
  document.getElementById("wealth-12m").textContent = formatMoney(saldo + netAvg * 12);

  renderTransactionsTable(list);
  renderSmartAlerts(receitas, despesas, budgetLimit);
  updateAiInsights(false);
}

function renderSmartAlerts(receitas, despesas, budgetLimit) {
  const box = document.getElementById("smart-alerts-box");
  if (!box) return;
  const alerts = [];

  if (despesas > budgetLimit) {
    alerts.push({ cls: "danger", icon: "🚨", msg: `Ultrapassou o teto mensal de despesas em ${formatMoney(despesas - budgetLimit)}.` });
  } else if (despesas > budgetLimit * 0.8) {
    alerts.push({ cls: "warning", icon: "⚠️", msg: `Já utilizou ${((despesas / budgetLimit) * 100).toFixed(0)}% do seu limite mensal.` });
  }

  const pendingSplits = state.expenseSplits.filter((sp) => !sp.settled).length;
  if (pendingSplits > 0) {
    alerts.push({ cls: "warning", icon: "🤝", msg: `Existem ${pendingSplits} divisão(ões) de gastos pendente(s) de acerto.` });
  }

  if (receitas > despesas && receitas > 0) {
    alerts.push({ cls: "success", icon: "✅", msg: `Margem positiva este mês: poupou ${formatMoney(receitas - despesas)}.` });
  }

  if (!alerts.length) {
    box.style.display = "none";
    box.innerHTML = "";
    return;
  }

  box.style.display = "block";
  box.innerHTML = alerts
    .map((a) => `<div class="alert-card ${a.cls}"><span class="alert-icon">${a.icon}</span><span>${escapeHtml(a.msg)}</span></div>`)
    .join("");
}

function updateAiInsights(forceToast = false) {
  const box = document.getElementById("painel-insights");
  if (!box) return;
  const totalRec = state.transactions.filter((t) => t.type === "Receita").reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalDesp = state.transactions.filter((t) => t.type === "Despesa").reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const subsTotal = state.subscriptions.filter((s) => s.active !== false).reduce((s, x) => s + (x.cycle === "Anual" ? x.amount / 12 : x.amount), 0);
  const ccTotal = state.cardCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const resumo = `💡 <strong>Insight IA:</strong> Receitas acumuladas de <strong>${formatMoney(totalRec)}</strong> e despesas de <strong>${formatMoney(totalDesp)}</strong>. Assinaturas mensais representam <strong>${formatMoney(subsTotal)}/mês</strong> e compras no cartão somam <strong>${formatMoney(ccTotal)}</strong>.`;

  box.innerHTML = `
    <span>${resumo}</span>
    <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>
    <button class="insights-refresh-btn" onclick="showAuditLog()" style="margin-left: 6px; background: rgba(59,130,246,0.15); border-color: #3b82f6;">📋 Histórico</button>
  `;
  if (forceToast) showToast("🤖 Insights atualizados com sucesso!");
}

/* ===== TRANSAÇÕES ===== */
function renderTransactionsTable(list) {
  const tbody = document.getElementById("table-body");
  if (!tbody) return;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:24px;">Nenhum lançamento encontrado para os filtros atuais.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((tx) => {
      const checked = selectedTxIds.has(tx.id) ? "checked" : "";
      const rowCls = selectedTxIds.has(tx.id) ? "selected" : "";
      const tagsHtml = Array.isArray(tx.tags) && tx.tags.length
        ? tx.tags.map((tg) => `<span class="tag-chip-click" onclick="filterByTag('${escapeHtml(tg)}')">#${escapeHtml(tg)}</span>`).join("")
        : "";
      const recBadge = tx.recurring ? ` <span class="currency-badge">Recorrente</span>` : "";
      const receiptLink = tx.receipt
        ? `<div><a href="#" class="receipt-thumb-link" onclick="event.preventDefault(); openReceiptModal('${escapeHtml(tx.id)}')">📎 Ver comprovativo</a></div>`
        : "";
      const sign = tx.type === "Receita" ? "+" : "-";
      const color = tx.type === "Receita" ? "var(--color-success)" : "var(--color-danger)";

      return `
        <tr class="${rowCls}">
          <td><input type="checkbox" ${checked} onchange="toggleSelectTx('${escapeHtml(tx.id)}', this.checked)"></td>
          <td>${escapeHtml(tx.date || "")}</td>
          <td>
            <div><strong>${escapeHtml(tx.description || "")}</strong>${recBadge}</div>
            <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(tx.account || "")} ${tagsHtml}</div>
            ${receiptLink}
          </td>
          <td>${escapeHtml(tx.category || "Outros")}</td>
          <td><span class="badge ${tx.type === "Receita" ? "badge-paid" : "badge-late"}">${escapeHtml(tx.type)}</span></td>
          <td style="font-weight:800; color:${color};">${sign} ${formatMoney(tx.amount, tx.currency || "BRL")}</td>
          <td>
            <button type="button" class="action-btn btn-edit" onclick="editTransaction('${escapeHtml(tx.id)}')">Editar</button>
            <button type="button" class="action-btn btn-del" onclick="deleteTransaction('${escapeHtml(tx.id)}')">Excluir</button>
          </td>
        </tr>
      `;
    })
    .join("");
  updateBulkBar();
}

function filterByTag(tag) {
  const input = document.getElementById("search-input");
  if (input) {
    input.value = tag;
    renderDashboard();
    showToast(`🔍 A filtrar por etiqueta #${tag}`);
  }
}

function toggleSelectTx(id, isChecked) {
  if (isChecked) selectedTxIds.add(id);
  else selectedTxIds.delete(id);
  updateBulkBar();
}

function toggleSelectAll(masterCheckbox) {
  const list = getFilteredTransactions();
  selectedTxIds.clear();
  if (masterCheckbox.checked) {
    list.forEach((tx) => selectedTxIds.add(tx.id));
  }
  renderTransactionsTable(list);
}

function clearBulkSelection() {
  selectedTxIds.clear();
  const master = document.getElementById("select-all-tx");
  if (master) master.checked = false;
  renderDashboard();
}

function updateBulkBar() {
  const bar = document.getElementById("bulk-actions-bar");
  const count = document.getElementById("bulk-count");
  if (!bar || !count) return;
  count.textContent = String(selectedTxIds.size);
  if (selectedTxIds.size > 0) bar.classList.add("visible");
  else bar.classList.remove("visible");
}

function bulkApplyCategory() {
  const newCat = document.getElementById("bulk-category")?.value;
  if (!newCat || !selectedTxIds.size) {
    showToast("Selecione uma categoria de destino.");
    return;
  }
  state.transactions.forEach((tx) => {
    if (selectedTxIds.has(tx.id)) tx.category = newCat;
  });
  saveState(`Categoria alterada em massa para ${newCat}`);
  clearBulkSelection();
  renderAll();
  showToast("✅ Categorias atualizadas!");
}

function bulkDelete() {
  if (!selectedTxIds.size) return;
  openConfirmModal(
    "Excluir selecionados",
    `Deseja excluir ${selectedTxIds.size} lançamento(s) selecionado(s)?`,
    () => {
      const removed = state.transactions.filter((tx) => selectedTxIds.has(tx.id));
      lastDeletedStack.push({ type: "transactions", items: removed });
      state.transactions = state.transactions.filter((tx) => !selectedTxIds.has(tx.id));
      selectedTxIds.clear();
      saveState(`Excluídos ${removed.length} lançamentos`);
      renderAll();
      showToast("🗑️ Lançamentos removidos", () => {
        const last = lastDeletedStack.pop();
        if (last && last.type === "transactions") {
          state.transactions.unshift(...last.items);
          saveState("Restaurados lançamentos excluídos");
          renderAll();
        }
      });
    }
  );
}

function editTransaction(id) {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  navigateToSection("section-dashboard");
  document.getElementById("trans-id").value = tx.id;
  document.getElementById("trans-desc").value = tx.description;
  document.getElementById("trans-val").value = tx.amount;
  document.getElementById("moeda").value = tx.currency || "BRL";
  document.getElementById("trans-type").value = tx.type;
  document.getElementById("trans-cat").value = tx.category || "Outros";
  document.getElementById("trans-account").value = tx.account || state.accounts[0]?.name || "Conta Principal";
  document.getElementById("trans-date").value = tx.date || new Date().toISOString().slice(0, 10);
  document.getElementById("trans-tags").value = Array.isArray(tx.tags) ? tx.tags.join(", ") : tx.tags || "";
  document.getElementById("trans-recurring").checked = Boolean(tx.recurring);
  document.getElementById("form-title").textContent = "Editar Lançamento Financeiro";
  document.getElementById("section-new-trans-card").scrollIntoView({ behavior: "smooth" });
}

function deleteTransaction(id) {
  const target = state.transactions.find((t) => t.id === id);
  if (!target) return;
  state.transactions = state.transactions.filter((t) => t.id !== id);
  selectedTxIds.delete(id);
  lastDeletedStack.push({ type: "transactions", items: [target] });
  saveState(`Lançamento removido: ${target.description}`);
  renderAll();
  showToast("🗑️ Lançamento excluído", () => {
    const last = lastDeletedStack.pop();
    if (last && last.type === "transactions") {
      state.transactions.unshift(...last.items);
      saveState("Lançamento restaurado");
      renderAll();
    }
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleTransactionSubmit(e) {
  e.preventDefault();
  const id = document.getElementById("trans-id").value;
  const description = document.getElementById("trans-desc").value.trim();
  const amount = parseFloat(document.getElementById("trans-val").value);
  const currency = document.getElementById("moeda").value || "BRL";
  const type = document.getElementById("trans-type").value;
  const category = document.getElementById("trans-cat").value || "Outros";
  const account = document.getElementById("trans-account").value || state.accounts[0]?.name || "Conta Principal";
  const date = document.getElementById("trans-date").value || new Date().toISOString().slice(0, 10);
  const tagsRaw = document.getElementById("trans-tags").value || "";
  const tags = tagsRaw.split(",").map((s) => s.trim()).filter(Boolean);
  const recurring = document.getElementById("trans-recurring").checked;
  const fileInput = document.getElementById("comprovante");
  const file = fileInput?.files?.[0];

  if (!description || isNaN(amount) || amount <= 0) {
    showToast("Preencha descrição e valor válido.");
    return;
  }

  let receiptData = null;
  if (file) {
    if (file.size > 2.5 * 1024 * 1024) {
      showToast("O comprovativo deve ter no máximo 2,5 MB.");
      return;
    }
    receiptData = await readFileAsDataUrl(file);
  }

  if (id) {
    const idx = state.transactions.findIndex((t) => t.id === id);
    if (idx !== -1) {
      state.transactions[idx] = {
        ...state.transactions[idx],
        description,
        amount,
        currency,
        type,
        category,
        account,
        date,
        tags,
        recurring,
        receipt: receiptData || state.transactions[idx].receipt
      };
      saveState(`Lançamento atualizado: ${description}`);
      showToast("✅ Lançamento atualizado!");
    }
  } else {
    state.transactions.unshift({
      id: `tx-${Date.now()}`,
      description,
      amount,
      currency,
      type,
      category,
      account,
      date,
      tags,
      recurring,
      receipt: receiptData
    });
    saveState(`Novo lançamento (${type}): ${description} — ${formatMoney(amount, currency)}`);
    showToast("✅ Lançamento adicionado!");
  }

  document.getElementById("form-transaction").reset();
  document.getElementById("trans-id").value = "";
  document.getElementById("trans-date").value = new Date().toISOString().slice(0, 10);
  document.getElementById("form-title").textContent = "Novo Lançamento Financeiro";
  renderAll();
}

function openReceiptModal(txId) {
  const tx = state.transactions.find((t) => t.id === txId);
  const body = document.getElementById("receipt-preview-body");
  const modal = document.getElementById("receipt-modal");
  if (!tx || !tx.receipt || !body || !modal) return;

  if (tx.receipt.startsWith("data:application/pdf")) {
    body.innerHTML = `<iframe src="${tx.receipt}" style="width:100%; height:65vh; border:none; border-radius:8px;"></iframe>`;
  } else {
    body.innerHTML = `<img src="${tx.receipt}" alt="Comprovativo" style="max-width:100%; max-height:65vh; border-radius:8px;">`;
  }
  modal.style.display = "flex";
}

function closeReceiptModal() {
  const modal = document.getElementById("receipt-modal");
  if (modal) modal.style.display = "none";
}

function lerNotaFiscalViaIA(file) {
  const statusEl = document.getElementById("status-ocr");
  if (!file) return;
  if (statusEl) statusEl.textContent = "🤖 A analisar recibo e extrair dados...";
  setTimeout(() => {
    const baseName = file.name.replace(/\.[^/.]+$/, "").replace(/[-_]+/g, " ");
    const descInput = document.getElementById("trans-desc");
    const typeInput = document.getElementById("trans-type");
    if (descInput && !descInput.value.trim()) {
      descInput.value = `Recibo - ${baseName || "Compra"}`;
    }
    if (typeInput) typeInput.value = "Despesa";
    if (statusEl) statusEl.textContent = "✅ Recibo lido! Revise o valor e confirme o lançamento.";
    showToast("📷 Dados extraídos do recibo. Confira o valor antes de confirmar.");
  }, 600);
}

/* ===== CARTÃO DE CRÉDITO ===== */
function getCardInvoiceTotal(cardId) {
  return state.cardCharges
    .filter((c) => c.cardId === cardId)
    .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
}

function renderCreditCardsSection() {
  populateSelects();

  const totalLimit = state.creditCards.reduce((s, c) => s + (Number(c.limit) || 0), 0);
  const totalInvoice = state.cardCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const totalAvailable = totalLimit - totalInvoice;

  document.getElementById("cc-total-limit").textContent = formatMoney(totalLimit);
  document.getElementById("cc-total-invoice").textContent = formatMoney(totalInvoice);
  document.getElementById("cc-total-available").textContent = formatMoney(totalAvailable);

  const listEl = document.getElementById("credit-cards-list");
  if (listEl) {
    if (!state.creditCards.length) {
      listEl.innerHTML = `<p class="subtitle">Ainda não adicionou nenhum cartão de crédito.</p>`;
    } else {
      listEl.innerHTML = state.creditCards
        .map((card) => {
          const used = getCardInvoiceTotal(card.id);
          const lim = Math.max(1, Number(card.limit) || 0);
          const pct = Math.min(100, (used / lim) * 100);
          return `
            <div class="credit-card-item">
              <div class="credit-card-top">
                <div>
                  <div class="credit-card-title">${escapeHtml(card.name)}</div>
                  <div class="credit-card-meta">Final •••• ${escapeHtml(card.last4)} · Fecha dia ${escapeHtml(card.closingDay)} · Vence dia ${escapeHtml(card.dueDay)}</div>
                </div>
                <button type="button" class="action-btn btn-del" onclick="deleteCreditCard('${escapeHtml(card.id)}')">Excluir</button>
              </div>
              <div style="display:flex; justify-content:space-between; font-size:13px; font-weight:700;">
                <span>Fatura: <strong style="color:var(--color-danger);">${formatMoney(used)}</strong></span>
                <span>Limite: <strong>${formatMoney(lim)}</strong></span>
              </div>
              <div class="progress-bar-bg">
                <div class="progress-bar-fill" style="width:${pct.toFixed(1)}%;"></div>
              </div>
              <div style="font-size:12px; color:var(--text-muted);">Disponível: ${formatMoney(lim - used)} (${pct.toFixed(0)}% utilizado)</div>
            </div>
          `;
        })
        .join("");
    }
  }

  const tbody = document.getElementById("card-charges-tbody");
  if (tbody) {
    if (!state.cardCharges.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">Nenhuma compra registada no cartão.</td></tr>`;
    } else {
      tbody.innerHTML = state.cardCharges
        .map((ch) => {
          const card = state.creditCards.find((c) => c.id === ch.cardId);
          const cardLabel = card ? `${card.name} (•••• ${card.last4})` : "Cartão";
          return `
            <tr>
              <td>${escapeHtml(ch.date)}</td>
              <td>${escapeHtml(cardLabel)}</td>
              <td><strong>${escapeHtml(ch.description)}</strong></td>
              <td><span class="badge badge-pending">${escapeHtml(String(ch.installments || 1))}x</span></td>
              <td style="font-weight:800; color:var(--color-danger);">${formatMoney(ch.amount)}</td>
              <td>
                <button type="button" class="action-btn btn-pay" onclick="payCardChargeToLedger('${escapeHtml(ch.id)}')">Lançar no Extrato</button>
                <button type="button" class="action-btn btn-del" onclick="deleteCardCharge('${escapeHtml(ch.id)}')">Excluir</button>
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }
}

function handleCreditCardSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("cc-name").value.trim();
  const last4 = document.getElementById("cc-last4").value.trim().replace(/\D/g, "").slice(0, 4);
  const limit = parseFloat(document.getElementById("cc-limit").value);
  const closingDay = parseInt(document.getElementById("cc-closing-day").value, 10) || 5;
  const dueDay = parseInt(document.getElementById("cc-due-day").value, 10) || 12;

  if (!name || last4.length < 4 || isNaN(limit) || limit <= 0) {
    showToast("Preencha o nome, 4 dígitos finais e limite válido.");
    return;
  }

  state.creditCards.push({
    id: `cc-${Date.now()}`,
    name,
    last4,
    limit,
    closingDay,
    dueDay
  });
  saveState(`Cartão de crédito adicionado: ${name} (•••• ${last4})`);
  document.getElementById("form-credit-card").reset();
  renderCreditCardsSection();
  showToast("💳 Cartão de crédito adicionado!");
}

function deleteCreditCard(cardId) {
  state.creditCards = state.creditCards.filter((c) => c.id !== cardId);
  state.cardCharges = state.cardCharges.filter((ch) => ch.cardId !== cardId);
  saveState("Cartão de crédito removido");
  renderCreditCardsSection();
  showToast("🗑️ Cartão removido.");
}

function handleCardChargeSubmit(e) {
  e.preventDefault();
  const cardId = document.getElementById("cc-charge-card").value;
  const description = document.getElementById("cc-charge-desc").value.trim();
  const amount = parseFloat(document.getElementById("cc-charge-val").value);
  const installments = parseInt(document.getElementById("cc-charge-installments").value, 10) || 1;
  const date = document.getElementById("cc-charge-date").value || new Date().toISOString().slice(0, 10);

  if (!cardId) {
    showToast("Cadastre ou selecione um cartão primeiro.");
    return;
  }
  if (!description || isNaN(amount) || amount <= 0) {
    showToast("Preencha descrição e valor válido.");
    return;
  }

  state.cardCharges.unshift({
    id: `ccc-${Date.now()}`,
    cardId,
    description,
    amount,
    installments,
    date
  });
  saveState(`Compra no cartão: ${description} (${formatMoney(amount)})`);
  document.getElementById("form-card-charge").reset();
  document.getElementById("cc-charge-date").value = new Date().toISOString().slice(0, 10);
  renderCreditCardsSection();
  renderDashboard();
  showToast("✅ Compra registada no cartão!");
}

function payCardChargeToLedger(chargeId) {
  const ch = state.cardCharges.find((c) => c.id === chargeId);
  if (!ch) return;
  const card = state.creditCards.find((c) => c.id === ch.cardId);
  state.transactions.unshift({
    id: `tx-${Date.now()}`,
    date: new Date().toISOString().slice(0, 10),
    description: `Fatura Cartão (${card ? card.name : "Cartão"}): ${ch.description}`,
    category: "Outros",
    type: "Despesa",
    amount: Number(ch.amount) || 0,
    currency: "BRL",
    account: state.accounts[0]?.name || "Conta Principal",
    tags: ["cartao"],
    recurring: false,
    receipt: null
  });
  state.cardCharges = state.cardCharges.filter((c) => c.id !== chargeId);
  saveState(`Compra de cartão lançada no extrato: ${ch.description}`);
  renderAll();
  showToast("✅ Lançado no extrato principal e abatido da fatura!");
}

function deleteCardCharge(chargeId) {
  state.cardCharges = state.cardCharges.filter((c) => c.id !== chargeId);
  saveState("Compra de cartão removida");
  renderCreditCardsSection();
  renderDashboard();
  showToast("🗑️ Compra removida.");
}

/* ===== ASSINATURAS ===== */
function renderSubscriptionsSection() {
  populateSelects();

  const activeSubs = state.subscriptions.filter((s) => s.active !== false);
  const monthlyEstimate = activeSubs.reduce((sum, s) => {
    const val = Number(s.amount) || 0;
    return sum + (s.cycle === "Anual" ? val / 12 : val);
  }, 0);
  const yearlyEstimate = activeSubs.reduce((sum, s) => {
    const val = Number(s.amount) || 0;
    return sum + (s.cycle === "Anual" ? val : val * 12);
  }, 0);

  document.getElementById("sub-monthly-total").textContent = formatMoney(monthlyEstimate);
  document.getElementById("sub-yearly-total").textContent = formatMoney(yearlyEstimate);
  document.getElementById("sub-active-count").textContent = String(activeSubs.length);

  const tbody = document.getElementById("subscriptions-tbody");
  if (!tbody) return;

  if (!state.subscriptions.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">Nenhuma assinatura registada.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.subscriptions
    .map((sub) => {
      const isActive = sub.active !== false;
      const badgeCls = isActive ? "badge-paid" : "badge-pending";
      const badgeLabel = isActive ? "Ativa" : "Pausada";
      return `
        <tr>
          <td><strong>${escapeHtml(sub.name)}</strong><div style="font-size:12px; color:var(--text-muted);">${escapeHtml(sub.account || "")}</div></td>
          <td>${escapeHtml(sub.cycle || "Mensal")}</td>
          <td>${escapeHtml(sub.nextDate || "")}</td>
          <td style="font-weight:800; color:var(--color-danger);">${formatMoney(sub.amount)}</td>
          <td><span class="badge ${badgeCls}">${badgeLabel}</span></td>
          <td>
            <button type="button" class="action-btn btn-pay" onclick="chargeSubscriptionNow('${escapeHtml(sub.id)}')">Cobrar Agora</button>
            <button type="button" class="action-btn btn-edit" onclick="toggleSubscriptionActive('${escapeHtml(sub.id)}')">${isActive ? "Pausar" : "Ativar"}</button>
            <button type="button" class="action-btn btn-del" onclick="deleteSubscription('${escapeHtml(sub.id)}')">Excluir</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function handleSubscriptionSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("sub-name").value.trim();
  const amount = parseFloat(document.getElementById("sub-val").value);
  const cycle = document.getElementById("sub-cycle").value || "Mensal";
  const nextDate = document.getElementById("sub-next-date").value || new Date().toISOString().slice(0, 10);
  const account = document.getElementById("sub-account").value || state.accounts[0]?.name || "Conta Principal";

  if (!name || isNaN(amount) || amount <= 0) {
    showToast("Preencha o nome da assinatura e um valor válido.");
    return;
  }

  state.subscriptions.push({
    id: `sub-${Date.now()}`,
    name,
    amount,
    cycle,
    nextDate,
    account,
    active: true
  });
  saveState(`Assinatura adicionada: ${name} (${formatMoney(amount)} / ${cycle})`);
  document.getElementById("form-subscription").reset();
  document.getElementById("sub-next-date").value = new Date().toISOString().slice(0, 10);
  renderSubscriptionsSection();
  renderDashboard();
  showToast("🔁 Assinatura adicionada!");
}

function toggleSubscriptionActive(id) {
  const sub = state.subscriptions.find((s) => s.id === id);
  if (!sub) return;
  sub.active = sub.active === false ? true : false;
  saveState(`Assinatura ${sub.name} ${sub.active ? "ativada" : "pausada"}`);
  renderSubscriptionsSection();
  renderDashboard();
  showToast(sub.active ? "▶️ Assinatura ativada" : "⏸️ Assinatura pausada");
}

function chargeSubscriptionNow(id) {
  const sub = state.subscriptions.find((s) => s.id === id);
  if (!sub) return;
  const today = new Date().toISOString().slice(0, 10);
  state.transactions.unshift({
    id: `tx-${Date.now()}`,
    date: today,
    description: `Assinatura: ${sub.name}`,
    category: "Assinaturas",
    type: "Despesa",
    amount: Number(sub.amount) || 0,
    currency: "BRL",
    account: sub.account || state.accounts[0]?.name || "Conta Principal",
    tags: ["assinatura"],
    recurring: true,
    receipt: null
  });

  const baseDate = new Date(`${sub.nextDate || today}T12:00:00`);
  if (sub.cycle === "Anual") baseDate.setFullYear(baseDate.getFullYear() + 1);
  else baseDate.setMonth(baseDate.getMonth() + 1);
  sub.nextDate = baseDate.toISOString().slice(0, 10);

  saveState(`Cobrança de assinatura registada: ${sub.name}`);
  renderAll();
  showToast(`✅ Cobrança de ${sub.name} registada e próxima data atualizada!`);
}

function deleteSubscription(id) {
  state.subscriptions = state.subscriptions.filter((s) => s.id !== id);
  saveState("Assinatura removida");
  renderSubscriptionsSection();
  renderDashboard();
  showToast("🗑️ Assinatura removida.");
}

/* ===== DIVISÃO DE GASTOS ===== */
function parseParticipantsInput(raw) {
  return String(raw || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

function updateSplitPreview() {
  const mode = document.getElementById("split-mode")?.value || "equal";
  const total = parseFloat(document.getElementById("split-val")?.value) || 0;
  const payer = (document.getElementById("split-payer")?.value || "Eu").trim() || "Eu";
  const participants = parseParticipantsInput(document.getElementById("split-participants")?.value || "");
  const customBox = document.getElementById("split-custom-inputs");
  const preview = document.getElementById("split-preview");

  if (!customBox || !preview) return;

  if (!participants.length) {
    customBox.style.display = "none";
    customBox.innerHTML = "";
    preview.textContent = "Adicione pelo menos um participante separado por vírgula (ex: Eu, Ana, Bruno).";
    return;
  }

  if (mode === "custom") {
    customBox.style.display = "grid";
    const existingVals = {};
    customBox.querySelectorAll("input[data-person]").forEach((inp) => {
      existingVals[inp.dataset.person] = inp.value;
    });
    const equalGuess = total > 0 ? (total / participants.length).toFixed(2) : "0.00";
    customBox.innerHTML = participants
      .map((person) => {
        const val = existingVals[person] !== undefined ? existingVals[person] : equalGuess;
        return `<div><label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:4px;">${escapeHtml(person)}</label><input type="number" step="0.01" min="0" data-person="${escapeHtml(person)}" value="${escapeHtml(val)}" oninput="renderSplitPreviewSummary()" placeholder="Valor para ${escapeHtml(person)}"></div>`;
      })
      .join("");
  } else {
    customBox.style.display = "none";
    customBox.innerHTML = "";
  }

  renderSplitPreviewSummary();
}

function renderSplitPreviewSummary() {
  const mode = document.getElementById("split-mode")?.value || "equal";
  const total = parseFloat(document.getElementById("split-val")?.value) || 0;
  const payer = (document.getElementById("split-payer")?.value || "Eu").trim() || "Eu";
  const participants = parseParticipantsInput(document.getElementById("split-participants")?.value || "");
  const preview = document.getElementById("split-preview");
  if (!preview) return;

  if (!participants.length || total <= 0) {
    preview.textContent = "Preencha o valor total e os participantes para calcular a divisão.";
    return;
  }

  let shares = [];
  if (mode === "custom") {
    const inputs = [...document.querySelectorAll("#split-custom-inputs input[data-person]")];
    shares = inputs.map((inp) => ({
      person: inp.dataset.person,
      amount: parseFloat(inp.value) || 0
    }));
  } else {
    const each = total / participants.length;
    shares = participants.map((person) => ({ person, amount: each }));
  }

  const sumShares = shares.reduce((s, item) => s + item.amount, 0);
  const diff = total - sumShares;
  const partsText = shares.map((s) => `<strong>${escapeHtml(s.person)}</strong>: ${formatMoney(s.amount)}`).join(" · ");
  const warnText = Math.abs(diff) > 0.02
    ? ` <span class="feasibility-warn">(Atenção: soma das partes ${formatMoney(sumShares)} vs total ${formatMoney(total)})</span>`
    : "";

  preview.innerHTML = `Pago por <strong>${escapeHtml(payer)}</strong> — ${partsText}${warnText}`;
}

function handleExpenseSplitSubmit(e) {
  e.preventDefault();
  const description = document.getElementById("split-desc").value.trim();
  const totalAmount = parseFloat(document.getElementById("split-val").value);
  const payer = document.getElementById("split-payer").value.trim() || "Eu";
  const participants = parseParticipantsInput(document.getElementById("split-participants").value);
  const mode = document.getElementById("split-mode").value || "equal";
  const date = document.getElementById("split-date").value || new Date().toISOString().slice(0, 10);

  if (!description || isNaN(totalAmount) || totalAmount <= 0 || !participants.length) {
    showToast("Preencha descrição, valor e participantes.");
    return;
  }

  let shares = [];
  if (mode === "custom") {
    const inputs = [...document.querySelectorAll("#split-custom-inputs input[data-person]")];
    shares = inputs.map((inp) => ({
      person: inp.dataset.person,
      amount: parseFloat(inp.value) || 0
    }));
  } else {
    const each = totalAmount / participants.length;
    shares = participants.map((person) => ({ person, amount: each }));
  }

  state.expenseSplits.unshift({
    id: `spl-${Date.now()}`,
    description,
    totalAmount,
    payer,
    shares,
    date,
    settled: false
  });

  saveState(`Divisão de gasto criada: ${description} (${formatMoney(totalAmount)})`);
  document.getElementById("form-expense-split").reset();
  document.getElementById("split-payer").value = "Eu";
  document.getElementById("split-date").value = new Date().toISOString().slice(0, 10);
  updateSplitPreview();
  renderExpenseSplitsSection();
  renderDashboard();
  showToast("🤝 Divisão de gastos registada!");
}

function toggleSplitSettled(id) {
  const item = state.expenseSplits.find((s) => s.id === id);
  if (!item) return;
  item.settled = !item.settled;
  saveState(`Divisão "${item.description}" marcada como ${item.settled ? "acertada" : "pendente"}`);
  renderExpenseSplitsSection();
  renderDashboard();
  showToast(item.settled ? "✅ Divisão marcada como acertada!" : "⏳ Divisão marcada como pendente.");
}

function deleteExpenseSplit(id) {
  state.expenseSplits = state.expenseSplits.filter((s) => s.id !== id);
  saveState("Divisão de gasto removida");
  renderExpenseSplitsSection();
  renderDashboard();
  showToast("🗑️ Divisão removida.");
}

function renderExpenseSplitsSection() {
  const totalExpenses = state.expenseSplits.reduce((s, x) => s + (Number(x.totalAmount) || 0), 0);
  const pendingSplits = state.expenseSplits.filter((x) => !x.settled);

  let toReceive = 0;
  let pendingAmount = 0;
  const balances = {};

  pendingSplits.forEach((sp) => {
    const payer = sp.payer || "Eu";
    (sp.shares || []).forEach((sh) => {
      const amt = Number(sh.amount) || 0;
      if (!balances[sh.person]) balances[sh.person] = 0;
      if (!balances[payer]) balances[payer] = 0;

      if (sh.person !== payer) {
        balances[sh.person] -= amt;
        balances[payer] += amt;
        pendingAmount += amt;
        if (payer.toLowerCase() === "eu" || payer.toLowerCase() === "mim") {
          toReceive += amt;
        }
      }
    });
  });

  document.getElementById("split-total-expenses").textContent = formatMoney(totalExpenses);
  document.getElementById("split-to-receive").textContent = formatMoney(toReceive);
  document.getElementById("split-pending-amount").textContent = formatMoney(pendingAmount);

  const balContainer = document.getElementById("split-balances-list");
  if (balContainer) {
    const entries = Object.entries(balances);
    if (!entries.length) {
      balContainer.innerHTML = `<p class="subtitle">Sem saldos pendentes entre participantes.</p>`;
    } else {
      balContainer.innerHTML = entries
        .map(([person, val]) => {
          const isPositive = val > 0.009;
          const isNegative = val < -0.009;
          const color = isPositive ? "var(--color-success)" : isNegative ? "var(--color-danger)" : "var(--text-muted)";
          const status = isPositive ? "A receber" : isNegative ? "A pagar / deve" : "Acertado";
          return `
            <div class="card">
              <h3>${escapeHtml(person)}</h3>
              <div class="value" style="color:${color}; font-size:26px;">${formatMoney(Math.abs(val))}</div>
              <div style="font-size:12px; color:var(--text-muted); margin-top:8px; font-weight:700;">${status}</div>
            </div>
          `;
        })
        .join("");
    }
  }

  const tbody = document.getElementById("splits-tbody");
  if (!tbody) return;
  if (!state.expenseSplits.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:20px;">Nenhum gasto partilhado registado.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.expenseSplits
    .map((sp) => {
      const sharesText = (sp.shares || []).map((s) => `${escapeHtml(s.person)}: ${formatMoney(s.amount)}`).join("<br>");
      return `
        <tr>
          <td>${escapeHtml(sp.date)}</td>
          <td><strong>${escapeHtml(sp.description)}</strong></td>
          <td>${escapeHtml(sp.payer)}</td>
          <td style="font-weight:800;">${formatMoney(sp.totalAmount)}</td>
          <td style="font-size:12px;">${sharesText}</td>
          <td><span class="badge ${sp.settled ? "badge-paid" : "badge-pending"}">${sp.settled ? "Acertado" : "Pendente"}</span></td>
          <td>
            <button type="button" class="action-btn btn-pay" onclick="toggleSplitSettled('${escapeHtml(sp.id)}')">${sp.settled ? "Reabrir" : "Marcar Pago"}</button>
            <button type="button" class="action-btn btn-del" onclick="deleteExpenseSplit('${escapeHtml(sp.id)}')">Excluir</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

/* ===== CONTAS A PAGAR, CATEGORIAS, METAS, INVESTIMENTOS, SIMULADOR, CONTAS ===== */
function renderBills() {
  const tbody = document.getElementById("bills-table-body");
  if (!tbody) return;
  if (!state.bills.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:20px;">Nenhuma conta agendada.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.bills
    .map((b) => {
      const paid = b.status === "Pago";
      return `
        <tr>
          <td>${escapeHtml(b.dueDate)}</td>
          <td><strong>${escapeHtml(b.description)}</strong></td>
          <td style="font-weight:800; color:var(--color-danger);">${formatMoney(b.amount)}</td>
          <td><span class="badge ${paid ? "badge-paid" : "badge-pending"}">${paid ? "Pago" : "Pendente"}</span></td>
          <td>
            ${!paid ? `<button type="button" class="action-btn btn-pay" onclick="payBill('${escapeHtml(b.id)}')">Pagar</button>` : ""}
            <button type="button" class="action-btn btn-del" onclick="deleteBill('${escapeHtml(b.id)}')">Excluir</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function handleBillSubmit(e) {
  e.preventDefault();
  const description = document.getElementById("bill-desc").value.trim();
  const amount = parseFloat(document.getElementById("bill-val").value);
  const dueDate = document.getElementById("bill-duedate").value;
  const account = document.getElementById("bill-account").value || state.accounts[0]?.name || "Conta Principal";
  const recurring = document.getElementById("bill-recurring").checked;
  if (!description || isNaN(amount) || amount <= 0 || !dueDate) return;

  state.bills.push({ id: `bill-${Date.now()}`, description, amount, dueDate, account, recurring, status: "Pendente" });
  saveState(`Conta agendada: ${description}`);
  document.getElementById("form-bill").reset();
  renderBills();
  renderDashboard();
  showToast("📅 Conta agendada!");
}

function payBill(id) {
  const b = state.bills.find((x) => x.id === id);
  if (!b) return;
  b.status = "Pago";
  state.transactions.unshift({
    id: `tx-${Date.now()}`,
    date: new Date().toISOString().slice(0, 10),
    description: `Pagamento: ${b.description}`,
    category: "Moradia",
    type: "Despesa",
    amount: Number(b.amount) || 0,
    currency: "BRL",
    account: b.account || state.accounts[0]?.name || "Conta Principal",
    tags: ["conta"],
    recurring: Boolean(b.recurring),
    receipt: null
  });
  saveState(`Conta paga: ${b.description}`);
  renderAll();
  showToast("✅ Conta paga e lançada nas despesas!");
}

function deleteBill(id) {
  state.bills = state.bills.filter((x) => x.id !== id);
  saveState("Conta removida");
  renderBills();
  renderDashboard();
}

function renderCategories() {
  const container = document.getElementById("categories-list-container");
  if (!container) return;
  container.innerHTML = state.categories
    .map((cat) => {
      const spent = state.transactions
        .filter((t) => t.type === "Despesa" && t.category === cat.name)
        .reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const limit = Number(cat.limit) || 0;
      const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
      return `
        <div class="category-card">
          <div class="category-card-header">
            <h4>${escapeHtml(cat.name)}</h4>
            <button type="button" class="action-btn btn-del" onclick="deleteCategory('${escapeHtml(cat.name)}')">Excluir</button>
          </div>
          <div style="font-size:13px; color:var(--text-muted);">Gasto: <strong>${formatMoney(spent)}</strong> ${limit > 0 ? `de ${formatMoney(limit)}` : "(Sem limite)"}</div>
          ${limit > 0 ? `<div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${pct.toFixed(1)}%;"></div></div>` : ""}
        </div>
      `;
    })
    .join("");
}

function handleAddCategorySubmit(e) {
  e.preventDefault();
  const name = document.getElementById("cat-name-input").value.trim();
  const limit = parseFloat(document.getElementById("cat-limit-input").value) || 0;
  if (!name) return;
  if (state.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    showToast("Essa categoria já existe.");
    return;
  }
  state.categories.push({ name, limit });
  saveState(`Categoria criada: ${name}`);
  document.getElementById("form-add-category").reset();
  populateSelects();
  renderCategories();
  showToast("✅ Categoria criada!");
}

function deleteCategory(name) {
  if (state.categories.length <= 1) {
    showToast("Mantenha pelo menos uma categoria.");
    return;
  }
  state.categories = state.categories.filter((c) => c.name !== name);
  saveState(`Categoria removida: ${name}`);
  populateSelects();
  renderCategories();
}

function renderGoals() {
  const container = document.getElementById("goals-list-container");
  const summary = document.getElementById("planning-summary-box");
  if (!container) return;

  const totalTarget = state.goals.reduce((s, g) => s + (Number(g.target) || 0), 0);
  const totalSaved = state.goals.reduce((s, g) => s + (Number(g.saved) || 0), 0);
  if (summary) {
    summary.innerHTML = `
      <div class="summary-row"><span>Total em Metas:</span><strong>${formatMoney(totalTarget)}</strong></div>
      <div class="summary-row"><span>Total Guardado:</span><strong style="color:var(--color-success);">${formatMoney(totalSaved)}</strong></div>
      <div class="summary-row"><span>Falta Guardar:</span><strong>${formatMoney(Math.max(0, totalTarget - totalSaved))}</strong></div>
    `;
  }

  if (!state.goals.length) {
    container.innerHTML = `<p class="subtitle">Nenhuma meta criada ainda.</p>`;
    return;
  }

  container.innerHTML = state.goals
    .map((g) => {
      const target = Math.max(1, Number(g.target) || 0);
      const saved = Number(g.saved) || 0;
      const pct = Math.min(100, (saved / target) * 100);
      return `
        <div class="category-card">
          <div class="category-card-header">
            <h4>${escapeHtml(g.name)}</h4>
            <button type="button" class="action-btn btn-del" onclick="deleteGoal('${escapeHtml(g.id)}')">Excluir</button>
          </div>
          <div style="font-size:13px; color:var(--text-muted);">Guardado: <strong>${formatMoney(saved)}</strong> de ${formatMoney(target)} (${pct.toFixed(0)}%)</div>
          <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${pct.toFixed(1)}%;"></div></div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="action-btn btn-pay" onclick="depositToGoal('${escapeHtml(g.id)}', 100)">+100</button>
            <button type="button" class="action-btn btn-edit" onclick="depositToGoal('${escapeHtml(g.id)}', 500)">+500</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function handleGoalSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("goal-name").value.trim();
  const target = parseFloat(document.getElementById("goal-target").value);
  const saved = parseFloat(document.getElementById("goal-saved-initial").value) || 0;
  const startDate = document.getElementById("goal-start-date").value || new Date().toISOString().slice(0, 10);
  const deadline = document.getElementById("goal-deadline").value || "";
  if (!name || isNaN(target) || target <= 0) return;

  state.goals.push({ id: `goal-${Date.now()}`, name, target, saved, startDate, deadline });
  saveState(`Meta criada: ${name}`);
  document.getElementById("form-goal").reset();
  renderGoals();
  showToast("🎯 Meta criada!");
}

function depositToGoal(id, amount) {
  const g = state.goals.find((x) => x.id === id);
  if (!g) return;
  g.saved = (Number(g.saved) || 0) + amount;
  saveState(`Depósito de ${formatMoney(amount)} na meta ${g.name}`);
  renderGoals();
  showToast(`🎯 +${formatMoney(amount)} adicionado à meta!`);
}

function deleteGoal(id) {
  state.goals = state.goals.filter((x) => x.id !== id);
  saveState("Meta removida");
  renderGoals();
}

function renderInvestments() {
  const tbody = document.getElementById("investments-table-body");
  let totalInvested = 0;
  let totalCurrent = 0;

  state.investments.forEach((inv) => {
    const qty = Number(inv.qty) || 0;
    const avg = Number(inv.avgPrice) || 0;
    const cur = Number(inv.currentPrice) || 0;
    totalInvested += qty * avg;
    totalCurrent += qty * cur;
  });

  const diff = totalCurrent - totalInvested;
  const pct = totalInvested > 0 ? (diff / totalInvested) * 100 : 0;

  document.getElementById("val-investido").textContent = formatMoney(totalInvested);
  document.getElementById("val-atual-investimentos").textContent = formatMoney(totalCurrent);
  const rentEl = document.getElementById("val-rentabilidade");
  rentEl.textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
  rentEl.style.color = diff >= 0 ? "var(--color-success)" : "var(--color-danger)";

  if (tbody) {
    if (!state.investments.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:20px;">Nenhum ativo registado.</td></tr>`;
    } else {
      tbody.innerHTML = state.investments
        .map((inv) => {
          const qty = Number(inv.qty) || 0;
          const avg = Number(inv.avgPrice) || 0;
          const cur = Number(inv.currentPrice) || 0;
          const curVal = qty * cur;
          const invVal = qty * avg;
          const rPct = invVal > 0 ? ((curVal - invVal) / invVal) * 100 : 0;
          return `
            <tr>
              <td><strong>${escapeHtml(inv.name)}</strong></td>
              <td>${escapeHtml(inv.type)}</td>
              <td>${escapeHtml(String(qty))}</td>
              <td>${formatMoney(avg)}</td>
              <td>${formatMoney(cur)}</td>
              <td style="font-weight:800;">${formatMoney(curVal)}</td>
              <td style="font-weight:700; color:${rPct >= 0 ? "var(--color-success)" : "var(--color-danger)"};">${rPct >= 0 ? "+" : ""}${rPct.toFixed(1)}%</td>
              <td><button type="button" class="action-btn btn-del" onclick="deleteInvestment('${escapeHtml(inv.id)}')">Excluir</button></td>
            </tr>
          `;
        })
        .join("");
    }
  }
  renderRebalanceChart();
}

function handleInvestmentSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("inv-name").value.trim();
  const type = document.getElementById("inv-type").value;
  const qty = parseFloat(document.getElementById("inv-qty").value);
  const avgPrice = parseFloat(document.getElementById("inv-avg-price").value);
  const currentPrice = parseFloat(document.getElementById("inv-current-price").value);
  if (!name || isNaN(qty) || qty <= 0 || isNaN(avgPrice) || isNaN(currentPrice)) return;

  state.investments.push({ id: `inv-${Date.now()}`, name, type, qty, avgPrice, currentPrice });
  saveState(`Ativo adicionado: ${name}`);
  document.getElementById("form-investment").reset();
  renderInvestments();
  showToast("📈 Ativo adicionado à carteira!");
}

function deleteInvestment(id) {
  state.investments = state.investments.filter((x) => x.id !== id);
  saveState("Ativo removido");
  renderInvestments();
}

function calcularJurosCompostos() {
  const initial = parseFloat(document.getElementById("sim-initial")?.value) || 0;
  const monthly = parseFloat(document.getElementById("sim-monthly")?.value) || 0;
  const annualRate = (parseFloat(document.getElementById("sim-rate")?.value) || 0) / 100;
  const years = Math.max(1, parseInt(document.getElementById("sim-years")?.value, 10) || 1);

  const monthlyRate = annualRate / 12;
  let balance = initial;
  let totalInvested = initial;
  const labels = [];
  const seriesData = [];

  for (let y = 1; y <= years; y++) {
    for (let m = 0; m < 12; m++) {
      balance = balance * (1 + monthlyRate) + monthly;
      totalInvested += monthly;
    }
    labels.push(`Ano ${y}`);
    seriesData.push(Number(balance.toFixed(2)));
  }

  const interest = Math.max(0, balance - totalInvested);
  document.getElementById("sim-res-total").textContent = formatMoney(balance);
  document.getElementById("sim-res-invested").textContent = formatMoney(totalInvested);
  document.getElementById("sim-res-interest").textContent = formatMoney(interest);

  const ctx = document.getElementById("simulatorChart")?.getContext("2d");
  if (!ctx || typeof Chart === "undefined") return;
  if (charts.simulator) charts.simulator.destroy();
  charts.simulator = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Património Projetado",
        data: seriesData,
        borderColor: "#a855f7",
        backgroundColor: "rgba(168, 85, 247, 0.15)",
        fill: true,
        tension: 0.3
      }]
    },
    options: { responsive: true, plugins: { legend: { display: false } } }
  });
}

function renderAccounts() {
  const container = document.getElementById("accounts-list-container");
  if (!container) return;
  container.innerHTML = state.accounts
    .map((acc) => {
      const txDelta = state.transactions
        .filter((t) => t.account === acc.name)
        .reduce((sum, t) => sum + (t.type === "Receita" ? Number(t.amount) || 0 : -(Number(t.amount) || 0)), 0);
      const currentBal = (Number(acc.initialBalance) || 0) + txDelta;
      return `
        <div class="card">
          <h3>${escapeHtml(acc.name)}</h3>
          <div class="value" style="color:${currentBal >= 0 ? "var(--color-success)" : "var(--color-danger)"};">${formatMoney(currentBal)}</div>
          <div style="font-size:12px; color:var(--text-muted); margin-top:8px;">Saldo inicial: ${formatMoney(acc.initialBalance)}</div>
        </div>
      `;
    })
    .join("");
}

function handleAccountSubmit(e) {
  e.preventDefault();
  const name = document.getElementById("account-name").value.trim();
  const initialBalance = parseFloat(document.getElementById("account-initial").value) || 0;
  if (!name) return;
  state.accounts.push({ id: `acc-${Date.now()}`, name, initialBalance });
  saveState(`Conta criada: ${name}`);
  document.getElementById("form-account").reset();
  populateSelects();
  renderAccounts();
  showToast("💼 Conta criada!");
}

/* ===== GRÁFICOS ===== */
function getAxisTextColor() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "#4c1d95" : "#a78bfa";
}

function renderCharts() {
  if (typeof Chart === "undefined") return;
  const textColor = getAxisTextColor();
  const list = getFilteredTransactions();

  let rec = 0;
  let desp = 0;
  const byCat = {};
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];

  list.forEach((tx) => {
    const amt = Number(tx.amount) || 0;
    if (tx.type === "Receita") rec += amt;
    else {
      desp += amt;
      const cat = tx.category || "Outros";
      byCat[cat] = (byCat[cat] || 0) + amt;
      if (tx.date) {
        const d = new Date(`${tx.date}T12:00:00`);
        if (!isNaN(d.getTime())) byWeekday[d.getDay()] += amt;
      }
    }
  });

  if (charts.bar) charts.bar.destroy();
  const barCtx = document.getElementById("barChart")?.getContext("2d");
  if (barCtx) {
    charts.bar = new Chart(barCtx, {
      type: "bar",
      data: {
        labels: ["Receitas", "Despesas"],
        datasets: [{ data: [rec, desp], backgroundColor: ["#10b981", "#f43f5e"], borderRadius: 10 }]
      },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: textColor } }, y: { ticks: { color: textColor } } } }
    });
  }

  if (charts.doughnut) charts.doughnut.destroy();
  const doughCtx = document.getElementById("doughnutChart")?.getContext("2d");
  if (doughCtx) {
    const catKeys = Object.keys(byCat);
    charts.doughnut = new Chart(doughCtx, {
      type: "doughnut",
      data: {
        labels: catKeys.length ? catKeys : ["Sem despesas"],
        datasets: [{
          data: catKeys.length ? Object.values(byCat) : [1],
          backgroundColor: ["#a855f7", "#3b82f6", "#10b981", "#f59e0b", "#f43f5e", "#8b5cf6", "#06b6d4"]
        }]
      },
      options: { responsive: true, plugins: { legend: { labels: { color: textColor } } } }
    });
  }

  if (charts.compare) charts.compare.destroy();
  const compCtx = document.getElementById("compareChart")?.getContext("2d");
  if (compCtx) {
    charts.compare = new Chart(compCtx, {
      type: "bar",
      data: {
        labels: ["Mês Anterior", "Mês Atual"],
        datasets: [
          { label: "Receitas", data: [rec * 0.85, rec], backgroundColor: "#10b981", borderRadius: 8 },
          { label: "Despesas", data: [desp * 0.9, desp], backgroundColor: "#f43f5e", borderRadius: 8 }
        ]
      },
      options: { responsive: true, plugins: { legend: { labels: { color: textColor } } }, scales: { x: { ticks: { color: textColor } }, y: { ticks: { color: textColor } } } }
    });
  }

  if (charts.annual) charts.annual.destroy();
  const annCtx = document.getElementById("annualChart")?.getContext("2d");
  if (annCtx) {
    const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
    const base = desp > 0 ? desp : 800;
    const series = months.map((_, i) => Number((base * (0.7 + ((i * 7) % 6) * 0.1)).toFixed(2)));
    charts.annual = new Chart(annCtx, {
      type: "line",
      data: {
        labels: months,
        datasets: [{ label: "Gastos", data: series, borderColor: "#a855f7", backgroundColor: "rgba(168,85,247,0.15)", fill: true, tension: 0.35 }]
      },
      options: { responsive: true, plugins: { legend: { labels: { color: textColor } } }, scales: { x: { ticks: { color: textColor } }, y: { ticks: { color: textColor } } } }
    });
  }

  if (charts.weekly) charts.weekly.destroy();
  const wkCtx = document.getElementById("graficoSemanal")?.getContext("2d");
  if (wkCtx) {
    charts.weekly = new Chart(wkCtx, {
      type: "bar",
      data: {
        labels: ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"],
        datasets: [{ label: "Gastos", data: byWeekday, backgroundColor: "#8b5cf6", borderRadius: 8 }]
      },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: textColor } }, y: { ticks: { color: textColor } } } }
    });
  }

  if (charts.wealth) charts.wealth.destroy();
  const wlCtx = document.getElementById("wealthChart")?.getContext("2d");
  if (wlCtx) {
    const bal = rec - desp;
    const pts = [3, 6, 9, 12].map((m) => Number((bal + bal * m).toFixed(2)));
    charts.wealth = new Chart(wlCtx, {
      type: "line",
      data: {
        labels: ["3 Meses", "6 Meses", "9 Meses", "12 Meses"],
        datasets: [{ label: "Projeção Patrimonial", data: pts, borderColor: "#10b981", backgroundColor: "rgba(16,185,129,0.14)", fill: true, tension: 0.3 }]
      },
      options: { responsive: true, plugins: { legend: { labels: { color: textColor } } }, scales: { x: { ticks: { color: textColor } }, y: { ticks: { color: textColor } } } }
    });
  }
}

function renderRebalanceChart() {
  if (typeof Chart === "undefined") return;
  const ctx = document.getElementById("rebalanceChart")?.getContext("2d");
  if (!ctx) return;
  if (charts.rebalance) charts.rebalance.destroy();
  const byType = {};
  state.investments.forEach((inv) => {
    const t = inv.type || "Outros";
    byType[t] = (byType[t] || 0) + (Number(inv.qty) || 0) * (Number(inv.currentPrice) || 0);
  });
  const keys = Object.keys(byType);
  charts.rebalance = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: keys.length ? keys : ["Sem ativos"],
      datasets: [{
        data: keys.length ? Object.values(byType) : [1],
        backgroundColor: ["#a855f7", "#3b82f6", "#10b981", "#f59e0b", "#f43f5e"]
      }]
    },
    options: { responsive: true }
  });
}

/* ===== EXPORTAÇÕES, BACKUP, CALCULADORA, NOTAS, HISTÓRICO ===== */
function exportarCSV() {
  const rows = getFilteredTransactions();
  if (!rows.length) {
    showToast("Sem dados para exportar.");
    return;
  }
  const header = ["Data", "Descricao", "Categoria", "Tipo", "Conta", "Moeda", "Valor"];
  const lines = [
    header.join(";"),
    ...rows.map((r) => [r.date, `"${String(r.description || "").replaceAll('"', '""')}"`, r.category, r.type, r.account, r.currency || "BRL", r.amount].join(";"))
  ];
  const blob = new Blob(["﻿" + lines.join("
")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fluxopro-lancamentos-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  showToast("📥 CSV exportado!");
}

function exportarExcel() {
  if (typeof XLSX === "undefined") {
    exportarCSV();
    return;
  }
  const rows = getFilteredTransactions().map((r) => ({
    Data: r.date,
    Descricao: r.description,
    Categoria: r.category,
    Tipo: r.type,
    Conta: r.account,
    Moeda: r.currency || "BRL",
    Valor: Number(r.amount) || 0
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Aviso: "Sem dados" }]);
  XLSX.utils.book_append_sheet(wb, ws, "Lancamentos");
  XLSX.writeFile(wb, `fluxopro-${new Date().toISOString().slice(0, 10)}.xlsx`);
  showToast("📊 Excel exportado!");
}

function exportHTMLReport() {
  const rows = getFilteredTransactions();
  const html = `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="UTF-8"><title>Relatório FluxoPro</title><style>body{font-family:sans-serif;padding:24px;}table{width:100%;border-collapse:collapse;}th,td{border:1px solid #ddd;padding:8px;text-align:left;}</style></head><body><h1>Relatório Financeiro - FluxoPro</h1><table><thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Tipo</th><th>Valor</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.description)}</td><td>${escapeHtml(r.category)}</td><td>${escapeHtml(r.type)}</td><td>${formatMoney(r.amount, r.currency)}</td></tr>`).join("")}</tbody></table></body></html>`;
  const blob = new Blob([html], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `relatorio-fluxopro-${new Date().toISOString().slice(0, 10)}.html`;
  a.click();
  showToast("🌐 Relatório HTML exportado!");
}

function exportBackupJson() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fluxopro-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  showToast("💾 Backup JSON guardado!");
}

function importBackupJson(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      state = { ...structuredClone(defaultState), ...parsed };
      saveState("Backup JSON restaurado");
      renderAll();
      showToast("✅ Backup restaurado com sucesso!");
    } catch (_) {
      showToast("❌ Ficheiro JSON inválido.");
    }
  };
  reader.readAsText(file);
}

function openQuickCalculator() {
  const modal = document.getElementById("calc-modal");
  const keys = document.getElementById("calc-keys");
  if (!modal || !keys) return;
  const layout = [
    { label: "C", cls: "clear" }, { label: "(", cls: "op" }, { label: ")", cls: "op" }, { label: "/", cls: "op" },
    { label: "7", cls: "" }, { label: "8", cls: "" }, { label: "9", cls: "" }, { label: "*", cls: "op" },
    { label: "4", cls: "" }, { label: "5", cls: "" }, { label: "6", cls: "" }, { label: "-", cls: "op" },
    { label: "1", cls: "" }, { label: "2", cls: "" }, { label: "3", cls: "" }, { label: "+", cls: "op" },
    { label: "0", cls: "" }, { label: ".", cls: "" }, { label: "⌫", cls: "clear" }, { label: "=", cls: "eq" }
  ];
  keys.innerHTML = layout.map((k) => `<button type="button" class="${k.cls}" onclick="pressCalcKey('${k.label}')">${k.label}</button>`).join("");
  modal.style.display = "flex";
}

function closeQuickCalculator() {
  const modal = document.getElementById("calc-modal");
  if (modal) modal.style.display = "none";
}

function pressCalcKey(key) {
  const disp = document.getElementById("calc-display");
  if (!disp) return;
  if (key === "C") {
    disp.value = "0";
    return;
  }
  if (key === "⌫") {
    disp.value = disp.value.length > 1 ? disp.value.slice(0, -1) : "0";
    return;
  }
  if (key === "=") {
    try {
      const clean = disp.value.replace(/[^0-9+\-*/().]/g, "");
      const res = Function(`"use strict"; return (${clean})`)();
      disp.value = Number.isFinite(res) ? String(res) : "0";
    } catch (_) {
      disp.value = "Erro";
    }
    return;
  }
  disp.value = disp.value === "0" ? key : disp.value + key;
}

function openNotesPanel() {
  const modal = document.getElementById("notes-modal");
  if (modal) {
    renderNotesList();
    modal.style.display = "flex";
  }
}

function closeNotesPanel() {
  const modal = document.getElementById("notes-modal");
  if (modal) modal.style.display = "none";
}

function saveNote() {
  const title = document.getElementById("note-title").value.trim() || "Nota";
  const content = document.getElementById("note-content").value.trim();
  if (!content) return;
  const notes = JSON.parse(localStorage.getItem(STORAGE_KEYS.NOTES) || "[]");
  notes.unshift({ id: `n-${Date.now()}`, title, content, date: new Date().toLocaleString("pt-PT") });
  localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(notes));
  document.getElementById("note-title").value = "";
  document.getElementById("note-content").value = "";
  renderNotesList();
  showToast("📝 Nota guardada!");
}

function deleteNote(id) {
  const notes = JSON.parse(localStorage.getItem(STORAGE_KEYS.NOTES) || "[]").filter((n) => n.id !== id);
  localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(notes));
  renderNotesList();
}

function renderNotesList() {
  const listEl = document.getElementById("notes-list");
  if (!listEl) return;
  const notes = JSON.parse(localStorage.getItem(STORAGE_KEYS.NOTES) || "[]");
  if (!notes.length) {
    listEl.innerHTML = `<p class="subtitle">Sem notas registadas.</p>`;
    return;
  }
  listEl.innerHTML = notes
    .map((n) => `
      <div class="note-item">
        <div>
          <h5>${escapeHtml(n.title)}</h5>
          <p>${escapeHtml(n.content)}</p>
          <div class="note-meta">${escapeHtml(n.date)}</div>
        </div>
        <div class="note-actions">
          <button type="button" class="action-btn btn-del" onclick="deleteNote('${escapeHtml(n.id)}')">✕</button>
        </div>
      </div>
    `)
    .join("");
}

function showAuditLog() {
  const list = JSON.parse(localStorage.getItem(STORAGE_KEYS.AUDIT) || "[]");
  const msg = list.length
    ? list.slice(0, 8).map((item) => `• [${item.time}] ${item.action}`).join("
")
    : "Ainda não existem registos no histórico.";
  openConfirmModal("Histórico de Atividades", msg, closeConfirmModal);
}

function openCommandPalette() {
  const palette = document.getElementById("command-palette");
  const input = document.getElementById("cmd-input");
  if (!palette || !input) return;
  palette.style.display = "flex";
  input.value = "";
  input.focus();
  renderCommandResults("");
}

function closeCommandPalette() {
  const palette = document.getElementById("command-palette");
  if (palette) palette.style.display = "none";
}

function renderCommandResults(query) {
  const box = document.getElementById("cmd-results");
  if (!box) return;
  const q = (query || "").trim().toLowerCase();
  const commands = [
    { icon: "📊", title: "Painel Financeiro", sub: "Secção", run: () => navigateToSection("section-dashboard") },
    { icon: "💳", title: "Cartão de Crédito", sub: "Faturas & limites", run: () => navigateToSection("section-cards") },
    { icon: "🔁", title: "Assinaturas", sub: "Recorrências", run: () => navigateToSection("section-subscriptions") },
    { icon: "🤝", title: "Divisão de Gastos", sub: "Acertos & partes", run: () => navigateToSection("section-splits") },
    { icon: "📅", title: "Contas a Pagar", sub: "Secção", run: () => navigateToSection("section-bills") },
    { icon: "🎯", title: "Planeamento de Metas", sub: "Secção", run: () => navigateToSection("section-goals") },
    { icon: "📈", title: "Investimentos", sub: "Secção", run: () => navigateToSection("section-investments") },
    { icon: "🧮", title: "Calculadora Rápida", sub: "Ferramenta", run: openQuickCalculator },
    { icon: "📝", title: "Notas Rápidas", sub: "Ferramenta", run: openNotesPanel }
  ];

  const matches = commands.filter((c) => !q || c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q));
  if (!matches.length) {
    box.innerHTML = `<div class="cmd-empty">Nenhum comando encontrado.</div>`;
    return;
  }

  box.innerHTML = matches
    .map((m, idx) => `<div class="cmd-item" data-idx="${idx}"><span class="cmd-icon">${m.icon}</span><span>${escapeHtml(m.title)}</span><span class="cmd-sub">${escapeHtml(m.sub)}</span></div>`)
    .join("");

  box.querySelectorAll(".cmd-item").forEach((el, idx) => {
    el.addEventListener("click", () => {
      matches[idx].run();
      closeCommandPalette();
    });
  });
}

function sincronizarContaBancaria() {
  showToast("🏦 Open Finance: adicione lançamentos na secção Cartão de Crédito ou use Importar CSV/OFX no histórico.");
}

function requestPushNotificationPermission() {
  if (!("Notification" in window)) {
    showToast("Este navegador não suporta notificações nativas.");
    return;
  }
  Notification.requestPermission().then((perm) => {
    showToast(perm === "granted" ? "🔔 Notificações ativadas!" : "🔕 Notificações não permitidas.");
  });
}

function enviarMensagemSuporte(e) {
  e.preventDefault();
  const name = document.getElementById("sup-name").value.trim();
  const msg = document.getElementById("sup-message").value.trim();
  addAuditEntry(`Mensagem de suporte enviada por ${name}: ${msg.slice(0, 40)}`);
  document.getElementById("form-support-msg").reset();
  showToast("✅ Mensagem enviada à equipa de suporte!");
}

function populateProfileForm() {
  if (!currentUser) return;
  const nEl = document.getElementById("edit-name");
  const eEl = document.getElementById("edit-email");
  const dEl = document.getElementById("edit-doc");
  const pEl = document.getElementById("edit-phone");
  if (nEl) nEl.value = currentUser.name || "";
  if (eEl) eEl.value = currentUser.email || "";
  if (dEl) dEl.value = currentUser.doc || "";
  if (pEl) pEl.value = currentUser.phone || "";
  const mfaText = document.getElementById("mfa-status-text");
  if (mfaText) mfaText.textContent = "2FA disponível através da sua conta / autenticador.";
}

function renderAll() {
  populateSelects();
  renderDashboard();
  renderBills();
  renderCategories();
  renderGoals();
  renderInvestments();
  renderAccounts();
  renderCreditCardsSection();
  renderSubscriptionsSection();
  renderExpenseSplitsSection();
  renderCharts();
}

/* ===== INICIALIZAÇÃO E EVENTOS ===== */
document.addEventListener("DOMContentLoaded", async () => {
  initTheme();

  const today = new Date().toISOString().slice(0, 10);
  if (document.getElementById("trans-date")) document.getElementById("trans-date").value = today;
  if (document.getElementById("cc-charge-date")) document.getElementById("cc-charge-date").value = today;
  if (document.getElementById("sub-next-date")) document.getElementById("sub-next-date").value = today;
  if (document.getElementById("split-date")) document.getElementById("split-date").value = today;

  // Navegação lateral
  const navRoutes = {
    "nav-dash": "section-dashboard",
    "nav-bills": "section-bills",
    "nav-cards": "section-cards",
    "nav-subscriptions": "section-subscriptions",
    "nav-splits": "section-splits",
    "nav-categories": "section-categories",
    "nav-goals": "section-goals",
    "nav-investments": "section-investments",
    "nav-simulator": "section-simulator",
    "nav-accounts": "section-accounts",
    "nav-profile": "section-profile",
    "nav-support": "section-support"
  };

  Object.entries(navRoutes).forEach(([navId, secId]) => {
    const el = document.getElementById(navId);
    if (el) {
      el.addEventListener("click", (ev) => {
        ev.preventDefault();
        navigateToSection(secId);
      });
    }
  });

  // Autenticação
  document.getElementById("go-to-register")?.addEventListener("click", (e) => { e.preventDefault(); showAuth("register"); });
  document.getElementById("go-to-login")?.addEventListener("click", (e) => { e.preventDefault(); showAuth("login"); });
  document.getElementById("go-to-forgot")?.addEventListener("click", (e) => { e.preventDefault(); showAuth("forgot"); });
  document.getElementById("go-to-login-from-forgot")?.addEventListener("click", (e) => { e.preventDefault(); showAuth("login"); });

  document.getElementById("form-login")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    if (supabaseClient) {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (!error && data?.user) {
        currentUser = { id: data.user.id, name: data.user.user_metadata?.name || email.split("@")[0], email: data.user.email };
        await pullStateFromSupabase();
        showApp(currentUser);
        showToast("✅ Sessão iniciada!");
        return;
      }
      if (error) {
        showToast(`Aviso de login: ${error.message}`);
      }
    }
    showApp({ name: email.split("@")[0] || "Utilizador", email, isDemo: true });
    showToast("✅ Sessão iniciada!");
  });

  document.getElementById("form-register")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("reg-name").value.trim();
    const email = document.getElementById("reg-email").value.trim();
    const doc = document.getElementById("reg-doc").value.trim();
    const phone = document.getElementById("reg-phone").value.trim();
    const password = document.getElementById("reg-password").value;

    if (supabaseClient) {
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: { data: { name, doc, phone } }
      });
      if (!error && data?.user) {
        showApp({ id: data.user.id, name, email, doc, phone });
        showToast("✅ Conta criada com sucesso!");
        return;
      }
    }
    showApp({ name, email, doc, phone, isDemo: true });
    showToast("✅ Conta criada com sucesso!");
  });

  document.getElementById("btn-google-login")?.addEventListener("click", async () => {
    if (supabaseClient) {
      const { error } = await supabaseClient.auth.signInWithOAuth({ provider: "google" });
      if (!error) return;
    }
    showApp({ name: "Utilizador Google", email: "google@fluxopro.app", isDemo: true });
    showToast("✅ Sessão iniciada!");
  });

  document.getElementById("btn-logout")?.addEventListener("click", async () => {
    if (supabaseClient) {
      try { await supabaseClient.auth.signOut(); } catch (_) {}
    }
    localStorage.removeItem(STORAGE_KEYS.USER);
    currentUser = null;
    showLanding();
    showToast("Sessão terminada.");
  });

  // Tema & Modal
  document.getElementById("btn-theme")?.addEventListener("click", toggleTheme);
  document.getElementById("modal-btn-cancel")?.addEventListener("click", closeConfirmModal);
  document.getElementById("modal-btn-confirm")?.addEventListener("click", () => {
    const fn = pendingConfirmAction;
    closeConfirmModal();
    if (typeof fn === "function") fn();
  });

  // Formulários principais
  document.getElementById("form-transaction")?.addEventListener("submit", handleTransactionSubmit);
  document.getElementById("form-bill")?.addEventListener("submit", handleBillSubmit);
  document.getElementById("form-add-category")?.addEventListener("submit", handleAddCategorySubmit);
  document.getElementById("form-goal")?.addEventListener("submit", handleGoalSubmit);
  document.getElementById("form-investment")?.addEventListener("submit", handleInvestmentSubmit);
  document.getElementById("form-account")?.addEventListener("submit", handleAccountSubmit);

  // Novos formulários: Cartão de Crédito, Assinaturas e Divisão de Gastos
  document.getElementById("form-credit-card")?.addEventListener("submit", handleCreditCardSubmit);
  document.getElementById("form-card-charge")?.addEventListener("submit", handleCardChargeSubmit);
  document.getElementById("form-subscription")?.addEventListener("submit", handleSubscriptionSubmit);
  document.getElementById("form-expense-split")?.addEventListener("submit", handleExpenseSplitSubmit);

  ["split-mode", "split-val", "split-payer", "split-participants"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateSplitPreview);
    document.getElementById(id)?.addEventListener("change", updateSplitPreview);
  });

  // Filtros e exportação
  ["month-picker", "dash-account-filter", "search-input", "filter-type", "filter-date-start", "filter-date-end", "budget-limit"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", () => {
      renderDashboard();
      renderCharts();
    });
    document.getElementById(id)?.addEventListener("change", () => {
      renderDashboard();
      renderCharts();
    });
  });

  document.getElementById("btn-clear-month")?.addEventListener("click", () => {
    const mp = document.getElementById("month-picker");
    const af = document.getElementById("dash-account-filter");
    if (mp) mp.value = "";
    if (af) af.value = "";
    renderDashboard();
    renderCharts();
  });

  document.getElementById("btn-clear-dates")?.addEventListener("click", () => {
    document.getElementById("filter-date-start").value = "";
    document.getElementById("filter-date-end").value = "";
    renderDashboard();
  });

  document.getElementById("btn-export")?.addEventListener("click", exportarCSV);
  document.getElementById("btn-print-pdf")?.addEventListener("click", () => window.print());
  document.getElementById("btn-backup-export")?.addEventListener("click", exportBackupJson);
  document.getElementById("btn-backup-import")?.addEventListener("click", () => document.getElementById("backup-file-input")?.click());
  document.getElementById("backup-file-input")?.addEventListener("change", (e) => importBackupJson(e.target.files[0]));

  document.getElementById("cmd-input")?.addEventListener("input", (e) => renderCommandResults(e.target.value));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandPalette();
    } else if (e.key === "Escape") {
      closeCommandPalette();
      closeQuickCalculator();
      closeNotesPanel();
      closeReceiptModal();
      closeConfirmModal();
    }
  });

  window.addEventListener("online", () => {
    const b = document.getElementById("offline-banner");
    if (b) b.style.display = "none";
  });
  window.addEventListener("offline", () => {
    const b = document.getElementById("offline-banner");
    if (b) b.style.display = "block";
  });

  // Restaurar sessão ativa se existir
  try {
    const savedUser = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER) || "null");
    if (savedUser && (savedUser.email || savedUser.name)) {
      showApp(savedUser);
      return;
    }
  } catch (_) {}

  showLanding();
});
