// --- CONFIGURAÇÃO DO SUPABASE ---
const SUPABASE_URL = 'https://mtbcprghwtcmkfsskqtp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_-dJjl0HjeTktRmhMuvChMw_4uDLb1c3';

const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const AI_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/ai-assistant`;

// --- ESTADO GLOBAL ---
let currentUser = null;
let transactions = [];
let bills = [];
let categories = [];
let accounts = [];
let goals = [];
let investments = [];
let shares = [];
let lastFilteredItems = [];
let pendingMfaFactorId = null;

let barChartInstance = null;
let doughnutChartInstance = null;
let compareChartInstance = null;
let annualChartInstance = null;
let weeklyChartInstance = null;
let simulatorChartInstance = null;
let rebalanceChartInstance = null;
let pendingDeleteAction = null;

const EXCLUSION_UNDO_TIME_MS = 6000;
let pendingExclusions = {};
let exchangeRates = { BRL: 1 };
let exchangeRatesLoaded = false;
let lastAiInsightTime = 0;
const AI_INSIGHT_INTERVAL_MS = 5 * 60 * 1000;
let seriesInEditing = null;
let compactMode = false;

// --- HELPERS ---
function localDateISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function localMonthISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function normalizeTags(str) {
  return (str || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean).join(',');
}
function handleSupabaseError(error, fallbackMsg) {
  console.error('Supabase error:', error);
  if (!error) return;
  const msg = error.message || '';
  if (msg.includes('does not exist')) notify('⚠️ Tabela em falta no Supabase. Execute o SQL.', 'error');
  else if (error.code === '42501' || msg.includes('permission') || msg.includes('row-level security')) notify('⚠️ Sem permissão (RLS). Verifique as policies.', 'error');
  else if (error.code === '23505') notify('⚠️ Registo duplicado.', 'error');
  else if (msg.includes('JWT') || error.code === 'PGRST301') notify('⚠️ Sessão expirada. Faça login novamente.', 'error');
  else notify(fallbackMsg + ': ' + msg, 'error');
}

// --- MODO PRIVACIDADE ---
window.toggleStealthMode = function() {
  const body = document.body;
  const btn = document.getElementById('btn-stealth');
  body.classList.toggle('stealth-mode');
  const isStealth = body.classList.contains('stealth-mode');
  if (btn) btn.innerText = isStealth ? '🙈 A Ver Valores' : '👁️ Modo Privado';
  notify(isStealth ? 'Modo Privado ativado.' : 'Modo Privado desativado.');
};

// --- MODO COMPACTO ---
window.toggleCompactMode = function() {
  compactMode = !compactMode;
  document.body.classList.toggle('compact-mode', compactMode);
  const btn = document.getElementById('btn-compact');
  if (btn) btn.innerText = compactMode ? '📏 Normal' : '📏 Compacto';
  localStorage.setItem('fluxopro_compact', compactMode ? '1' : '0');
  notify(compactMode ? 'Modo compacto ativado' : 'Modo normal ativado');
};

// --- NOTIFICAÇÕES ---
window.requestPushNotificationPermission = async function() {
  if (!('Notification' in window)) return notify('Este dispositivo não suporta notificações.', 'error');
  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      notify('Notificações ativadas!', 'success');
      new Notification('FluxoPro', { body: 'Notificações ativadas com sucesso.' });
    } else notify('Notificações não autorizadas.', 'error');
  } catch (err) { notify('Erro: ' + err.message, 'error'); }
};

// --- ORÇAMENTO 50/30/20 ---
window.calcularOrcamentoAutomatico = function() {
  const rendimento = parseFloat(document.getElementById('calc-income-input')?.value);
  if (!rendimento || rendimento <= 0) return notify('Insira um valor válido.', 'error');
  document.getElementById('res-essentials').innerText = `R$ ${(rendimento * 0.50).toFixed(2)}`;
  document.getElementById('res-lifestyle').innerText = `R$ ${(rendimento * 0.30).toFixed(2)}`;
  document.getElementById('res-savings').innerText = `R$ ${(rendimento * 0.20).toFixed(2)}`;
  const box = document.getElementById('calc-result-box');
  if (box) box.style.display = 'block';
  notify('Cálculo efetuado!');
};
window.aplicarCalculoAosEnvelopes = async function() {
  const rendimento = parseFloat(document.getElementById('calc-income-input')?.value);
  if (!rendimento || rendimento <= 0) return notify('Insira um valor válido.', 'error');
  const essenciaisLimit = rendimento * 0.50, lazerLimit = rendimento * 0.30, poupancaLimit = rendimento * 0.20;
  for (let cat of categories) {
    let novoLimite = null;
    const nome = cat.name.toLowerCase();
    if (nome.includes('habitação') || nome.includes('moradia') || nome.includes('alimentação') || nome.includes('geral')) novoLimite = essenciaisLimit / 3;
    else if (nome.includes('lazer')) novoLimite = lazerLimit;
    else if (nome.includes('investimentos') || nome.includes('poupança')) novoLimite = poupancaLimit;
    if (novoLimite !== null) {
      cat.limit = novoLimite;
      await _supabase.from('categories').update({ limit_val: novoLimite }).eq('id', cat.id);
    }
  }
  renderCategories(); renderData();
  notify('Limites aplicados!', 'success');
};

// --- CÂMBIO ---
async function loadExchangeRates() {
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=BRL&to=USD,EUR');
    if (!r.ok) throw new Error('Falha');
    const data = await r.json();
    exchangeRates = { BRL: 1, USD: data.rates?.USD ? 1 / data.rates.USD : 5, EUR: data.rates?.EUR ? 1 / data.rates.EUR : 5.5 };
  } catch (err) { exchangeRates = { BRL: 1, USD: 5, EUR: 5.5 }; }
  exchangeRatesLoaded = true;
  renderData();
}
function convertToBRL(v, c) { return v * (exchangeRates[c] ?? 1); }
function currencySymbol(c) { return { BRL: 'R$', USD: 'US$', EUR: '€' }[c] || 'R$'; }

// --- MÁSCARAS ---
function maskDoc(v) { return v.replace(/\D/g, '').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); }
function maskPhone(v) { return v.replace(/\D/g, '').replace(/^(\d{2})(\d)/g, '($1) $2').replace(/(\d)(\d{4})$/, '$1-$2'); }
function applyMasks() {
  [document.getElementById('reg-doc'), document.getElementById('edit-doc')].forEach(i => i?.addEventListener('input', e => e.target.value = maskDoc(e.target.value)));
  [document.getElementById('reg-phone'), document.getElementById('edit-phone')].forEach(i => i?.addEventListener('input', e => e.target.value = maskPhone(e.target.value)));
}

// --- TOASTS ---
function notify(text, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  if (type === 'error') { toast.style.borderLeft = '4px solid #f43f5e'; toast.style.background = '#2a121d'; }
  else if (type === 'success') { toast.style.borderLeft = '4px solid #10b981'; }
  toast.innerText = text;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}
function notifyWithAction(text, label, onAction, dur = EXCLUSION_UNDO_TIME_MS) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  const row = document.createElement('div'); row.className = 'toast-row';
  const span = document.createElement('span'); span.innerText = text;
  const btn = document.createElement('button'); btn.className = 'toast-undo-btn'; btn.type = 'button'; btn.innerText = label;
  btn.addEventListener('click', () => { onAction(); toast.remove(); });
  row.appendChild(span); row.appendChild(btn); toast.appendChild(row);
  container.appendChild(toast);
  setTimeout(() => { if (toast.isConnected) toast.remove(); }, dur + 500);
}

// --- MODAIS ---
function showModal(title, message, onConfirm) {
  const modal = document.getElementById('custom-modal');
  if (!modal) return;
  document.getElementById('modal-title').innerText = title;
  document.getElementById('modal-message').innerText = message;
  modal.style.display = 'flex';
  pendingDeleteAction = onConfirm;
}
function hideModal() {
  const modal = document.getElementById('custom-modal');
  if (modal) modal.style.display = 'none';
  pendingDeleteAction = null;
}
window.openReceiptModal = function(url) {
  const modal = document.getElementById('receipt-modal');
  const body = document.getElementById('receipt-preview-body');
  if (!modal || !body) return;
  if (!/^https?:\/\//i.test(url)) return notify('URL inválido.', 'error');
  const isPdf = url.toLowerCase().endsWith('.pdf');
  body.innerHTML = isPdf
    ? `<iframe src="${escapeHtml(url)}" style="width:100%; height:500px; border:none; border-radius:6px;"></iframe>`
    : `<img src="${escapeHtml(url)}" style="max-width:100%; max-height:500px; object-fit:contain; border-radius:6px;">`;
  modal.style.display = 'flex';
};
window.closeReceiptModal = function() {
  const modal = document.getElementById('receipt-modal');
  if (modal) modal.style.display = 'none';
};

// --- PESQUISA GLOBAL (PALETA DE COMANDOS) ---
const COMMAND_ITEMS = [
  { icon: '📊', label: 'Ir para Painel', action: () => switchTab('section-dashboard', 'nav-dash'), keywords: 'painel dashboard inicio' },
  { icon: '📅', label: 'Ir para Contas a Pagar', action: () => switchTab('section-bills', 'nav-bills'), keywords: 'contas pagar bills vencimentos' },
  { icon: '🏷️', label: 'Ir para Categorias', action: () => switchTab('section-categories', 'nav-categories'), keywords: 'categorias envelopes' },
  { icon: '🎯', label: 'Ir para Planeamento de Metas', action: () => switchTab('section-goals', 'nav-goals'), keywords: 'metas goals planeamento objetivo' },
  { icon: '📈', label: 'Ir para Investimentos', action: () => switchTab('section-investments', 'nav-investments'), keywords: 'investimentos carteira ativos' },
  { icon: '🧮', label: 'Ir para Simulador', action: () => switchTab('section-simulator', 'nav-simulator'), keywords: 'simulador juros compostos' },
  { icon: '💼', label: 'Ir para Contas & Carteiras', action: () => switchTab('section-accounts', 'nav-accounts'), keywords: 'contas carteiras wallets' },
  { icon: '👤', label: 'Ir para Perfil', action: () => switchTab('section-profile', 'nav-profile'), keywords: 'perfil profile conta 2fa' },
  { icon: '💬', label: 'Ir para Suporte', action: () => switchTab('section-support', 'nav-support'), keywords: 'suporte ajuda help' },
  { icon: '➕', label: 'Novo Lançamento', action: () => { switchTab('section-dashboard', 'nav-dash'); setTimeout(() => document.getElementById('trans-desc')?.focus(), 200); }, keywords: 'novo lancamento transacao receita despesa' },
  { icon: '🌓', label: 'Alternar Tema', action: () => document.getElementById('btn-theme')?.click(), keywords: 'tema theme escuro claro' },
  { icon: '👁️', label: 'Modo Privado', action: () => toggleStealthMode(), keywords: 'privado stealth ocultar valores' },
  { icon: '📏', label: 'Modo Compacto', action: () => toggleCompactMode(), keywords: 'compacto densidade' },
  { icon: '💾', label: 'Exportar Backup JSON', action: () => exportBackupJSON(), keywords: 'backup exportar json' },
  { icon: '📥', label: 'Exportar CSV', action: () => exportCSV(), keywords: 'csv exportar' },
  { icon: '📄', label: 'Gerar PDF Executivo', action: () => exportPDF(), keywords: 'pdf relatorio exportar' },
  { icon: '📊', label: 'Exportar Excel', action: () => window.exportarExcel(), keywords: 'excel xlsx exportar' },
  { icon: '🔄', label: 'Atualizar Insights IA', action: () => updateAiInsights(true), keywords: 'ia insights inteligencia' },
  { icon: '🚪', label: 'Terminar Sessão', action: () => { if (confirm('Terminar sessão?')) _supabase.auth.signOut(); }, keywords: 'logout sair terminar' }
];

let cmdSelectedIndex = 0;
let cmdFiltered = [];

window.openCommandPalette = function() {
  const modal = document.getElementById('command-palette');
  if (!modal) return;
  modal.style.display = 'flex';
  const input = document.getElementById('cmd-input');
  input.value = '';
  input.focus();
  renderCommandResults('');
};

function closeCommandPalette() {
  const modal = document.getElementById('command-palette');
  if (modal) modal.style.display = 'none';
}

function renderCommandResults(query) {
  const container = document.getElementById('cmd-results');
  if (!container) return;
  const q = query.toLowerCase().trim();
  let items = COMMAND_ITEMS.filter(c => !q || c.label.toLowerCase().includes(q) || (c.keywords || '').includes(q)).map(c => ({ ...c, type: 'command' }));
  if (q) {
    const txMatches = transactions.filter(t => (t.desc || '').toLowerCase().includes(q) || (t.tags || '').toLowerCase().includes(q) || (t.cat || '').toLowerCase().includes(q)).slice(0, 8).map(t => ({
      icon: t.type === 'Receita' ? '💰' : '💸',
      label: `${t.desc} · R$ ${t.val.toFixed(2)}`,
      sub: `${t.date} · ${t.cat}`,
      action: () => { closeCommandPalette(); switchTab('section-dashboard', 'nav-dash'); setTimeout(() => { const inp = document.getElementById('search-input'); if (inp) { inp.value = t.desc; renderData(); } }, 150); },
      type: 'transaction'
    }));
    items = [...items, ...txMatches];
  }
  cmdFiltered = items; cmdSelectedIndex = 0;
  if (items.length === 0) { container.innerHTML = '<div class="cmd-empty">Nenhum resultado para "' + escapeHtml(query) + '"</div>'; return; }
  container.innerHTML = items.map((item, i) => `
    <div class="cmd-item ${i === cmdSelectedIndex ? 'selected' : ''}" data-index="${i}">
      <span class="cmd-icon">${item.icon}</span>
      <span>${escapeHtml(item.label)}</span>
      ${item.sub ? `<span class="cmd-sub">${escapeHtml(item.sub)}</span>` : ''}
    </div>`).join('');
  container.querySelectorAll('.cmd-item').forEach(el => {
    el.addEventListener('click', () => {
      const idx = parseInt(el.dataset.index);
      cmdFiltered[idx].action();
      closeCommandPalette();
    });
  });
}

function initCommandPalette() {
  const modal = document.getElementById('command-palette');
  const input = document.getElementById('cmd-input');
  if (!modal || !input) return;
  input.addEventListener('input', (e) => renderCommandResults(e.target.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeCommandPalette(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); cmdSelectedIndex = Math.min(cmdSelectedIndex + 1, cmdFiltered.length - 1); updateSelectedCommand(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); cmdSelectedIndex = Math.max(cmdSelectedIndex - 1, 0); updateSelectedCommand(); }
    if (e.key === 'Enter') { e.preventDefault(); if (cmdFiltered[cmdSelectedIndex]) { cmdFiltered[cmdSelectedIndex].action(); closeCommandPalette(); } }
  });
  modal.addEventListener('click', (e) => { if (e.target === modal) closeCommandPalette(); });
}
function updateSelectedCommand() {
  const container = document.getElementById('cmd-results');
  if (!container) return;
  container.querySelectorAll('.cmd-item').forEach((el, i) => {
    el.classList.toggle('selected', i === cmdSelectedIndex);
    if (i === cmdSelectedIndex) el.scrollIntoView({ block: 'nearest' });
  });
}

// --- ATALHOS ---
function setupKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.key.toLowerCase() === 'n') {
      e.preventDefault(); switchTab('section-dashboard', 'nav-dash');
      const desc = document.getElementById('trans-desc');
      if (desc) { desc.focus(); window.scrollTo({ top: desc.offsetTop - 100, behavior: 'smooth' }); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (typeof openCommandPalette === 'function') openCommandPalette();
    }
  });
}

// --- INIT ---
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  applyMasks();
  registerServiceWorker();
  setupKeyboardShortcuts();
  initCommandPalette();
  initDateRangeFilter();
  initImport();
  initBackupRestore();
  initOnlineIndicator();

  if (localStorage.getItem('fluxopro_compact') === '1') {
    compactMode = true;
    document.body.classList.add('compact-mode');
    const btn = document.getElementById('btn-compact');
    if (btn) btn.innerText = '📏 Normal';
  }

  _supabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      document.getElementById('landing-screen').style.display = 'none';
      document.getElementById('auth-screen').style.display = 'flex';
      document.getElementById('login-box').style.display = 'none';
      document.getElementById('forgot-box').style.display = 'none';
      document.getElementById('reset-password-box').style.display = 'block';
      return;
    }
    if (session && session.user) {
      document.getElementById('landing-screen').style.display = 'none';
      const { data: aal } = await _supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal && aal.nextLevel === 'aal2' && aal.nextLevel !== aal.currentLevel) { showMfaScreen(); return; }
      currentUser = {
        id: session.user.id, email: session.user.email,
        name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
        doc: session.user.user_metadata?.doc, phone: session.user.user_metadata?.phone,
        profile: session.user.user_metadata?.profile || 'Pessoal'
      };
      startSystem();
    } else {
      currentUser = null;
      document.getElementById('landing-screen').style.display = 'block';
      document.getElementById('auth-screen').style.display = 'none';
      document.getElementById('app-screen').style.display = 'none';
    }
  });

  setTimeout(() => {
    if (document.getElementById('sim-initial') && typeof Chart !== 'undefined') calcularJurosCompostos();
  }, 500);
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(err => console.warn('SW não registado:', err.message));
    });
  }
}

function showMfaScreen() {
  ['login-box', 'register-box', 'forgot-box', 'reset-password-box'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  document.getElementById('landing-screen').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('mfa-verify-box').style.display = 'block';
}

async function handleMfaVerifyLogin(e) {
  e.preventDefault();
  const code = document.getElementById('mfa-code-input').value.trim();
  const { data: factors, error: errF } = await _supabase.auth.mfa.listFactors();
  if (errF) return notify('Erro 2FA: ' + errF.message, 'error');
  const factor = factors.totp?.[0];
  if (!factor) return notify('Nenhum fator 2FA.', 'error');
  const { data: challenge, error: errC } = await _supabase.auth.mfa.challenge({ factorId: factor.id });
  if (errC) return notify('Erro: ' + errC.message, 'error');
  const { error: errV } = await _supabase.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code });
  if (errV) return notify('Código inválido: ' + errV.message, 'error');
  document.getElementById('mfa-verify-box').style.display = 'none';
  const { data: { session } } = await _supabase.auth.getSession();
  if (session && session.user) {
    currentUser = {
      id: session.user.id, email: session.user.email,
      name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
      doc: session.user.user_metadata?.doc, phone: session.user.user_metadata?.phone,
      profile: session.user.user_metadata?.profile || 'Pessoal'
    };
    startSystem();
  } else document.getElementById('login-box').style.display = 'block';
}

function setupEventListeners() {
  document.getElementById('modal-btn-cancel')?.addEventListener('click', hideModal);
  document.getElementById('modal-btn-confirm')?.addEventListener('click', () => { if (pendingDeleteAction) pendingDeleteAction(); hideModal(); });
  document.getElementById('go-to-register')?.addEventListener('click', e => { e.preventDefault(); document.getElementById('login-box').style.display = 'none'; document.getElementById('register-box').style.display = 'block'; });
  document.getElementById('go-to-login')?.addEventListener('click', e => { e.preventDefault(); document.getElementById('register-box').style.display = 'none'; document.getElementById('login-box').style.display = 'block'; });
  document.getElementById('go-to-forgot')?.addEventListener('click', e => { e.preventDefault(); document.getElementById('login-box').style.display = 'none'; document.getElementById('forgot-box').style.display = 'block'; });
  document.getElementById('go-to-login-from-forgot')?.addEventListener('click', e => { e.preventDefault(); document.getElementById('forgot-box').style.display = 'none'; document.getElementById('login-box').style.display = 'block'; });

  ['dash', 'bills', 'categories', 'goals', 'investments', 'simulator', 'accounts', 'profile', 'support'].forEach(nav => {
    document.getElementById(`nav-${nav}`)?.addEventListener('click', e => { e.preventDefault(); switchTab(`section-${nav}`, `nav-${nav}`); });
  });

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    if (document.body.getAttribute('data-theme') === 'light') document.body.removeAttribute('data-theme');
    else document.body.setAttribute('data-theme', 'light');
  });

  document.getElementById('form-register')?.addEventListener('submit', handleRegister);
  document.getElementById('form-login')?.addEventListener('submit', handleLogin);
  document.getElementById('btn-google-login')?.addEventListener('click', handleGoogleLogin);
  document.getElementById('form-forgot')?.addEventListener('submit', handleForgotPassword);
  document.getElementById('form-reset-password')?.addEventListener('submit', handleResetPassword);
  document.getElementById('btn-logout')?.addEventListener('click', () => _supabase.auth.signOut());
  document.getElementById('form-transaction')?.addEventListener('submit', handleSaveTransaction);
  document.getElementById('form-bill')?.addEventListener('submit', handleSaveBill);
  document.getElementById('form-add-category')?.addEventListener('submit', handleAddCategory);
  document.getElementById('form-goal')?.addEventListener('submit', handleSaveGoal);
  document.getElementById('form-account')?.addEventListener('submit', handleSaveAccount);
  document.getElementById('form-update-profile')?.addEventListener('submit', handleUpdateProfile);
  document.getElementById('form-investment')?.addEventListener('submit', handleSaveInvestment);
  document.getElementById('form-share-invite')?.addEventListener('submit', handleShareInvite);
  document.getElementById('form-mfa-verify')?.addEventListener('submit', handleMfaVerifyLogin);

  let searchTimeout = null;
  document.getElementById('search-input')?.addEventListener('input', () => { clearTimeout(searchTimeout); searchTimeout = setTimeout(renderData, 250); });
  document.getElementById('filter-type')?.addEventListener('change', renderData);
  document.getElementById('budget-limit')?.addEventListener('change', renderData);
  document.getElementById('month-picker')?.addEventListener('change', renderData);
  document.getElementById('dash-account-filter')?.addEventListener('change', renderData);
  document.getElementById('btn-clear-month')?.addEventListener('click', () => {
    document.getElementById('month-picker').value = '';
    document.getElementById('dash-account-filter').value = '';
    renderData();
  });
  document.getElementById('btn-export')?.addEventListener('click', exportCSV);
  document.getElementById('btn-print-pdf')?.addEventListener('click', exportPDF);
  document.getElementById('series-btn-cancel')?.addEventListener('click', closeSeriesEditing);
  document.getElementById('series-btn-confirm')?.addEventListener('click', confirmSeriesEditing);
  document.getElementById('goal-target')?.addEventListener('input', updateGoalPreview);
  document.getElementById('goal-saved-initial')?.addEventListener('input', updateGoalPreview);
  document.getElementById('goal-deadline')?.addEventListener('change', updateGoalPreview);
}

function switchTab(sectionId, navId) {
  document.querySelectorAll('.page-section').forEach(sec => sec.style.display = 'none');
  document.querySelectorAll('.nav-item').forEach(nav => nav.classList.remove('active'));
  const sec = document.getElementById(sectionId);
  const nav = document.getElementById(navId);
  if (sec) sec.style.display = 'block';
  if (nav) nav.classList.add('active');
  if (sectionId === 'section-bills') { loadBillsCloud(); loadWallets(); }
  if (sectionId === 'section-categories') renderCategories();
  if (sectionId === 'section-goals') { loadGoals(); renderPlanningSummary(); }
  if (sectionId === 'section-investments') loadInvestments();
  if (sectionId === 'section-simulator') calcularJurosCompostos();
  if (sectionId === 'section-accounts') { renderWallets(); loadShares(); }
  if (sectionId === 'section-profile') renderMfaStatus();
}

async function startSystem() {
  document.getElementById('landing-screen').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('app-screen').style.display = 'flex';
  document.getElementById('user-display-name').innerText = currentUser.name || currentUser.email;
  document.getElementById('edit-name').value = currentUser.name || '';
  document.getElementById('edit-email').value = currentUser.email || '';
  document.getElementById('edit-doc').value = currentUser.doc || '';
  document.getElementById('edit-phone').value = currentUser.phone || '';
  document.getElementById('trans-date').valueAsDate = new Date();

  await loadCategoriesCloud();
  await loadWallets();
  await processRecurringTransactions();
  await processRecurringBills();
  await loadTransactionsCloud();
  await loadBillsCloud();
  await loadGoals();
  await loadExchangeRates();
  checkUpcomingBills();
  updateAiInsights(false);
  renderMfaStatus();
}

async function handleRegister(e) {
  e.preventDefault();
  const name = document.getElementById('reg-name').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const doc = document.getElementById('reg-doc').value;
  const phone = document.getElementById('reg-phone').value;
  const profile = document.getElementById('reg-profile').value;
  const password = document.getElementById('reg-password').value;
  if (password.length < 8) return notify('Mínimo 8 caracteres.', 'error');
  const { error } = await _supabase.auth.signUp({ email, password, options: { data: { name, doc, phone, profile } } });
  if (error) return handleSupabaseError(error, 'Erro no registo');
  notify('Conta criada!', 'success');
  document.getElementById('register-box').style.display = 'none';
  document.getElementById('login-box').style.display = 'block';
}
async function handleLogin(e) {
  e.preventDefault();
  const { error } = await _supabase.auth.signInWithPassword({
    email: document.getElementById('login-email').value,
    password: document.getElementById('login-password').value
  });
  if (error) handleSupabaseError(error, 'Falha no login');
}
async function handleGoogleLogin() {
  const { error } = await _supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
  if (error) handleSupabaseError(error, 'Erro Google');
}
async function handleForgotPassword(e) {
  e.preventDefault();
  const { error } = await _supabase.auth.resetPasswordForEmail(document.getElementById('forgot-email').value, { redirectTo: window.location.origin });
  if (error) return handleSupabaseError(error, 'Erro ao enviar');
  notify('E-mail enviado!', 'success');
  document.getElementById('forgot-box').style.display = 'none';
  document.getElementById('login-box').style.display = 'block';
}
async function handleResetPassword(e) {
  e.preventDefault();
  const pw = document.getElementById('new-password').value;
  if (!pw || pw.length < 8) return notify('Mínimo 8 caracteres.', 'error');
  const { error } = await _supabase.auth.updateUser({ password: pw });
  if (error) return handleSupabaseError(error, 'Erro ao redefinir');
  notify('Palavra-passe atualizada!', 'success');
  document.getElementById('reset-password-box').style.display = 'none';
  const { data: { session } } = await _supabase.auth.getSession();
  if (session && session.user) {
    currentUser = {
      id: session.user.id, email: session.user.email,
      name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
      doc: session.user.user_metadata?.doc, phone: session.user.user_metadata?.phone,
      profile: session.user.user_metadata?.profile || 'Pessoal'
    };
    startSystem();
  } else document.getElementById('login-box').style.display = 'block';
}
async function handleUpdateProfile(e) {
  e.preventDefault();
  const name = document.getElementById('edit-name').value.trim();
  if (!name) return notify('Nome obrigatório.', 'error');
  const { error } = await _supabase.auth.updateUser({
    data: { name, doc: document.getElementById('edit-doc').value, phone: document.getElementById('edit-phone').value }
  });
  if (error) return handleSupabaseError(error, 'Erro ao atualizar');
  currentUser = { ...currentUser, name };
  document.getElementById('user-display-name').innerText = name;
  notify('Perfil atualizado!', 'success');
}

// --- CATEGORIAS ---
async function loadCategoriesCloud() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('categories').select('*').eq('user_id', currentUser.id).order('name');
  if (error) { handleSupabaseError(error, 'Erro categorias'); categories = []; updateCategorySelects(); return; }
  if (data.length === 0) {
    const defaults = [
      { user_id: currentUser.id, name: 'Salário', limit_val: 0 },
      { user_id: currentUser.id, name: 'Alimentação', limit_val: 800 },
      { user_id: currentUser.id, name: 'Habitação', limit_val: 1500 },
      { user_id: currentUser.id, name: 'Investimentos', limit_val: 1000 },
      { user_id: currentUser.id, name: 'Lazer', limit_val: 400 },
      { user_id: currentUser.id, name: 'Geral', limit_val: 500 }
    ];
    const { data: created, error: cErr } = await _supabase.from('categories').insert(defaults).select();
    if (cErr) { console.error(cErr); categories = []; }
    else categories = created.map(c => ({ id: c.id, name: c.name, limit: parseFloat(c.limit_val) || 0 }));
  } else categories = data.map(c => ({ id: c.id, name: c.name, limit: parseFloat(c.limit_val) || 0 }));
  updateCategorySelects(); renderCategories();
}
function updateCategorySelects() {
  const select = document.getElementById('trans-cat');
  if (!select) return;
  const cur = select.value;
  select.innerHTML = '';
  if (categories.length === 0) {
    const opt = document.createElement('option'); opt.value = 'Geral'; opt.innerText = 'Geral'; select.appendChild(opt);
  } else {
    categories.forEach(c => { const o = document.createElement('option'); o.value = c.name; o.innerText = c.name; select.appendChild(o); });
  }
  if (cur) select.value = cur;
  const importCat = document.getElementById('import-default-cat');
  if (importCat) {
    const curImp = importCat.value;
    importCat.innerHTML = '';
    categories.forEach(c => { const o = document.createElement('option'); o.value = c.name; o.innerText = c.name; importCat.appendChild(o); });
    if (curImp) importCat.value = curImp;
  }
}
async function handleAddCategory(e) {
  e.preventDefault();
  const name = document.getElementById('cat-name-input').value.trim();
  const limit = parseFloat(document.getElementById('cat-limit-input').value) || 0;
  if (!name) return notify('Nome obrigatório.', 'error');
  if (categories.some(c => c.name.toLowerCase() === name.toLowerCase())) return notify('Já existe!', 'error');
  const { data, error } = await _supabase.from('categories').insert([{ user_id: currentUser.id, name, limit_val: limit }]).select();
  if (error) return handleSupabaseError(error, 'Erro ao criar');
  categories.push({ id: data[0].id, name: data[0].name, limit: parseFloat(data[0].limit_val) || 0 });
  updateCategorySelects(); renderCategories(); renderData(); e.target.reset();
  notify('Categoria criada!', 'success');
}
window.removeCategory = function(id, name) {
  showModal('Remover Categoria', `Apagar "${name}"?`, async () => {
    const { error } = await _supabase.from('categories').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao remover');
    categories = categories.filter(c => c.id !== id);
    updateCategorySelects(); renderCategories(); renderData(); notify('Removida!');
  });
};
function renderCategories() {
  const container = document.getElementById('categories-list-container');
  if (!container) return;
  container.innerHTML = '';
  if (categories.length === 0) { container.innerHTML = '<p style="color: var(--text-muted);">Nenhuma categoria.</p>'; return; }
  const currentMonthStr = localMonthISO();
  const expensesPerCat = {};
  transactions.forEach(t => {
    if (t.type === 'Despesa' && (t.date || '').startsWith(currentMonthStr)) {
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      expensesPerCat[t.cat] = (expensesPerCat[t.cat] || 0) + v;
    }
  });
  categories.forEach(c => {
    const expense = expensesPerCat[c.name] || 0;
    const perc = c.limit > 0 ? Math.min(100, (expense / c.limit) * 100) : 0;
    const remaining = c.limit > 0 ? c.limit - expense : null;
    const cls = perc >= 100 ? 'over' : (perc >= 80 ? 'warn' : 'ok');
    const card = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="category-card-header">
        <h4>${escapeHtml(c.name)}</h4>
        <button class="action-btn btn-del" onclick="removeCategory('${c.id}', '${escapeHtml(c.name)}')">Excluir</button>
      </div>
      <div><span style="font-size:13px;color:var(--text-muted);">Gastos: <strong>R$ ${expense.toFixed(2)}</strong> ${c.limit > 0 ? `/ R$ ${c.limit.toFixed(2)}` : ''}</span></div>
      ${c.limit > 0 ? `<div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${perc}%;background:${perc >= 100 ? '#f43f5e' : (perc >= 80 ? '#f59e0b' : '#a855f7')};"></div></div>
      <div class="envelope-remaining ${cls}">${remaining >= 0 ? `Restam R$ ${remaining.toFixed(2)}` : `Ultrapassou R$ ${Math.abs(remaining).toFixed(2)}`}</div>` : ''}`;
    container.appendChild(card);
  });
}

// --- CONTAS ---
async function loadWallets() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('accounts').select('*').eq('user_id', currentUser.id).order('name');
  if (error) { handleSupabaseError(error, 'Erro contas'); accounts = []; updateAccountSelects(); renderWallets(); return; }
  accounts = data.map(a => ({ id: a.id, name: a.name, initial: parseFloat(a.initial_balance) || 0 }));
  updateAccountSelects(); renderWallets();
}
function updateAccountSelects() {
  [document.getElementById('trans-account'), document.getElementById('bill-account')].forEach(select => {
    if (!select) return;
    const cur = select.value;
    select.innerHTML = '';
    if (accounts.length === 0) {
      const opt = document.createElement('option');
      opt.value = ''; opt.innerText = 'Nenhuma conta criada — crie em "Contas & Carteiras"';
      opt.disabled = true; opt.selected = true; select.appendChild(opt);
    } else {
      const opt = document.createElement('option'); opt.value = ''; opt.innerText = 'Sem conta específica'; select.appendChild(opt);
      accounts.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.innerText = a.name; select.appendChild(o); });
    }
    if (cur && accounts.some(a => a.id === cur)) select.value = cur;
  });
  const dashFilter = document.getElementById('dash-account-filter');
  if (dashFilter) {
    const cur = dashFilter.value;
    dashFilter.innerHTML = '<option value="">Todas as contas</option>';
    accounts.forEach(a => { const opt = document.createElement('option'); opt.value = a.id; opt.innerText = a.name; dashFilter.appendChild(opt); });
    if (cur) dashFilter.value = cur;
  }
  const importAcc = document.getElementById('import-default-account');
  if (importAcc) {
    const curImp = importAcc.value;
    importAcc.innerHTML = '<option value="">Sem conta</option>';
    accounts.forEach(a => { const opt = document.createElement('option'); opt.value = a.id; opt.innerText = a.name; importAcc.appendChild(opt); });
    if (curImp) importAcc.value = curImp;
  }
}
async function handleSaveAccount(e) {
  e.preventDefault();
  const name = document.getElementById('account-name').value.trim();
  const initial = parseFloat(document.getElementById('account-initial').value) || 0;
  if (!name) return notify('Nome obrigatório.', 'error');
  const { error } = await _supabase.from('accounts').insert([{ user_id: currentUser.id, name, initial_balance: initial }]);
  if (error) return handleSupabaseError(error, 'Erro ao criar conta');
  notify('Conta criada!', 'success');
  e.target.reset();
  await loadWallets();
}
window.deleteWallet = function(id) {
  showModal('Excluir Conta', 'Remover esta conta?', async () => {
    const { error } = await _supabase.from('accounts').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao excluir');
    notify('Conta removida!'); loadWallets();
  });
};
function renderWallets() {
  const container = document.getElementById('accounts-list-container');
  if (!container) return;
  container.innerHTML = '';
  if (accounts.length === 0) { container.innerHTML = '<p style="color: var(--text-muted);">Nenhuma conta cadastrada.</p>'; return; }
  accounts.forEach(a => {
    const moved = transactions.filter(t => t.accountId === a.id).reduce((sum, t) => {
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      return sum + (t.type === 'Receita' ? v : -v);
    }, 0);
    const balance = a.initial + moved;
    const card = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="category-card-header">
        <h4>${escapeHtml(a.name)}</h4>
        <button class="action-btn btn-del" onclick="deleteWallet('${a.id}')">Excluir</button>
      </div>
      <div style="font-size:24px;font-weight:800;color:${balance >= 0 ? '#a855f7' : '#f43f5e'};">R$ ${balance.toFixed(2)}</div>
      <span style="font-size:12px;color:var(--text-muted);">Saldo inicial: R$ ${a.initial.toFixed(2)}</span>`;
    container.appendChild(card);
  });
}

// --- METAS ---
async function loadGoals() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('goals').select('*').eq('user_id', currentUser.id).order('created_at');
  if (error) { handleSupabaseError(error, 'Erro metas'); goals = []; renderGoals(); return; }
  goals = data.map(g => ({ id: g.id, name: g.name, target: parseFloat(g.target) || 0, saved: parseFloat(g.saved) || 0, deadline: g.deadline, startDate: g.start_date }));
  renderGoals(); renderPlanningSummary();
}
async function handleSaveGoal(e) {
  e.preventDefault();
  const name = document.getElementById('goal-name').value.trim();
  const target = parseFloat(document.getElementById('goal-target').value);
  const saved = parseFloat(document.getElementById('goal-saved-initial')?.value) || 0;
  const startDate = document.getElementById('goal-start-date')?.value || localDateISO();
  const deadline = document.getElementById('goal-deadline').value || null;
  if (!name) return notify('Nome obrigatório.', 'error');
  if (!target || target <= 0) return notify('Valor inválido.', 'error');
  const { error } = await _supabase.from('goals').insert([{ user_id: currentUser.id, name, target, saved, deadline, start_date: startDate }]);
  if (error) return handleSupabaseError(error, 'Erro ao criar meta');
  notify('Planeamento criado!', 'success');
  e.target.reset();
  const preview = document.getElementById('goal-planning-preview');
  if (preview) preview.style.display = 'none';
  loadGoals();
}
function daysUntilDeadline(s) { if (!s) return null; const t = new Date(); const d = new Date(s + 'T00:00:00'); const ms = d - new Date(t.getFullYear(), t.getMonth(), t.getDate()); return ms <= 0 ? 0 : ms / 86400000; }
function monthsUntilDeadline(s) { const d = daysUntilDeadline(s); return d === null ? null : (d === 0 ? 0 : Math.max(1, Math.ceil(d / 30.44))); }
function weeksUntilDeadline(s) { const d = daysUntilDeadline(s); return d === null ? null : (d === 0 ? 0 : Math.max(1, Math.ceil(d / 7))); }
function monthlySavingsCapacity() {
  const today = new Date(); const perMonth = {};
  transactions.forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    const k = (t.date || '').slice(0, 7); if (!k) return;
    perMonth[k] = (perMonth[k] || 0) + (t.type === 'Receita' ? v : -v);
  });
  const last = [];
  for (let i = 1; i <= 3; i++) { const d = new Date(today.getFullYear(), today.getMonth() - i, 1); last.push(localMonthISO(d)); }
  const vals = last.filter(m => perMonth[m] !== undefined).map(m => perMonth[m]);
  return vals.length === 0 ? null : vals.reduce((s, v) => s + v, 0) / vals.length;
}
function calculateGoalPlanning(target, saved, deadlineStr) {
  const missing = Math.max(0, target - saved);
  const completedPerc = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
  if (missing === 0) return { achieved: true, completedPerc: 100 };
  const months = monthsUntilDeadline(deadlineStr);
  const weeks = weeksUntilDeadline(deadlineStr);
  const capacity = monthlySavingsCapacity();
  if (months === null) return { noDeadline: true, missing, completedPerc, capacity };
  if (months === 0) return { overdue: true, missing, completedPerc };
  const monthlyRequired = missing / months, weeklyRequired = missing / weeks;
  const requiredMonthlySurplus = capacity !== null ? Math.max(0, monthlyRequired - capacity) : null;
  let status = 'ok';
  if (capacity !== null) { if (capacity <= 0) status = 'bad'; else if (monthlyRequired > capacity) status = 'warn'; }
  return { months, weeks, missing, completedPerc, monthlyRequired, weeklyRequired, requiredMonthlySurplus, capacity, status };
}
function generateGoalStatsGrid(plan) {
  if (plan.achieved || plan.overdue) return '';
  const items = [{ label: '% Concluído', value: `${plan.completedPerc.toFixed(0)}%` }, { label: 'Falta', value: `R$ ${plan.missing.toFixed(2)}` }];
  if (!plan.noDeadline && plan.monthlyRequired !== undefined) {
    items.push({ label: 'Guardar/mês', value: `R$ ${plan.monthlyRequired.toFixed(2)}` });
    items.push({ label: 'Guardar/semana', value: `R$ ${plan.weeklyRequired.toFixed(2)}` });
    if (plan.requiredMonthlySurplus !== null) items.push({ label: 'Excedente', value: `R$ ${plan.requiredMonthlySurplus.toFixed(2)}` });
  }
  return `<div class="goal-stats-grid">${items.map(i => `<div class="goal-stat-item"><span class="stat-label">${i.label}</span><span class="stat-value">${i.value}</span></div>`).join('')}</div>`;
}
function goalPlanningText(plan) {
  if (plan.achieved) return '🏆 Meta já atingida!';
  if (plan.overdue) return `O prazo já passou e faltam <strong>R$ ${plan.missing.toFixed(2)}</strong>.`;
  if (plan.noDeadline) {
    if (plan.capacity === null) return 'Defina uma data limite.';
    return plan.capacity > 0 ? `No ritmo (R$ ${plan.capacity.toFixed(2)}/mês), ~${Math.ceil(plan.missing / plan.capacity)} meses.` : 'Despesas superaram receitas.';
  }
  if (plan.capacity === null) return `<span class="feasibility-warn">Sem histórico.</span>`;
  if (plan.status === 'bad') return `<span class="feasibility-bad">⚠️ Despesas superaram receitas.</span>`;
  if (plan.status === 'warn') return `<span class="feasibility-warn">⚠️ Poupança (R$ ${plan.capacity.toFixed(2)}/mês) abaixo do necessário.</span>`;
  return `<span class="feasibility-ok">✅ No ritmo atual (R$ ${plan.capacity.toFixed(2)}/mês), viável.</span>`;
}
function updateGoalPreview() {
  const preview = document.getElementById('goal-planning-preview');
  if (!preview) return;
  const target = parseFloat(document.getElementById('goal-target')?.value);
  const saved = parseFloat(document.getElementById('goal-saved-initial')?.value) || 0;
  const deadline = document.getElementById('goal-deadline')?.value || null;
  if (!target || target <= 0) { preview.style.display = 'none'; return; }
  const plan = calculateGoalPlanning(target, saved, deadline);
  preview.innerHTML = generateGoalStatsGrid(plan) + `<div>${goalPlanningText(plan)}</div>`;
  preview.style.display = 'block';
}
function renderPlanningSummary() {
  const box = document.getElementById('planning-summary-box');
  if (!box) return;
  const capacity = monthlySavingsCapacity();
  const activeGoals = goals.filter(g => g.saved < g.target);
  if (activeGoals.length === 0) {
    box.innerHTML = capacity !== null
      ? `<div class="summary-row"><span>Poupança média</span><strong>R$ ${capacity.toFixed(2)}/mês</strong></div><div class="summary-row"><span>Metas ativas</span><strong>Nenhuma</strong></div>`
      : 'Cadastre transações e crie uma meta.';
    return;
  }
  let totalMonthlyRequired = 0, someWithoutDeadline = false;
  activeGoals.forEach(g => {
    const plan = calculateGoalPlanning(g.target, g.saved, g.deadline);
    if (plan.monthlyRequired) totalMonthlyRequired += plan.monthlyRequired; else someWithoutDeadline = true;
  });
  const lines = [];
  lines.push(`<div class="summary-row"><span>Poupança média</span><strong>${capacity !== null ? `R$ ${capacity.toFixed(2)}/mês` : 'sem histórico'}</strong></div>`);
  lines.push(`<div class="summary-row"><span>Necessário p/ metas${someWithoutDeadline ? ' (algumas sem prazo)' : ''}</span><strong>R$ ${totalMonthlyRequired.toFixed(2)}/mês</strong></div>`);
  if (capacity !== null) {
    const diff = capacity - totalMonthlyRequired;
    const cls = diff >= 0 ? 'feasibility-ok' : 'feasibility-bad';
    const txt = diff >= 0 ? `✅ Sobram R$ ${diff.toFixed(2)}/mês` : `⚠️ Faltam R$ ${Math.abs(diff).toFixed(2)}/mês`;
    lines.push(`<div class="summary-row"><span class="${cls}">${txt}</span></div>`);
  }
  box.innerHTML = lines.join('');
}
window.addGoalAmount = async function(id) {
  const amountStr = prompt('Quanto deseja adicionar? (R$)');
  if (amountStr === null) return;
  const amount = parseFloat(amountStr);
  if (!amount || amount <= 0) return notify('Valor inválido.', 'error');
  const goal = goals.find(g => g.id === id);
  if (!goal) return;
  const { error } = await _supabase.from('goals').update({ saved: goal.saved + amount }).eq('id', id);
  if (error) return handleSupabaseError(error, 'Erro ao atualizar');
  notify(goal.saved + amount >= goal.target ? '🏆 Meta atingida!' : 'Adicionado!', 'success');
  loadGoals();
};
window.deleteGoal = function(id) {
  showModal('Excluir Meta', 'Remover?', async () => {
    const { error } = await _supabase.from('goals').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao excluir');
    notify('Meta removida!'); loadGoals();
  });
};
function renderGoals() {
  const container = document.getElementById('goals-list-container');
  if (!container) return;
  container.innerHTML = '';
  if (goals.length === 0) { container.innerHTML = '<p style="color: var(--text-muted);">Nenhuma meta cadastrada.</p>'; renderPlanningSummary(); return; }
  goals.forEach(g => {
    const perc = g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0;
    const achieved = g.saved >= g.target;
    const plan = calculateGoalPlanning(g.target, g.saved, g.deadline);
    const card = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="category-card-header">
        <h4>${achieved ? '🏆 ' : ''}${escapeHtml(g.name)}</h4>
        <button class="action-btn btn-del" onclick="deleteGoal('${g.id}')">Excluir</button>
      </div>
      <div style="font-size:13px;color:var(--text-muted);">R$ ${g.saved.toFixed(2)} / R$ ${g.target.toFixed(2)}${g.deadline ? ` · até ${g.deadline.split('-').reverse().join('/')}` : ''}</div>
      <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${perc}%;background:${achieved ? '#10b981' : '#a855f7'};"></div></div>
      ${!achieved ? generateGoalStatsGrid(plan) : ''}
      ${!achieved ? `<div class="goal-planning-box">${goalPlanningText(plan)}</div>` : ''}
      ${!achieved ? `<button class="action-btn btn-pay" onclick="addGoalAmount('${g.id}')" style="width:100%;">💰 Adicionar Valor</button>` : ''}`;
    container.appendChild(card);
  });
  renderPlanningSummary();
}

// --- RECORRÊNCIAS ---
async function processRecurringTransactions() {
  if (!currentUser) return;
  const today = new Date();
  const { data, error } = await _supabase.from('transactions').select('*').eq('user_id', currentUser.id).eq('is_recurring', true);
  if (error || !data) return;
  const groups = {};
  data.forEach(item => { const key = `${item.description}|${item.category}|${item.type}|${Number(item.amount).toFixed(2)}`; (groups[key] = groups[key] || []).push(item); });
  const newTransactions = [];
  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.date) - new Date(b.date));
    const oldest = list[0];
    const oldestDate = new Date(oldest.date + 'T00:00:00');
    const existingMonths = new Set(list.map(i => (i.date || '').slice(0, 7)));
    let cursor = new Date(oldestDate.getFullYear(), oldestDate.getMonth() + 1, 1);
    const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    while (cursor <= currentMonthStart) {
      const mk = localMonthISO(cursor);
      if (!existingMonths.has(mk)) {
        const day = oldestDate.getDate();
        const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const nd = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(day, lastDay));
        newTransactions.push({ user_id: currentUser.id, description: oldest.description, amount: oldest.amount, type: oldest.type, category: oldest.category, date: localDateISO(nd), is_recurring: true, account_id: oldest.account_id || null });
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  });
  if (newTransactions.length > 0) { const { error: e } = await _supabase.from('transactions').insert(newTransactions); if (!e) notify(`🔄 ${newTransactions.length} recorrência(s) gerada(s).`); }
}
async function processRecurringBills() {
  if (!currentUser) return;
  const today = new Date();
  const { data, error } = await _supabase.from('bills').select('*').eq('user_id', currentUser.id).eq('is_recurring', true);
  if (error || !data) return;
  const groups = {};
  data.forEach(item => { const key = `${item.description}|${Number(item.amount).toFixed(2)}`; (groups[key] = groups[key] || []).push(item); });
  const newBills = [];
  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.due_date) - new Date(b.due_date));
    const oldest = list[0];
    const oldestDate = new Date(oldest.due_date + 'T00:00:00');
    const existingMonths = new Set(list.map(i => (i.due_date || '').slice(0, 7)));
    let cursor = new Date(oldestDate.getFullYear(), oldestDate.getMonth() + 1, 1);
    const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    while (cursor <= currentMonthStart) {
      const mk = localMonthISO(cursor);
      if (!existingMonths.has(mk)) {
        const day = oldestDate.getDate();
        const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const nd = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(day, lastDay));
        newBills.push({ user_id: currentUser.id, description: oldest.description, amount: oldest.amount, due_date: localDateISO(nd), status: 'Pendente', account_id: oldest.account_id || null, is_recurring: true });
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  });
  if (newBills.length > 0) await _supabase.from('bills').insert(newBills);
}

// --- SÉRIE ---
window.openSeriesEditing = function(id) {
  const t = transactions.find(x => x.id === id);
  if (!t) return;
  seriesInEditing = t;
  document.getElementById('series-new-desc').value = t.desc;
  document.getElementById('series-new-val').value = t.val;
  document.getElementById('series-modal').style.display = 'flex';
};
function closeSeriesEditing() { document.getElementById('series-modal').style.display = 'none'; seriesInEditing = null; }
async function confirmSeriesEditing() {
  if (!seriesInEditing) return;
  const newDesc = document.getElementById('series-new-desc').value.trim();
  const newValStr = document.getElementById('series-new-val').value;
  const newVal = newValStr ? parseFloat(newValStr) : null;
  if (!newDesc && !newVal) return notify('Preencha descrição ou valor.', 'error');
  const updateData = {};
  if (newDesc) updateData.description = newDesc;
  if (newVal && newVal > 0) updateData.amount = newVal;
  const { error } = await _supabase.from('transactions').update(updateData).eq('user_id', currentUser.id).eq('description', seriesInEditing.desc).eq('category', seriesInEditing.cat).eq('type', seriesInEditing.type).eq('is_recurring', true).gte('date', seriesInEditing.date);
  if (error) return handleSupabaseError(error, 'Erro ao atualizar série');
  notify('Série atualizada!', 'success');
  closeSeriesEditing();
  await loadTransactionsCloud();
}

// --- CONTAS A PAGAR ---
async function loadBillsCloud() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('bills').select('*').eq('user_id', currentUser.id);
  if (error) { handleSupabaseError(error, 'Erro contas'); bills = []; renderBills(); renderCashFlowForecast(); return; }
  bills = data.map(item => ({ id: item.id, userId: item.user_id, desc: item.description, val: parseFloat(item.amount), dueDate: item.due_date, status: item.status, accountId: item.account_id, isRecurring: !!item.is_recurring }));
  renderBills(); renderCashFlowForecast();
}
async function handleSaveBill(e) {
  e.preventDefault();
  const desc = document.getElementById('bill-desc').value.trim();
  const val = parseFloat(document.getElementById('bill-val').value);
  const dueDate = document.getElementById('bill-duedate').value;
  const accountId = document.getElementById('bill-account')?.value || null;
  const isRecurring = document.getElementById('bill-recurring')?.checked || false;
  if (!desc) { notify('⚠️ Descrição obrigatória.', 'error'); document.getElementById('bill-desc').focus(); return; }
  if (!val || val <= 0) { notify('⚠️ Valor inválido.', 'error'); document.getElementById('bill-val').focus(); return; }
  if (!dueDate) { notify('⚠️ Data obrigatória.', 'error'); document.getElementById('bill-duedate').focus(); return; }
  if (accountId && !accounts.some(a => a.id === accountId)) return notify('⚠️ Conta já não existe.', 'error');
  const { error } = await _supabase.from('bills').insert([{ user_id: currentUser.id, description: desc, amount: val, due_date: dueDate, status: 'Pendente', account_id: accountId, is_recurring: isRecurring }]);
  if (error) return handleSupabaseError(error, 'Erro ao agendar');
  notify('✅ Conta agendada!', 'success');
  e.target.reset();
  await loadBillsCloud();
}
function renderBills() {
  const tbody = document.getElementById('bills-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (bills.length === 0) { tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:32px;">Nenhuma conta agendada. Use o formulário acima.</td></tr>'; return; }
  const todayStr = localDateISO();
  bills.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  bills.forEach(b => {
    let cls = 'badge-pending', txt = 'Pendente';
    if (b.status === 'Paga') { cls = 'badge-paid'; txt = 'Paga'; }
    else if (b.dueDate < todayStr) { cls = 'badge-late'; txt = 'Vencida'; }
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${b.dueDate.split('-').reverse().join('/')}</td>
      <td>${escapeHtml(b.desc)}${b.isRecurring ? ' 🔄' : ''}</td>
      <td>R$ ${b.val.toFixed(2)}</td>
      <td><span class="badge ${cls}">${txt}</span></td>
      <td>${b.status !== 'Paga' ? `<button class="action-btn btn-pay" onclick="payBill('${b.id}')">Pagar</button>` : ''}<button class="action-btn btn-del" onclick="deleteBill('${b.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
}
window.payBill = async function(id) {
  const b = bills.find(item => item.id === id);
  if (!b) return;
  const { error: errB } = await _supabase.from('bills').update({ status: 'Paga' }).eq('id', id);
  if (errB) return handleSupabaseError(errB, 'Erro ao pagar');
  await _supabase.from('transactions').insert([{ user_id: currentUser.id, description: `Pagamento: ${b.desc}`, amount: b.val, type: 'Despesa', category: 'Geral', date: localDateISO(), account_id: b.accountId || null }]);
  notify('Conta paga e lançada!', 'success');
  loadBillsCloud(); loadTransactionsCloud();
};
window.deleteBill = function(id) {
  showModal('Excluir Conta', 'Remover?', async () => {
    const { error } = await _supabase.from('bills').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao excluir');
    notify('Conta removida!'); loadBillsCloud();
  });
};
function checkUpcomingBills() {
  const today = new Date(); const in3 = new Date(); in3.setDate(today.getDate() + 3);
  const tStr = localDateISO(today), lStr = localDateISO(in3);
  const up = bills.filter(b => b.status === 'Pendente' && b.dueDate >= tStr && b.dueDate <= lStr);
  if (up.length > 0) notify(`⚠️ ${up.length} conta(s) a vencer nos próximos dias!`);
}

// --- TRANSAÇÕES ---
async function loadTransactionsCloud() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('transactions').select('*').eq('user_id', currentUser.id).order('date', { ascending: false });
  if (error) { handleSupabaseError(error, 'Erro transações'); transactions = []; renderData(); return; }
  transactions = data.map(item => ({
    id: item.id, userId: item.user_id, desc: item.description, val: parseFloat(item.amount),
    type: item.type, cat: item.category, date: item.date, tags: item.tags || '',
    isRecurring: !!item.is_recurring, accountId: item.account_id,
    currency: item.currency || 'BRL', receiptUrl: item.receipt_url || null
  }));
  renderData(); renderCashFlowForecast();
}
async function handleSaveTransaction(e) {
  e.preventDefault();
  const id = document.getElementById('trans-id').value;
  const desc = document.getElementById('trans-desc').value.trim();
  const val = parseFloat(document.getElementById('trans-val').value);
  const type = document.getElementById('trans-type').value;
  const cat = document.getElementById('trans-cat').value;
  const date = document.getElementById('trans-date').value;
  const tags = normalizeTags(document.getElementById('trans-tags').value);
  const isRecurring = document.getElementById('trans-recurring').checked;
  const accountId = document.getElementById('trans-account').value || null;
  const currency = document.getElementById('moeda').value || 'BRL';
  if (!desc) return notify('Descrição obrigatória.', 'error');
  if (!val || val <= 0) return notify('Valor inválido.', 'error');
  if (!date) return notify('Data obrigatória.', 'error');
  const payload = { user_id: currentUser.id, description: desc, amount: val, type, category: cat, date, tags, is_recurring: isRecurring, account_id: accountId, currency };
  const receiptInput = document.getElementById('comprovante');
  const receiptFile = receiptInput?.files?.[0];
  if (receiptFile) {
    try {
      const path = `${currentUser.id}/${Date.now()}_${receiptFile.name}`;
      const { error: upErr } = await _supabase.storage.from('receipts').upload(path, receiptFile);
      if (upErr) { console.error(upErr); notify('⚠️ Comprovativo não anexado.', 'error'); }
      else { const { data: urlD } = _supabase.storage.from('receipts').getPublicUrl(path); payload.receipt_url = urlD?.publicUrl || null; }
    } catch (err) { console.error(err); }
  }
  if (id) {
    const { error } = await _supabase.from('transactions').update(payload).eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao atualizar');
    notify('Lançamento atualizado!', 'success');
  } else {
    const { error } = await _supabase.from('transactions').insert([payload]);
    if (error) return handleSupabaseError(error, 'Erro ao guardar');
    notify('Lançamento salvo!', 'success');
  }
  document.getElementById('trans-id').value = '';
  e.target.reset();
  document.getElementById('trans-date').valueAsDate = new Date();
  document.getElementById('form-title').innerText = 'Novo Lançamento Financeiro';
  const comp = document.getElementById('comprovante'); if (comp) comp.value = '';
  await loadTransactionsCloud(); loadWallets();
}
window.editTransaction = function(id) {
  const t = transactions.find(item => item.id === id);
  if (!t) return;
  document.getElementById('trans-id').value = t.id;
  document.getElementById('trans-desc').value = t.desc;
  document.getElementById('trans-val').value = t.val;
  document.getElementById('trans-type').value = t.type;
  document.getElementById('trans-cat').value = t.cat;
  document.getElementById('trans-date').value = t.date;
  document.getElementById('trans-tags').value = t.tags;
  document.getElementById('trans-recurring').checked = t.isRecurring;
  if (document.getElementById('trans-account')) document.getElementById('trans-account').value = t.accountId || '';
  if (document.getElementById('moeda')) document.getElementById('moeda').value = t.currency || 'BRL';
  document.getElementById('form-title').innerText = 'Editar Lançamento';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
window.deleteTransaction = function(id) {
  showModal('Excluir Lançamento', 'Terá alguns segundos para desfazer.', () => {
    const idx = transactions.findIndex(t => t.id === id);
    if (idx === -1) return;
    const removed = transactions[idx];
    transactions.splice(idx, 1);
    renderData(); loadWallets();
    const tid = setTimeout(async () => {
      delete pendingExclusions[id];
      const { error } = await _supabase.from('transactions').delete().eq('id', id);
      if (error) { console.error(error); await loadTransactionsCloud(); }
    }, EXCLUSION_UNDO_TIME_MS);
    pendingExclusions[id] = tid;
    notifyWithAction('Lançamento removido.', '↩️ Desfazer', () => {
      const p = pendingExclusions[id]; if (p) { clearTimeout(p); delete pendingExclusions[id]; }
      transactions.push(removed);
      transactions.sort((a, b) => new Date(b.date) - new Date(a.date));
      renderData(); loadWallets();
      notify('Exclusão anulada!');
    });
  });
};

// --- PROJEÇÃO ---
function renderCashFlowForecast() {
  const f30 = document.getElementById('forecast-30d'), f60 = document.getElementById('forecast-60d'), f90 = document.getElementById('forecast-90d');
  if (!f30 || !f60 || !f90) return;
  const currentBalance = transactions.reduce((s, t) => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    return s + (t.type === 'Receita' ? v : -v);
  }, 0);
  const today = new Date(), todayISO = localDateISO(today);
  function calc(days) {
    const targetDate = new Date(today); targetDate.setDate(today.getDate() + days);
    const targetISO = localDateISO(targetDate);
    let total = currentBalance;
    bills.filter(b => b.status === 'Pendente').forEach(b => { if (b.dueDate >= todayISO && b.dueDate <= targetISO) total -= b.val; });
    const rec = transactions.filter(t => t.isRecurring), seen = new Set();
    rec.forEach(t => {
      const d = new Date(t.date + 'T00:00:00'), day = d.getDate();
      let next = new Date(today.getFullYear(), today.getMonth(), day);
      if (next <= today) next = new Date(today.getFullYear(), today.getMonth() + 1, day);
      while (next <= targetDate) {
        const k = `${t.desc}|${localDateISO(next)}`;
        if (!seen.has(k)) {
          seen.add(k);
          const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
          total += (t.type === 'Receita' ? v : -v);
        }
        next = new Date(next.getFullYear(), next.getMonth() + 1, day);
      }
    });
    return total;
  }
  const b30 = calc(30), b60 = calc(60), b90 = calc(90);
  f30.innerText = `R$ ${b30.toFixed(2)}`; f30.style.color = b30 >= 0 ? '#10b981' : '#f43f5e';
  f60.innerText = `R$ ${b60.toFixed(2)}`; f60.style.color = b60 >= 0 ? '#3b82f6' : '#f43f5e';
  f90.innerText = `R$ ${b90.toFixed(2)}`; f90.style.color = b90 >= 0 ? '#a855f7' : '#f43f5e';
}

// --- RENDER ---
function renderData() {
  const search = (document.getElementById('search-input')?.value || '').toLowerCase();
  const filterType = document.getElementById('filter-type')?.value || 'Todos';
  const monthPicker = document.getElementById('month-picker')?.value || '';
  const accountFilter = document.getElementById('dash-account-filter')?.value || '';
  const dateStart = document.getElementById('filter-date-start')?.value || '';
  const dateEnd = document.getElementById('filter-date-end')?.value || '';

  let filtered = transactions.filter(t => {
    const desc = (t.desc || '').toLowerCase(), tags = (t.tags || '').toLowerCase();
    const matchSearch = desc.includes(search) || tags.includes(search);
    const matchType = filterType === 'Todos' || t.type === filterType;
    let matchDate = true;
    if (monthPicker) matchDate = (t.date || '').startsWith(monthPicker);
    else {
      if (dateStart && (t.date || '') < dateStart) matchDate = false;
      if (dateEnd && (t.date || '') > dateEnd) matchDate = false;
    }
    let matchAccount = true; if (accountFilter) matchAccount = t.accountId === accountFilter;
    return matchSearch && matchType && matchDate && matchAccount;
  });
  lastFilteredItems = filtered;
  let totalRec = 0, totalDesp = 0;
  filtered.forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    if (t.type === 'Receita') totalRec += v; else totalDesp += v;
  });
  const balance = totalRec - totalDesp;
  const elR = document.getElementById('val-receita'), elD = document.getElementById('val-despesa'), elS = document.getElementById('val-saldo');
  if (elR) elR.innerText = `R$ ${totalRec.toFixed(2)}`;
  if (elD) elD.innerText = `R$ ${totalDesp.toFixed(2)}`;
  if (elS) { elS.innerText = `R$ ${balance.toFixed(2)}`; elS.style.color = balance >= 0 ? '#10b981' : '#f43f5e'; }
  updateBudget(totalDesp); updateTable(filtered); updateCharts(filtered, totalRec);
  renderCategories(); renderWallets();
}
function updateBudget(totalExpenses) {
  const limitInput = document.getElementById('budget-limit'), fill = document.getElementById('budget-progress'), badge = document.getElementById('budget-alert-badge'), text = document.getElementById('budget-text');
  if (!limitInput || !fill) return;
  const limit = parseFloat(limitInput.value) || 5000;
  const perc = limit > 0 ? Math.min(100, (totalExpenses / limit) * 100) : 0;
  fill.style.width = `${perc}%`;
  fill.style.background = perc >= 100 ? '#f43f5e' : (perc >= 80 ? '#f59e0b' : '#a855f7');
  if (badge) { if (perc >= 90) badge.classList.remove('hidden'); else badge.classList.add('hidden'); }
  if (text) text.innerText = `${perc.toFixed(1)}% do limite (R$ ${totalExpenses.toFixed(2)} / R$ ${limit.toFixed(2)})`;
}
function updateTable(list) {
  const tbody = document.getElementById('table-body'); if (!tbody) return;
  tbody.innerHTML = '';
  if (list.length === 0) { tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:32px;">Nenhum lançamento.</td></tr>'; return; }
  list.forEach(t => {
    const notBrl = t.currency && t.currency !== 'BRL';
    const conv = notBrl ? convertToBRL(t.val, t.currency) : null;
    const tagsHtml = t.tags ? t.tags.split(',').filter(Boolean).map(tag => `<span class="tag-chip-click" onclick="filterByTag('${escapeHtml(tag.trim())}')">#${escapeHtml(tag.trim())}</span>`).join('') : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${(t.date || '').split('-').reverse().join('/')}</td>
      <td>${escapeHtml(t.desc)} ${tagsHtml ? `<br><small>${tagsHtml}</small>` : ''}${t.receiptUrl ? `<br><a class="receipt-thumb-link" href="#" onclick="openReceiptModal('${escapeHtml(t.receiptUrl)}'); return false;">📎 Ver Comprovativo</a>` : ''}</td>
      <td>${escapeHtml(t.cat)}</td>
      <td><span class="badge ${t.type === 'Receita' ? 'badge-paid' : 'badge-late'}">${t.type}</span></td>
      <td style="color:${t.type === 'Receita' ? '#10b981' : '#f43f5e'};font-weight:700;">${t.type === 'Receita' ? '+' : '-'} ${currencySymbol(t.currency)} ${t.val.toFixed(2)}${notBrl ? `<span class="currency-badge">${t.currency} · ≈ R$ ${conv.toFixed(2)}</span>` : ''}</td>
      <td><button class="action-btn btn-edit" onclick="editTransaction('${t.id}')">Editar</button>${t.isRecurring ? `<button class="btn-series" onclick="openSeriesEditing('${t.id}')" title="Editar série">🔄 Série</button>` : ''}<button class="action-btn btn-del" onclick="deleteTransaction('${t.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
}
window.filterByTag = function(tag) {
  const inp = document.getElementById('search-input');
  if (inp) { inp.value = tag; renderData(); notify(`Filtrado por tag: #${tag}`); }
};
function updateCharts(filtered, totalRec) {
  if (typeof Chart === 'undefined') return;
  const barCtx = document.getElementById('barChart')?.getContext('2d');
  const doughCtx = document.getElementById('doughnutChart')?.getContext('2d');
  const compareCtx = document.getElementById('compareChart')?.getContext('2d');
  const annualCtx = document.getElementById('annualChart')?.getContext('2d');
  const weeklyCtx = document.getElementById('graficoSemanal')?.getContext('2d');

  let rec = 0, desp = 0;
  filtered.forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; if (t.type === 'Receita') rec += v; else desp += v; });

  if (barCtx) {
    if (barChartInstance) barChartInstance.destroy();
    barChartInstance = new Chart(barCtx, {
      type: 'bar',
      data: { labels: ['Entradas', 'Saídas'], datasets: [{ label: 'R$', data: [rec, desp], backgroundColor: ['#10b981', '#f43f5e'], borderRadius: 8 }] },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
    });
  }

  const catMap = {};
  filtered.filter(t => t.type === 'Despesa').forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; catMap[t.cat] = (catMap[t.cat] || 0) + v; });
  if (doughCtx) {
    if (doughnutChartInstance) doughnutChartInstance.destroy();
    doughnutChartInstance = new Chart(doughCtx, {
      type: 'doughnut',
      data: { labels: Object.keys(catMap), datasets: [{ data: Object.values(catMap), backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e', '#e9d5ff'] }] },
      options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } } }
    });
  }

  const today = new Date();
  const cm = localMonthISO(today);
  const pm = localMonthISO(new Date(today.getFullYear(), today.getMonth() - 1, 1));

  let curExp = 0, prevExp = 0;
  transactions.filter(t => t.type === 'Despesa').forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    if ((t.date || '').startsWith(cm)) curExp += v;
    if ((t.date || '').startsWith(pm)) prevExp += v;
  });

  if (compareCtx) {
    if (compareChartInstance) compareChartInstance.destroy();
    compareChartInstance = new Chart(compareCtx, {
      type: 'bar',
      data: { labels: ['Mês Anterior', 'Mês Atual'], datasets: [{ label: 'Despesas (R$)', data: [prevExp, curExp], backgroundColor: ['#6b21a8', '#a855f7'], borderRadius: 8 }] },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
    });
  }

  if (annualCtx) {
    const labels = [], data = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const ym = localMonthISO(d);
      labels.push(d.toLocaleString('pt-PT', { month: 'short', year: '2-digit' }));
      let total = 0;
      transactions.filter(t => t.type === 'Despesa' && (t.date || '').startsWith(ym)).forEach(t => { total += t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; });
      data.push(total);
    }
    if (annualChartInstance) annualChartInstance.destroy();
    annualChartInstance = new Chart(annualCtx, {
      type: 'line',
      data: { labels, datasets: [{ label: 'Gastos (R$)', data, borderColor: '#a855f7', backgroundColor: 'rgba(168, 85, 247, 0.15)', fill: true, tension: 0.35, pointBackgroundColor: '#a855f7' }] },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
    });
  }

  if (weeklyCtx) {
    const weekdays = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    const perDay = [0, 0, 0, 0, 0, 0, 0];
    filtered.filter(t => t.type === 'Despesa').forEach(t => {
      const idx = new Date((t.date || '') + 'T00:00:00').getDay();
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      perDay[idx] += v;
    });
    if (weeklyChartInstance) weeklyChartInstance.destroy();
    weeklyChartInstance = new Chart(weeklyCtx, {
      type: 'bar',
      data: { labels: weekdays, datasets: [{ label: 'Gastos por dia (R$)', data: perDay, backgroundColor: '#a855f7', borderRadius: 8 }] },
      options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
    });
  }

  generateAiInsights(curExp, prevExp, totalRec);
}

// --- SIMULADOR ---
window.calcularJurosCompostos = function() {
  const initial = parseFloat(document.getElementById('sim-initial').value) || 0;
  const monthly = parseFloat(document.getElementById('sim-monthly').value) || 0;
  const annualRate = parseFloat(document.getElementById('sim-rate').value) || 0;
  const years = parseInt(document.getElementById('sim-years').value) || 0;
  if (years <= 0) return notify('Período inválido.', 'error');
  const monthlyRate = Math.pow(1 + (annualRate / 100), 1 / 12) - 1;
  let total = initial, invested = initial;
  const labels = ['Ano 0'], dt = [initial], di = [initial];
  for (let y = 1; y <= years; y++) {
    for (let m = 1; m <= 12; m++) { total = (total + monthly) * (1 + monthlyRate); invested += monthly; }
    labels.push(`Ano ${y}`); dt.push(Math.round(total * 100) / 100); di.push(Math.round(invested * 100) / 100);
  }
  document.getElementById('sim-res-total').innerText = `R$ ${total.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-invested').innerText = `R$ ${invested.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-interest').innerText = `R$ ${(total - invested).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  renderSimulatorChart(labels, dt, di);
};
function renderSimulatorChart(labels, dt, di) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('simulatorChart')?.getContext('2d'); if (!ctx) return;
  if (simulatorChartInstance) simulatorChartInstance.destroy();
  simulatorChartInstance = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [
      { label: 'Património (R$)', data: dt, borderColor: '#a855f7', backgroundColor: 'rgba(168, 85, 247, 0.1)', fill: true, tension: 0.3 },
      { label: 'Investido (R$)', data: di, borderColor: '#64748b', borderDash: [5, 5], fill: false, tension: 0.3 }
    ] },
    options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
  });
}

// --- INSIGHTS IA ---
function generateAiInsights(currentExpense, previousExpense, totalRec) {
  const panel = document.getElementById('painel-insights');
  if (!panel || panel.dataset.aiReal === 'true') return;
  let text = '🤖 <strong>Insights:</strong> ';
  if (currentExpense > previousExpense && previousExpense > 0) {
    const inc = (((currentExpense - previousExpense) / previousExpense) * 100).toFixed(1);
    text += `Gastos aumentaram ${inc}% vs mês passado.`;
  } else if (totalRec > 0 && currentExpense > totalRec * 0.8) text += 'Despesas > 80% das receitas.';
  else text += 'Finanças equilibradas.';
  panel.innerHTML = `${text} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>`;
}
window.updateAiInsights = async function(force) {
  const panel = document.getElementById('painel-insights'); if (!panel) return;
  const now = Date.now();
  if (!force && (now - lastAiInsightTime) < AI_INSIGHT_INTERVAL_MS) return;
  const curBtn = document.getElementById('btn-refresh-insights');
  if (curBtn) { curBtn.disabled = true; curBtn.innerText = '🤖 A pensar...'; }
  try {
    const today = new Date(), cm = localMonthISO(today);
    const summary = { currentMonth: cm, totalReceitas: 0, totalDespesas: 0, expensesPerCategory: {} };
    transactions.filter(t => (t.date || '').startsWith(cm)).forEach(t => {
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      if (t.type === 'Receita') summary.totalReceitas += v;
      else { summary.totalDespesas += v; summary.expensesPerCategory[t.cat] = (summary.expensesPerCategory[t.cat] || 0) + v; }
    });
    const { data: { session } } = await _supabase.auth.getSession();
    const response = await fetch(AI_FUNCTION_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'insights', summary }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    if (!data.insight) throw new Error('Sem insight');
    panel.dataset.aiReal = 'true';
    panel.innerHTML = `🤖 <strong>Insight (IA):</strong> ${escapeHtml(data.insight)} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>`;
    lastAiInsightTime = now;
  } catch (err) {
    console.warn('IA indisponível:', err.message);
    if (force) notify('⚠️ IA indisponível.', 'error');
    panel.dataset.aiReal = 'false';
    const btn = document.getElementById('btn-refresh-insights');
    if (btn) { btn.disabled = false; btn.innerText = '🔄 Atualizar com IA'; }
  }
};

// --- INVESTIMENTOS ---
async function loadInvestments() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('investments').select('*').eq('user_id', currentUser.id);
  if (error) { handleSupabaseError(error, 'Erro investimentos'); investments = []; renderInvestments(); return; }
  investments = data.map(i => ({ id: i.id, name: i.name, type: i.type, qty: parseFloat(i.quantity) || 0, avgPrice: parseFloat(i.avg_price) || 0, currentPrice: parseFloat(i.current_price) || 0 }));
  renderInvestments();
}
async function handleSaveInvestment(e) {
  e.preventDefault();
  const name = document.getElementById('inv-name').value.trim();
  const type = document.getElementById('inv-type').value;
  const qty = parseFloat(document.getElementById('inv-qty').value);
  const avgPrice = parseFloat(document.getElementById('inv-avg-price').value);
  const currentPrice = parseFloat(document.getElementById('inv-current-price').value);
  if (!name) return notify('Nome obrigatório.', 'error');
  if (!qty || qty <= 0) return notify('Qtd inválida.', 'error');
  if (!avgPrice || avgPrice <= 0) return notify('Preço médio inválido.', 'error');
  if (!currentPrice || currentPrice <= 0) return notify('Preço atual inválido.', 'error');
  const { error } = await _supabase.from('investments').insert([{ user_id: currentUser.id, name, type, quantity: qty, avg_price: avgPrice, current_price: currentPrice }]);
  if (error) return handleSupabaseError(error, 'Erro ao guardar');
  notify('Ativo adicionado!', 'success');
  e.target.reset(); loadInvestments();
}
window.deleteInvestment = function(id) {
  showModal('Excluir Ativo', 'Remover?', async () => {
    const { error } = await _supabase.from('investments').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro ao excluir');
    notify('Ativo removido!'); loadInvestments();
  });
};
function renderInvestments() {
  const tbody = document.getElementById('investments-table-body'); if (!tbody) return;
  tbody.innerHTML = '';
  if (investments.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:24px;">Nenhum ativo.</td></tr>';
    const elInv = document.getElementById('val-investido'), elAtual = document.getElementById('val-atual-investimentos'), elProf = document.getElementById('val-rentabilidade');
    if (elInv) elInv.innerText = 'R$ 0,00'; if (elAtual) elAtual.innerText = 'R$ 0,00'; if (elProf) elProf.innerText = '0%';
    renderRebalanceChart(); return;
  }
  let totalInv = 0, totalCur = 0;
  investments.forEach(inv => {
    const invT = inv.qty * inv.avgPrice, curT = inv.qty * inv.currentPrice;
    const prof = invT > 0 ? ((curT - invT) / invT) * 100 : 0;
    totalInv += invT; totalCur += curT;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(inv.name)}</td><td>${escapeHtml(inv.type)}</td><td>${inv.qty}</td>
      <td>R$ ${inv.avgPrice.toFixed(2)}</td><td>R$ ${inv.currentPrice.toFixed(2)}</td>
      <td>R$ ${curT.toFixed(2)}</td>
      <td style="color:${prof >= 0 ? '#34d399' : '#f43f5e'};font-weight:700;">${prof.toFixed(2)}%</td>
      <td><button class="action-btn btn-del" onclick="deleteInvestment('${inv.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
  const totalProf = totalInv > 0 ? ((totalCur - totalInv) / totalInv) * 100 : 0;
  const elInv = document.getElementById('val-investido'), elAtual = document.getElementById('val-atual-investimentos'), elProf = document.getElementById('val-rentabilidade');
  if (elInv) elInv.innerText = `R$ ${totalInv.toFixed(2)}`;
  if (elAtual) elAtual.innerText = `R$ ${totalCur.toFixed(2)}`;
  if (elProf) { elProf.innerText = `${totalProf.toFixed(2)}%`; elProf.style.color = totalProf >= 0 ? '#34d399' : '#f43f5e'; }
  renderRebalanceChart();
}
function renderRebalanceChart() {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('rebalanceChart')?.getContext('2d'); if (!ctx) return;
  if (rebalanceChartInstance) rebalanceChartInstance.destroy();
  const byType = {};
  investments.forEach(inv => { const t = inv.qty * inv.currentPrice; byType[inv.type] = (byType[inv.type] || 0) + t; });
  rebalanceChartInstance = new Chart(ctx, { type: 'doughnut', data: { labels: Object.keys(byType), datasets: [{ data: Object.values(byType), backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e'] }] }, options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } } } });
}

// --- PARTILHA ---
async function handleShareInvite(e) {
  e.preventDefault();
  const email = document.getElementById('share-email').value.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return notify('E-mail inválido.', 'error');
  const { error } = await _supabase.from('shared_accounts').insert([{ owner_id: currentUser.id, shared_with_email: email }]);
  if (error) return handleSupabaseError(error, 'Erro ao enviar convite');
  notify('Convite enviado!', 'success');
  e.target.reset(); loadShares();
}
async function loadShares() {
  if (!currentUser) return;
  const container = document.getElementById('shares-list-container'); if (!container) return;
  const { data, error } = await _supabase.from('shared_accounts').select('*').eq('owner_id', currentUser.id);
  if (error) return;
  container.innerHTML = data.length > 0
    ? `<p style="font-size:14px;color:var(--text-muted);">Partilhado com: <strong>${data.map(d => escapeHtml(d.shared_with_email)).join(', ')}</strong></p>`
    : '<p style="font-size:14px;color:var(--text-muted);">Nenhum compartilhamento ativo.</p>';
}

// --- OPEN FINANCE ---
window.sincronizarContaBancaria = async function() {
  const btn = document.getElementById('btn-open-finance');
  if (typeof PluggyConnect === 'undefined') return notify('⚠️ Widget Pluggy não carregou.', 'error');
  if (btn) { btn.disabled = true; btn.innerText = '🏦 A preparar...'; }
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    const response = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-connect-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    if (!data.connectToken) throw new Error('Sem token');
    const pluggyConnect = new PluggyConnect({
      connectToken: data.connectToken, includeSandbox: true,
      onSuccess: async (itemData) => { notify('✅ Banco conectado! A importar...', 'success'); await importViaPluggy(itemData.item.id); },
      onError: (err) => { console.error(err); notify('⚠️ Erro na conexão.', 'error'); },
      onClose: () => { if (btn) { btn.disabled = false; btn.innerText = '🏦 Open Finance'; } }
    });
    pluggyConnect.init();
  } catch (err) { console.error(err); notify('⚠️ Open Finance indisponível.', 'error'); }
  finally { if (btn) { btn.disabled = false; btn.innerText = '🏦 Open Finance'; } }
};
async function importViaPluggy(itemId) {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    const response = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }, body: JSON.stringify({ itemId }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    notify(`🏦 ${data.imported} transação(ões) importada(s)!`, 'success');
    await loadTransactionsCloud(); await loadWallets();
  } catch (err) { console.error(err); notify('⚠️ Erro ao importar.', 'error'); }
}

// --- OCR ---
window.lerNotaFiscalViaIA = async function(file) {
  if (!file) return;
  const statusOcr = document.getElementById('status-ocr');
  if (statusOcr) statusOcr.innerText = '🤖 IA a ler...';
  try {
    const base64 = await new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = () => res(String(reader.result).split(',')[1]);
      reader.onerror = () => rej(new Error('Falha ao ler.'));
      reader.readAsDataURL(file);
    });
    const { data: { session } } = await _supabase.auth.getSession();
    const response = await fetch(AI_FUNCTION_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'ocr', mediaType: file.type || 'image/jpeg', imageBase64: base64 }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    if (data.descricao) document.getElementById('trans-desc').value = data.descricao;
    if (data.valor) document.getElementById('trans-val').value = data.valor;
    if (data.data) document.getElementById('trans-date').value = data.data;
    document.getElementById('trans-type').value = 'Despesa';
    if (statusOcr) statusOcr.innerText = '✅ Dados extraídos — confira!';
    notify('Nota lida pela IA!', 'success');
  } catch (err) {
    console.error(err);
    if (statusOcr) statusOcr.innerText = '⚠️ Não foi possível ler.';
    notify('⚠️ IA indisponível.', 'error');
  }
};

// --- EXPORTAÇÕES ---
window.exportarExcel = function() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  if (typeof XLSX === 'undefined') return notify('Biblioteca Excel não carregada.', 'error');
  const data = lastFilteredItems.map(t => ({ Data: t.date, Descrição: t.desc, Categoria: t.cat, Tipo: t.type, Valor: t.val, Moeda: t.currency || 'BRL' }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lançamentos');
  XLSX.writeFile(wb, 'Relatorio_FluxoPro.xlsx');
  notify('Excel gerado!', 'success');
};
function exportCSV() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  let csv = 'Data,Descricao,Categoria,Tipo,Valor\n';
  lastFilteredItems.forEach(t => { csv += `${t.date},"${String(t.desc).replace(/"/g, '""')}","${String(t.cat).replace(/"/g, '""')}",${t.type},${t.val}\n`; });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'extrato_fluxopro.csv'; a.click();
  URL.revokeObjectURL(url);
  notify('CSV exportado!', 'success');
}
function exportPDF() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  if (typeof window.jspdf === 'undefined') return notify('Biblioteca PDF não carregada.', 'error');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFillColor(15, 11, 28); doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(16); doc.setFont('helvetica', 'bold');
  doc.text('⚡ FluxoPro Enterprise', 14, 18);
  doc.setFontSize(9); doc.setFont('helvetica', 'normal');
  doc.text('Relatório Financeiro', 14, 24);
  doc.text(`Gerado: ${new Date().toLocaleDateString('pt-PT')}`, 150, 24);
  const rows = lastFilteredItems.map(t => [t.date, t.desc, t.cat, t.type, `R$ ${t.val.toFixed(2)}`]);
  if (typeof doc.autoTable === 'function') {
    doc.autoTable({ head: [['Data', 'Descrição', 'Categoria', 'Tipo', 'Valor']], body: rows, startY: 38, theme: 'striped', headStyles: { fillColor: [168, 85, 247], textColor: 255, fontStyle: 'bold' }, alternateRowStyles: { fillColor: [248, 250, 252] } });
  }
  doc.save('extrato_fluxopro_executivo.pdf');
  notify('PDF gerado!', 'success');
}

// --- BACKUP JSON ---
window.exportBackupJSON = function() {
  if (!currentUser) return notify('Sem sessão.', 'error');
  const backup = {
    exportedAt: new Date().toISOString(),
    version: '1.0',
    user: { email: currentUser.email, name: currentUser.name },
    transactions, bills, categories, accounts, goals, investments, shares
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `fluxopro_backup_${localDateISO()}.json`; a.click();
  URL.revokeObjectURL(url);
  notify('💾 Backup JSON exportado!', 'success');
};
function initBackupRestore() {
  const btnExp = document.getElementById('btn-backup-export');
  const btnImp = document.getElementById('btn-backup-import');
  const fileInp = document.getElementById('backup-file-input');
  if (btnExp) btnExp.addEventListener('click', exportBackupJSON);
  if (btnImp && fileInp) {
    btnImp.addEventListener('click', () => fileInp.click());
    fileInp.addEventListener('change', (e) => { if (e.target.files.length > 0) handleBackupRestore(e.target.files[0]); });
  }
}
async function handleBackupRestore(file) {
  if (!currentUser) return notify('Sem sessão.', 'error');
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data.transactions) return notify('Backup inválido.', 'error');
    showModal('Restaurar Backup', `Restaurar ${data.transactions.length} transação(ões), ${data.bills?.length || 0} conta(s), ${data.categories?.length || 0} categoria(s)? Isto irá ADICIONAR os dados ao seu perfil atual.`, async () => {
      let count = 0;
      if (data.transactions?.length) {
        const rows = data.transactions.map(t => ({ user_id: currentUser.id, description: t.desc || t.description, amount: t.val || t.amount, type: t.type, category: t.cat || t.category, date: t.date, tags: t.tags || '', is_recurring: !!t.isRecurring, currency: t.currency || 'BRL' }));
        const { error } = await _supabase.from('transactions').insert(rows);
        if (!error) count += rows.length;
      }
      if (data.bills?.length) {
        const rows = data.bills.map(b => ({ user_id: currentUser.id, description: b.desc || b.description, amount: b.val || b.amount, due_date: b.dueDate || b.due_date, status: b.status || 'Pendente', is_recurring: !!b.isRecurring }));
        await _supabase.from('bills').insert(rows);
      }
      if (data.categories?.length) {
        const existingNames = new Set(categories.map(c => c.name.toLowerCase()));
        const rows = data.categories.filter(c => !existingNames.has((c.name || '').toLowerCase())).map(c => ({ user_id: currentUser.id, name: c.name, limit_val: c.limit || 0 }));
        if (rows.length) await _supabase.from('categories').insert(rows);
      }
      if (data.goals?.length) {
        const rows = data.goals.map(g => ({ user_id: currentUser.id, name: g.name, target: g.target, saved: g.saved || 0, deadline: g.deadline, start_date: g.startDate }));
        await _supabase.from('goals').insert(rows);
      }
      if (data.investments?.length) {
        const rows = data.investments.map(i => ({ user_id: currentUser.id, name: i.name, type: i.type, quantity: i.qty || i.quantity, avg_price: i.avgPrice || i.avg_price, current_price: i.currentPrice || i.current_price }));
        await _supabase.from('investments').insert(rows);
      }
      notify(`✅ Backup restaurado! ${count} transação(ões).`, 'success');
      await startSystem();
    });
  } catch (err) { notify('Erro ao ler backup: ' + err.message, 'error'); }
}

// --- IMPORTAÇÃO ---
function initImport() {
  const btnImport = document.getElementById('btn-import-file');
  const fileInput = document.getElementById('import-file-input');
  const defaults = document.getElementById('import-defaults');
  const btnConfirm = document.getElementById('btn-import-confirm');
  if (btnImport && fileInput) {
    btnImport.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => { if (e.target.files.length > 0) { if (defaults) defaults.style.display = 'grid'; } });
  }
  if (btnConfirm) btnConfirm.addEventListener('click', () => { handleImportFile(); if (defaults) defaults.style.display = 'none'; });
}
async function handleImportFile() {
  if (!currentUser) return notify('Sessão inválida.', 'error');
  const fileInput = document.getElementById('import-file-input');
  const accountId = document.getElementById('import-default-account')?.value || null;
  const defaultCat = document.getElementById('import-default-cat')?.value || 'Geral';
  if (!fileInput?.files?.length) return notify('Selecione um ficheiro CSV/OFX.', 'error');
  const file = fileInput.files[0];
  Papa.parse(file, {
    header: false, skipEmptyLines: true,
    complete: async function(results) {
      const news = []; let startIdx = 0;
      const firstRow = results.data[0];
      if (firstRow && isNaN(parseFloat(String(firstRow[2] || '').replace(',', '.')))) startIdx = 1;
      for (let i = startIdx; i < results.data.length; i++) {
        const row = results.data[i];
        if (row.length >= 3 && row[0] && row[1] && row[2]) {
          const val = parseFloat(String(row[2]).replace(',', '.'));
          if (!isNaN(val) && val !== 0) {
            news.push({ user_id: currentUser.id, description: String(row[1]).trim(), amount: Math.abs(val), type: val < 0 ? 'Despesa' : 'Receita', category: defaultCat, date: String(row[0]).trim(), account_id: accountId });
          }
        }
      }
      if (news.length === 0) return notify('Nenhuma transação válida.', 'error');
      const { error } = await _supabase.from('transactions').insert(news);
      if (error) return handleSupabaseError(error, 'Erro ao importar');
      notify(`✅ ${news.length} transação(ões) importada(s)!`, 'success');
      fileInput.value = '';
      await loadTransactionsCloud(); loadWallets();
    },
    error: function(err) { notify('Erro ao ler ficheiro: ' + err.message, 'error'); }
  });
}

// --- FILTROS DE DATA ---
function initDateRangeFilter() {
  const start = document.getElementById('filter-date-start');
  const end = document.getElementById('filter-date-end');
  const clear = document.getElementById('btn-clear-dates');
  if (start) start.addEventListener('change', renderData);
  if (end) end.addEventListener('change', renderData);
  if (clear) clear.addEventListener('click', () => { if (start) start.value = ''; if (end) end.value = ''; renderData(); });
}

// --- ONLINE/OFFLINE ---
function initOnlineIndicator() {
  const banner = document.getElementById('offline-banner');
  if (!banner) return;
  function update() { banner.style.display = navigator.onLine ? 'none' : 'block'; }
  window.addEventListener('online', () => { update(); notify('✅ Ligação restaurada', 'success'); });
  window.addEventListener('offline', () => { update(); notify('⚠️ Sem internet', 'error'); });
  update();
}

// --- MFA ---
async function renderMfaStatus() {
  const container = document.getElementById('mfa-setup-container');
  const text = document.getElementById('mfa-status-text');
  if (!container || !text) return;
  const { data, error } = await _supabase.auth.mfa.listFactors();
  if (error) return;
  const totpFactor = data.totp?.find(f => f.status === 'verified');
  if (totpFactor) {
    text.innerText = 'Estado: 2FA Ativo';
    container.innerHTML = `<button onclick="disableMfa('${totpFactor.id}')" class="btn-del">Desativar 2FA</button>`;
  } else {
    text.innerText = 'Estado: 2FA Inativo';
    container.innerHTML = `<button onclick="startMfaSetup()" class="btn-primary">Configurar 2FA</button>`;
  }
}
window.startMfaSetup = async function() {
  const { data, error } = await _supabase.auth.mfa.enroll({ factorType: 'totp' });
  if (error) return notify('Erro 2FA: ' + error.message, 'error');
  pendingMfaFactorId = data.id;
  const container = document.getElementById('mfa-setup-container');
  container.innerHTML = `
    <p>Leia o QR Code com Google Authenticator:</p>
    <div style="margin: 10px 0;"><img src="${data.totp.qr_code}" alt="QR" style="max-width:200px;"></div>
    <div class="input-group"><label>Código:</label><input type="text" id="mfa-setup-code" placeholder="000000" maxlength="6"></div>
    <button onclick="confirmMfaSetup()" class="btn-primary">Ativar 2FA</button>`;
};
window.confirmMfaSetup = async function() {
  const code = document.getElementById('mfa-setup-code').value.trim();
  const { data: challenge, error: errC } = await _supabase.auth.mfa.challenge({ factorId: pendingMfaFactorId });
  if (errC) return notify('Erro: ' + errC.message, 'error');
  const { error: errV } = await _supabase.auth.mfa.verify({ factorId: pendingMfaFactorId, challengeId: challenge.id, code });
  if (errV) return notify('Código inválido.', 'error');
  notify('2FA ativado!', 'success');
  renderMfaStatus();
};
window.disableMfa = async function(factorId) {
  showModal('Desativar 2FA', 'Confirma?', async () => {
    const { error } = await _supabase.auth.mfa.unenroll({ factorId });
    if (error) return notify('Erro: ' + error.message, 'error');
    notify('2FA desativado.');
    renderMfaStatus();
  });
};

// --- SUPORTE ---
window.enviarMensagemSuporte = function(e) {
  e.preventDefault();
  notify('Mensagem enviada! Entraremos em contacto.', 'success');
  e.target.reset();
};
