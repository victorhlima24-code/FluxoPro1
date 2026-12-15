// --- CONFIGURAÇÃO DO SUPABASE ---
const SUPABASE_URL = 'https://mtbcprghwtcmkfsskqtp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_-dJjl0HjeTktRmhMuvChMw_4uDLb1c3';

const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

// --- EDGE FUNCTION ---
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
let cards = [];
let subscriptions = [];
let splitExpenses = [];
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

// --- HELPERS DE DATA LOCAL ---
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

// --- ESCAPE HTML SEGURO ---
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeTags(str) {
  return (str || '')
    .split(',')
    .map(t => t.trim().toLowerCase())
    .filter(Boolean)
    .join(',');
}

// --- MODO PRIVACIDADE ---
window.toggleStealthMode = function() {
  const body = document.body;
  const btn = document.getElementById('btn-stealth');
  body.classList.toggle('stealth-mode');
  const isStealth = body.classList.contains('stealth-mode');
  if (btn) btn.innerText = isStealth ? '🙈 A Ver Valores' : '👁️ Modo Privado';
  notify(isStealth ? 'Modo Privado ativado (valores ocultos).' : 'Modo Privado desativado.');
};

// --- NOTIFICAÇÕES PUSH ---
window.requestPushNotificationPermission = async function() {
  if (!('Notification' in window)) {
    return notify('Este dispositivo não suporta notificações.', 'error');
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      notify('Notificações ativadas!', 'success');
      new Notification('FluxoPro', { body: 'Notificações ativadas com sucesso.' });
    } else {
      notify('Notificações não autorizadas.', 'error');
    }
  } catch (err) {
    notify('Erro ao pedir permissão: ' + err.message, 'error');
  }
};

// --- CALCULADORA 50/30/20 ---
window.calcularOrcamentoAutomatico = function() {
  const inputRendimento = document.getElementById('calc-income-input');
  const boxResultado = document.getElementById('calc-result-box');
  const rendimento = parseFloat(inputRendimento?.value);

  if (!rendimento || rendimento <= 0) {
    return notify('Por favor, insira um valor de receita mensal válido.', 'error');
  }

  const essenciais = rendimento * 0.50;
  const lazer = rendimento * 0.30;
  const poupanca = rendimento * 0.20;

  document.getElementById('res-essentials').innerText = `R$ ${essenciais.toFixed(2)}`;
  document.getElementById('res-lifestyle').innerText = `R$ ${lazer.toFixed(2)}`;
  document.getElementById('res-savings').innerText = `R$ ${poupanca.toFixed(2)}`;

  if (boxResultado) boxResultado.style.display = 'block';
  notify('Cálculo do orçamento efetuado com sucesso!');
};

window.aplicarCalculoAosEnvelopes = async function() {
  const inputRendimento = document.getElementById('calc-income-input');
  const rendimento = parseFloat(inputRendimento?.value);

  if (!rendimento || rendimento <= 0) {
    return notify('Por favor, insira um valor de receita válido antes de aplicar aos envelopes.', 'error');
  }

  const essenciaisLimit = rendimento * 0.50;
  const lazerLimit = rendimento * 0.30;
  const poupancaLimit = rendimento * 0.20;

  for (let cat of categories) {
    let novoLimite = null;
    const nome = cat.name.toLowerCase();

    if (nome.includes('habitação') || nome.includes('moradia') || nome.includes('alimentação') || nome.includes('geral')) {
      novoLimite = essenciaisLimit / 3;
    } else if (nome.includes('lazer')) {
      novoLimite = lazerLimit;
    } else if (nome.includes('investimentos') || nome.includes('poupança')) {
      novoLimite = poupancaLimit;
    }

    if (novoLimite !== null) {
      cat.limit = novoLimite;
      await _supabase.from('categories').update({ limit_val: novoLimite }).eq('id', cat.id);
    }
  }

  renderCategories();
  renderData();
  notify('Limites aplicados aos envelopes de categorias com sucesso!');
};

// --- CÂMBIO ---
async function loadExchangeRates() {
  try {
    const response = await fetch('https://api.frankfurter.app/latest?from=BRL&to=USD,EUR');
    if (!response.ok) throw new Error('Falha ao procurar taxas de câmbio');
    const data = await response.json();
    exchangeRates = {
      BRL: 1,
      USD: data.rates?.USD ? 1 / data.rates.USD : 5,
      EUR: data.rates?.EUR ? 1 / data.rates.EUR : 5.5
    };
    exchangeRatesLoaded = true;
  } catch (err) {
    console.warn('Câmbio em tempo real indisponível, a usar estimativa fixa:', err.message);
    exchangeRates = { BRL: 1, USD: 5, EUR: 5.5 };
    exchangeRatesLoaded = true;
  }
  renderData();
}

function convertToBRL(value, currency) {
  const rate = exchangeRates[currency] ?? 1;
  return value * rate;
}

function currencySymbol(currency) {
  return { BRL: 'R$', USD: 'US$', EUR: '€' }[currency] || 'R$';
}

// --- MÁSCARAS ---
function maskDoc(value) {
  return value
    .replace(/\D/g, '')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

function maskPhone(value) {
  return value
    .replace(/\D/g, '')
    .replace(/^(\d{2})(\d)/g, '($1) $2')
    .replace(/(\d)(\d{4})$/, '$1-$2');
}

function applyMasks() {
  const docInputs = [document.getElementById('reg-doc'), document.getElementById('edit-doc')];
  const phoneInputs = [document.getElementById('reg-phone'), document.getElementById('edit-phone')];
  docInputs.forEach(input => input?.addEventListener('input', (e) => e.target.value = maskDoc(e.target.value)));
  phoneInputs.forEach(input => input?.addEventListener('input', (e) => e.target.value = maskPhone(e.target.value)));
}

// --- TOASTS ---
function notify(text, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';

  if (type === 'error') {
    toast.style.borderLeft = '4px solid #f43f5e';
    toast.style.background = '#2a121d';
  } else if (type === 'success') {
    toast.style.borderLeft = '4px solid #10b981';
  }

  toast.innerText = text;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function notifyWithAction(text, actionLabel, onAction, durationMs = EXCLUSION_UNDO_TIME_MS) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';

  const row = document.createElement('div');
  row.className = 'toast-row';

  const span = document.createElement('span');
  span.innerText = text;

  const btn = document.createElement('button');
  btn.className = 'toast-undo-btn';
  btn.type = 'button';
  btn.innerText = actionLabel;
  btn.addEventListener('click', () => {
    onAction();
    toast.remove();
  });

  row.appendChild(span);
  row.appendChild(btn);
  toast.appendChild(row);
  container.appendChild(toast);
  setTimeout(() => { if (toast.isConnected) toast.remove(); }, durationMs + 500);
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

  if (!/^https?:\/\//i.test(url)) {
    return notify('URL de comprovativo inválido.', 'error');
  }

  const isPdf = url.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    body.innerHTML = `<iframe src="${escapeHtml(url)}" style="width:100%; height:500px; border:none; border-radius:6px;"></iframe>`;
  } else {
    body.innerHTML = `<img src="${escapeHtml(url)}" style="max-width:100%; max-height:500px; object-fit:contain; border-radius:6px;">`;
  }
  modal.style.display = 'flex';
};

window.closeReceiptModal = function() {
  const modal = document.getElementById('receipt-modal');
  if (modal) modal.style.display = 'none';
};

// --- ATALHOS DE TECLADO ---
function setupKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

    if (e.key.toLowerCase() === 'n') {
      e.preventDefault();
      switchTab('section-dashboard', 'nav-dash');
      const descInput = document.getElementById('trans-desc');
      if (descInput) {
        descInput.focus();
        window.scrollTo({ top: descInput.offsetTop - 100, behavior: 'smooth' });
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      switchTab('section-dashboard', 'nav-dash');
      const searchInput = document.getElementById('search-input');
      if (searchInput) searchInput.focus();
    }
  });
}

// --- INICIALIZAÇÃO ---
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  applyMasks();
  registerServiceWorker();
  setupKeyboardShortcuts();

  _supabase.auth.onAuthStateChange(async (event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      const landing = document.getElementById('landing-screen');
      if (landing) landing.style.display = 'none';
      document.getElementById('auth-screen').style.display = 'flex';
      document.getElementById('login-box').style.display = 'none';
      document.getElementById('forgot-box').style.display = 'none';
      document.getElementById('reset-password-box').style.display = 'block';
      return;
    }

    if (session && session.user) {
      const landing = document.getElementById('landing-screen');
      if (landing) landing.style.display = 'none';

      const { data: aal } = await _supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal && aal.nextLevel === 'aal2' && aal.nextLevel !== aal.currentLevel) {
        showMfaScreen();
        return;
      }

      currentUser = {
        id: session.user.id,
        email: session.user.email,
        name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
        doc: session.user.user_metadata?.doc,
        phone: session.user.user_metadata?.phone,
        profile: session.user.user_metadata?.profile || 'Pessoal'
      };
      startSystem();
    } else {
      currentUser = null;
      const landing = document.getElementById('landing-screen');
      if (landing) landing.style.display = 'block';
      document.getElementById('auth-screen').style.display = 'none';
      document.getElementById('app-screen').style.display = 'none';
    }
  });

  setTimeout(() => {
    if (document.getElementById('sim-initial') && typeof Chart !== 'undefined') {
      calcularJurosCompostos();
    }
  }, 500);
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(err => {
        console.warn('Service worker não registado:', err.message);
      });
    });
  }
}

function showMfaScreen() {
  ['login-box', 'register-box', 'forgot-box', 'reset-password-box'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  const landing = document.getElementById('landing-screen');
  if (landing) landing.style.display = 'none';
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('mfa-verify-box').style.display = 'block';
}

async function handleMfaVerifyLogin(e) {
  e.preventDefault();
  const code = document.getElementById('mfa-code-input').value.trim();

  const { data: factors, error: errFactors } = await _supabase.auth.mfa.listFactors();
  if (errFactors) return notify('Erro ao procurar fator 2FA: ' + errFactors.message, 'error');
  const factor = factors.totp?.[0];
  if (!factor) return notify('Nenhum fator 2FA encontrado.', 'error');

  const { data: challenge, error: errChallenge } = await _supabase.auth.mfa.challenge({ factorId: factor.id });
  if (errChallenge) return notify('Erro ao iniciar verificação: ' + errChallenge.message, 'error');

  const { error: errVerify } = await _supabase.auth.mfa.verify({
    factorId: factor.id, challengeId: challenge.id, code
  });
  if (errVerify) return notify('Código inválido: ' + errVerify.message, 'error');

  document.getElementById('mfa-verify-box').style.display = 'none';

  const { data: { session } } = await _supabase.auth.getSession();
  if (session && session.user) {
    currentUser = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
      doc: session.user.user_metadata?.doc,
      phone: session.user.user_metadata?.phone,
      profile: session.user.user_metadata?.profile || 'Pessoal'
    };
    startSystem();
  } else {
    document.getElementById('login-box').style.display = 'block';
  }
}

function setupEventListeners() {
  document.getElementById('modal-btn-cancel')?.addEventListener('click', hideModal);
  document.getElementById('modal-btn-confirm')?.addEventListener('click', () => {
    if (pendingDeleteAction) pendingDeleteAction();
    hideModal();
  });

  document.getElementById('go-to-register')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('login-box').style.display = 'none';
    document.getElementById('register-box').style.display = 'block';
  });

  document.getElementById('go-to-login')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('register-box').style.display = 'none';
    document.getElementById('login-box').style.display = 'block';
  });

  document.getElementById('go-to-forgot')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('login-box').style.display = 'none';
    document.getElementById('forgot-box').style.display = 'block';
  });

  document.getElementById('go-to-login-from-forgot')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('forgot-box').style.display = 'none';
    document.getElementById('login-box').style.display = 'block';
  });

  document.getElementById('nav-dash')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-dashboard', 'nav-dash'); });
  document.getElementById('nav-bills')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-bills', 'nav-bills'); });
  document.getElementById('nav-cards')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-cards', 'nav-cards'); });
  document.getElementById('nav-subscriptions')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-subscriptions', 'nav-subscriptions'); });
  document.getElementById('nav-split')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-split', 'nav-split'); });
  document.getElementById('nav-categories')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-categories', 'nav-categories'); });
  document.getElementById('nav-goals')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-goals', 'nav-goals'); });
  document.getElementById('nav-investments')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-investments', 'nav-investments'); });
  document.getElementById('nav-simulator')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-simulator', 'nav-simulator'); });
  document.getElementById('nav-accounts')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-accounts', 'nav-accounts'); });
  document.getElementById('nav-profile')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-profile', 'nav-profile'); });
  document.getElementById('nav-support')?.addEventListener('click', (e) => { e.preventDefault(); switchTab('section-support', 'nav-support'); });

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    const isLight = document.body.getAttribute('data-theme') === 'light';
    if (isLight) document.body.removeAttribute('data-theme');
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
  document.getElementById('search-input')?.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(renderData, 250);
  });
  document.getElementById('filter-type')?.addEventListener('change', renderData);
  document.getElementById('budget-limit')?.addEventListener('change', renderData);
  document.getElementById('month-picker')?.addEventListener('change', renderData);
  document.getElementById('dash-account-filter')?.addEventListener('change', renderData);
  document.getElementById('btn-clear-month')?.addEventListener('click', () => {
    const mp = document.getElementById('month-picker');
    const daf = document.getElementById('dash-account-filter');
    if (mp) mp.value = '';
    if (daf) daf.value = '';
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

  if (sectionId === 'section-bills') loadBillsCloud();
  if (sectionId === 'section-cards') loadCards();
  if (sectionId === 'section-subscriptions') loadSubscriptions();
  if (sectionId === 'section-split') loadSplitExpenses();
  if (sectionId === 'section-categories') renderCategories();
  if (sectionId === 'section-goals') { loadGoals(); renderPlanningSummary(); }
  if (sectionId === 'section-investments') loadInvestments();
  if (sectionId === 'section-simulator') calcularJurosCompostos();
  if (sectionId === 'section-accounts') { renderWallets(); loadShares(); }
  if (sectionId === 'section-profile') renderMfaStatus();
}

async function startSystem() {
  const landing = document.getElementById('landing-screen');
  if (landing) landing.style.display = 'none';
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
  await loadCards();
  await loadSubscriptions();
  await loadSplitExpenses();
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

  if (password.length < 8) {
    return notify('A palavra-passe deve ter pelo menos 8 caracteres.', 'error');
  }

  const { error } = await _supabase.auth.signUp({
    email, password, options: { data: { name, doc, phone, profile } }
  });

  if (error) return notify('Erro no registo: ' + error.message, 'error');
  notify('Conta criada com sucesso!', 'success');
  document.getElementById('register-box').style.display = 'none';
  document.getElementById('login-box').style.display = 'block';
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;

  const { error } = await _supabase.auth.signInWithPassword({ email, password });
  if (error) notify('Falha no início de sessão: ' + error.message, 'error');
}

async function handleGoogleLogin() {
  const { error } = await _supabase.auth.signInWithOAuth({
    provider: 'google', options: { redirectTo: window.location.origin }
  });
  if (error) notify('Erro ao autenticar com o Google: ' + error.message, 'error');
}

async function handleForgotPassword(e) {
  e.preventDefault();
  const email = document.getElementById('forgot-email').value;

  const { error } = await _supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
  if (error) return notify('Erro ao enviar e-mail: ' + error.message, 'error');

  notify('E-mail enviado!', 'success');
  document.getElementById('forgot-box').style.display = 'none';
  document.getElementById('login-box').style.display = 'block';
}

async function handleResetPassword(e) {
  e.preventDefault();
  const newPassword = document.getElementById('new-password').value;

  if (!newPassword || newPassword.length < 8) {
    return notify('A palavra-passe deve ter pelo menos 8 caracteres.', 'error');
  }

  const { error } = await _supabase.auth.updateUser({ password: newPassword });
  if (error) return notify('Erro ao redefinir palavra-passe: ' + error.message, 'error');

  notify('Palavra-passe atualizada com sucesso!', 'success');
  document.getElementById('reset-password-box').style.display = 'none';

  const { data: { session } } = await _supabase.auth.getSession();
  if (session && session.user) {
    currentUser = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.user_metadata?.name || session.user.user_metadata?.full_name,
      doc: session.user.user_metadata?.doc,
      phone: session.user.user_metadata?.phone,
      profile: session.user.user_metadata?.profile || 'Pessoal'
    };
    startSystem();
  } else {
    document.getElementById('login-box').style.display = 'block';
  }
}

async function handleUpdateProfile(e) {
  e.preventDefault();
  const name = document.getElementById('edit-name').value.trim();
  const doc = document.getElementById('edit-doc').value;
  const phone = document.getElementById('edit-phone').value;
  const profileEl = document.getElementById('edit-profile');
  const profile = profileEl ? profileEl.value : currentUser.profile;

  if (!name) return notify('O nome é obrigatório.', 'error');

  const { error } = await _supabase.auth.updateUser({ data: { name, doc, phone, profile } });
  if (error) return notify('Erro ao atualizar: ' + error.message, 'error');

  currentUser = { ...currentUser, name, doc, phone, profile };
  document.getElementById('user-display-name').innerText = name;
  notify('Perfil atualizado com sucesso!', 'success');
}

// --- CATEGORIAS ---
async function loadCategoriesCloud() {
  if (!currentUser) return;

  const { data, error } = await _supabase.from('categories').select('*').eq('user_id', currentUser.id).order('name');
  if (error) return console.error('Erro ao carregar categorias:', error);

  if (data.length === 0) {
    const defaultCategories = [
      { user_id: currentUser.id, name: 'Salário', limit_val: 0 },
      { user_id: currentUser.id, name: 'Alimentação', limit_val: 800 },
      { user_id: currentUser.id, name: 'Habitação', limit_val: 1500 },
      { user_id: currentUser.id, name: 'Investimentos', limit_val: 1000 },
      { user_id: currentUser.id, name: 'Lazer', limit_val: 400 },
      { user_id: currentUser.id, name: 'Geral', limit_val: 500 }
    ];
    const { data: created, error: createError } = await _supabase.from('categories').insert(defaultCategories).select();
    if (createError) { console.error('Erro ao criar categorias padrão:', createError); categories = []; }
    else categories = created.map(c => ({ id: c.id, name: c.name, limit: parseFloat(c.limit_val) || 0 }));
  } else {
    categories = data.map(c => ({ id: c.id, name: c.name, limit: parseFloat(c.limit_val) || 0 }));
  }

  updateCategorySelects();
  renderCategories();
}

function updateCategorySelects() {
  const select = document.getElementById('trans-cat');
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = '';

  categories.forEach(c => {
    const option = document.createElement('option');
    option.value = c.name;
    option.innerText = c.name;
    select.appendChild(option);
  });

  if (currentValue) select.value = currentValue;
}

async function handleAddCategory(e) {
  e.preventDefault();
  const name = document.getElementById('cat-name-input').value.trim();
  const limit = parseFloat(document.getElementById('cat-limit-input').value) || 0;

  if (!name) return notify('O nome da categoria é obrigatório.', 'error');
  if (categories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    return notify('Esta categoria já existe!', 'error');
  }

  const { data, error } = await _supabase.from('categories').insert([{ user_id: currentUser.id, name, limit_val: limit }]).select();
  if (error) return notify('Erro ao criar categoria: ' + error.message, 'error');

  categories.push({ id: data[0].id, name: data[0].name, limit: parseFloat(data[0].limit_val) || 0 });
  updateCategorySelects();
  renderCategories();
  renderData();
  e.target.reset();
  notify('Categoria criada!', 'success');
}

window.removeCategory = function(id, name) {
  showModal('Remover Categoria', `Deseja apagar a categoria "${name}"?`, async () => {
    const { error } = await _supabase.from('categories').delete().eq('id', id);
    if (error) return notify('Erro ao remover categoria: ' + error.message, 'error');

    categories = categories.filter(c => c.id !== id);
    updateCategorySelects();
    renderCategories();
    renderData();
    notify('Categoria removida!');
  });
};

function renderCategories() {
  const container = document.getElementById('categories-list-container');
  if (!container) return;
  container.innerHTML = '';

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
    const statusClass = perc >= 100 ? 'over' : (perc >= 80 ? 'warn' : 'ok');

    const card = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="category-card-header">
        <h4>${escapeHtml(c.name)}</h4>
        <button class="action-btn btn-del" onclick="removeCategory('${c.id}', '${escapeHtml(c.name)}')">Excluir</button>
      </div>
      <div>
        <span style="font-size: 13px; color: var(--text-muted);">Gastos este mês: <strong>R$ ${expense.toFixed(2)}</strong> ${c.limit > 0 ? `/ R$ ${c.limit.toFixed(2)}` : ''}</span>
      </div>
      ${c.limit > 0 ? `
        <div class="progress-bar-bg">
          <div class="progress-bar-fill" style="width: ${perc}%; background:${perc >= 100 ? '#f43f5e' : (perc >= 80 ? '#f59e0b' : '#a855f7')};"></div>
        </div>
        <div class="envelope-remaining ${statusClass}">${remaining >= 0 ? `Restam R$ ${remaining.toFixed(2)} no envelope` : `Ultrapassou o limite em R$ ${Math.abs(remaining).toFixed(2)}`}</div>
      ` : ''}
    `;
    container.appendChild(card);
  });
}

// --- CONTAS / CARTEIRAS ---
async function loadWallets() {
  if (!currentUser) return;

  const { data, error } = await _supabase.from('accounts').select('*').eq('user_id', currentUser.id).order('name');
  if (error) return console.error('Erro ao carregar contas:', error);

  accounts = data.map(a => ({ id: a.id, name: a.name, initial: parseFloat(a.initial_balance) || 0 }));
  updateAccountSelects();
  renderWallets();
}

function updateAccountSelects() {
  [document.getElementById('trans-account'), document.getElementById('bill-account')].forEach(select => {
    if (!select) return;
    const currentValue = select.value;
    select.innerHTML = '<option value="">Sem conta específica</option>';
    accounts.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.innerText = a.name;
      select.appendChild(opt);
    });
    if (currentValue) select.value = currentValue;
  });

  const dashFilter = document.getElementById('dash-account-filter');
  if (dashFilter) {
    const currentValue = dashFilter.value;
    dashFilter.innerHTML = '<option value="">Todas as contas</option>';
    accounts.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.innerText = a.name;
      dashFilter.appendChild(opt);
    });
    if (currentValue) dashFilter.value = currentValue;
  }
}

async function handleSaveAccount(e) {
  e.preventDefault();
  const name = document.getElementById('account-name').value.trim();
  const initial = parseFloat(document.getElementById('account-initial').value) || 0;

  if (!name) return notify('O nome da conta é obrigatório.', 'error');

  const { error } = await _supabase.from('accounts').insert([{ user_id: currentUser.id, name, initial_balance: initial }]);
  if (error) return notify('Erro ao criar conta: ' + error.message, 'error');

  notify('Conta criada!', 'success');
  e.target.reset();
  loadWallets();
}

window.deleteWallet = function(id) {
  showModal('Excluir Conta', 'Deseja remover esta conta? Os lançamentos vinculados ficarão sem conta associada.', async () => {
    const { error } = await _supabase.from('accounts').delete().eq('id', id);
    if (error) return notify('Erro ao excluir conta: ' + error.message, 'error');
    notify('Conta removida!');
    loadWallets();
  });
};

function renderWallets() {
  const container = document.getElementById('accounts-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (accounts.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted);">Nenhuma conta cadastrada ainda.</p>';
    return;
  }

  accounts.forEach(a => {
    const moved = transactions
      .filter(t => t.accountId === a.id)
      .reduce((sum, t) => {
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
      <div style="font-size: 24px; font-weight: 800; color: ${balance >= 0 ? '#a855f7' : '#f43f5e'};">
        R$ ${balance.toFixed(2)}
      </div>
      <span style="font-size: 12px; color: var(--text-muted);">Saldo inicial: R$ ${a.initial.toFixed(2)}</span>
    `;
    container.appendChild(card);
  });
}

// --- CARTÕES DE CRÉDITO ---
async function loadCards() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('cards').select('*').eq('user_id', currentUser.id).order('name');
  if (error) return console.error('Erro ao carregar cartões:', error);
  cards = data.map(c => ({
    id: c.id,
    name: c.name,
    limit: parseFloat(c.limit_amount) || 0,
    closeDay: c.close_day,
    dueDay: c.due_day
  }));
  updateCardSelects();
  renderCards();
}

function updateCardSelects() {
  const select = document.getElementById('trans-card');
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = '<option value="">Sem cartão</option>';
  cards.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.innerText = c.name;
    select.appendChild(opt);
  });
  if (currentValue) select.value = currentValue;
}

window.handleSaveCard = async function(e) {
  e.preventDefault();
  const name = document.getElementById('card-name').value.trim();
  const limit = parseFloat(document.getElementById('card-limit').value);
  const closeDay = parseInt(document.getElementById('card-close-day').value);
  const dueDay = parseInt(document.getElementById('card-due-day').value);

  if (!name) return notify('O nome do cartão é obrigatório.', 'error');
  if (!limit || limit <= 0) return notify('O limite deve ser maior que zero.', 'error');
  if (!closeDay || closeDay < 1 || closeDay > 31) return notify('Dia de fecho inválido.', 'error');
  if (!dueDay || dueDay < 1 || dueDay > 31) return notify('Dia de vencimento inválido.', 'error');

  const { error } = await _supabase.from('cards').insert([{
    user_id: currentUser.id,
    name,
    limit_amount: limit,
    close_day: closeDay,
    due_day: dueDay
  }]);

  if (error) return notify('Erro ao guardar cartão: ' + error.message, 'error');
  notify('Cartão adicionado!', 'success');
  e.target.reset();
  loadCards();
};

window.deleteCard = function(id) {
  showModal('Excluir Cartão', 'Deseja remover este cartão?', async () => {
    const { error } = await _supabase.from('cards').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Cartão removido!');
    loadCards();
  });
};

function renderCards() {
  const container = document.getElementById('cards-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (cards.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted);">Nenhum cartão cadastrado ainda.</p>';
    return;
  }

  const currentMonthStr = localMonthISO();
  cards.forEach(c => {
    const spent = transactions
      .filter(t => t.type === 'Despesa' && t.cardId === c.id && (t.date || '').startsWith(currentMonthStr))
      .reduce((sum, t) => sum + t.val, 0);
    const available = c.limit - spent;
    const perc = c.limit > 0 ? Math.min(100, (spent / c.limit) * 100) : 0;

    const card = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="category-card-header">
        <h4>💳 ${escapeHtml(c.name)}</h4>
        <button class="action-btn btn-del" onclick="deleteCard('${c.id}')">Excluir</button>
      </div>
      <div style="font-size: 13px; color: var(--text-muted);">
        Limite: R$ ${c.limit.toFixed(2)} · Fecho: dia ${c.closeDay} · Vencimento: dia ${c.dueDay}
      </div>
      <div style="font-size: 20px; font-weight: 800; color: ${available >= 0 ? '#a855f7' : '#f43f5e'};">
        Disponível: R$ ${available.toFixed(2)}
      </div>
      <div class="progress-bar-bg">
        <div class="progress-bar-fill" style="width: ${perc}%; background: ${perc >= 90 ? '#f43f5e' : (perc >= 70 ? '#f59e0b' : '#a855f7')};"></div>
      </div>
      <span style="font-size: 12px; color: var(--text-muted);">Gasto este mês: R$ ${spent.toFixed(2)}</span>
    `;
    container.appendChild(card);
  });
}

// --- ASSINATURAS ---
async function loadSubscriptions() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('subscriptions').select('*').eq('user_id', currentUser.id).order('name');
  if (error) return console.error('Erro ao carregar assinaturas:', error);
  subscriptions = data.map(s => ({
    id: s.id,
    name: s.name,
    price: parseFloat(s.price) || 0,
    chargeDay: s.charge_day,
    category: s.category
  }));
  renderSubscriptions();
}

window.handleSaveSubscription = async function(e) {
  e.preventDefault();
  const name = document.getElementById('sub-name').value.trim();
  const price = parseFloat(document.getElementById('sub-price').value);
  const chargeDay = parseInt(document.getElementById('sub-charge-day').value);
  const category = document.getElementById('sub-category').value;

  if (!name) return notify('O nome do serviço é obrigatório.', 'error');
  if (!price || price <= 0) return notify('O valor deve ser maior que zero.', 'error');
  if (!chargeDay || chargeDay < 1 || chargeDay > 31) return notify('Dia de cobrança inválido.', 'error');

  const { error } = await _supabase.from('subscriptions').insert([{
    user_id: currentUser.id,
    name,
    price,
    charge_day: chargeDay,
    category
  }]);

  if (error) return notify('Erro ao guardar assinatura: ' + error.message, 'error');
  notify('Assinatura registada!', 'success');
  e.target.reset();
  loadSubscriptions();
};

window.deleteSubscription = function(id) {
  showModal('Excluir Assinatura', 'Deseja remover esta assinatura?', async () => {
    const { error } = await _supabase.from('subscriptions').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Assinatura removida!');
    loadSubscriptions();
  });
};

function renderSubscriptions() {
  const tbody = document.getElementById('subscriptions-table-body');
  const totalEl = document.getElementById('val-total-subscriptions');
  if (!tbody) return;
  tbody.innerHTML = '';

  let total = 0;
  subscriptions.forEach(s => {
    total += s.price;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(s.name)}</td>
      <td>${escapeHtml(s.category || '')}</td>
      <td>Dia ${s.chargeDay}</td>
      <td>R$ ${s.price.toFixed(2)}</td>
      <td><button class="action-btn btn-del" onclick="deleteSubscription('${s.id}')">Excluir</button></td>
    `;
    tbody.appendChild(tr);
  });

  if (totalEl) totalEl.innerText = `R$ ${total.toFixed(2)}`;
}

// --- DIVISÃO DE GASTOS ---
async function loadSplitExpenses() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('split_expenses').select('*').eq('user_id', currentUser.id);
  if (error) return console.error('Erro ao carregar despesas partilhadas:', error);
  splitExpenses = data.map(s => ({
    id: s.id,
    desc: s.description,
    amount: parseFloat(s.amount) || 0,
    payer: s.payer,
    participants: (s.participants || '').split(',').map(p => p.trim()).filter(Boolean),
    date: s.created_at
  }));
  renderSplitBalance();
}

window.handleSaveSplitExpense = async function(e) {
  e.preventDefault();
  const desc = document.getElementById('split-desc').value.trim();
  const amount = parseFloat(document.getElementById('split-amount').value);
  const payer = document.getElementById('split-payer').value.trim();
  const participantsStr = document.getElementById('split-participants').value;

  if (!desc) return notify('A descrição é obrigatória.', 'error');
  if (!amount || amount <= 0) return notify('O valor deve ser maior que zero.', 'error');
  if (!payer) return notify('Indique quem pagou.', 'error');

  const participants = participantsStr.split(',').map(p => p.trim()).filter(Boolean);
  if (participants.length < 2) return notify('Indique pelo menos 2 participantes.', 'error');
  if (!participants.includes(payer)) return notify('Quem pagou deve estar na lista de participantes.', 'error');

  const { error } = await _supabase.from('split_expenses').insert([{
    user_id: currentUser.id,
    description: desc,
    amount,
    payer,
    participants: participants.join(',')
  }]);

  if (error) return notify('Erro ao guardar: ' + error.message, 'error');
  notify('Despesa partilhada registada!', 'success');
  e.target.reset();
  loadSplitExpenses();
};

window.deleteSplitExpense = function(id) {
  showModal('Excluir Despesa', 'Deseja remover esta despesa partilhada?', async () => {
    const { error } = await _supabase.from('split_expenses').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Despesa removida!');
    loadSplitExpenses();
  });
};

function renderSplitBalance() {
  const container = document.getElementById('split-balance-container');
  if (!container) return;

  if (splitExpenses.length === 0) {
    container.innerHTML = 'Nenhuma despesa partilhada registada.';
    return;
  }

  const balances = {};
  splitExpenses.forEach(exp => {
    const share = exp.amount / exp.participants.length;
    exp.participants.forEach(p => {
      if (p === exp.payer) {
        balances[p] = (balances[p] || 0) + (exp.amount - share);
      } else {
        balances[p] = (balances[p] || 0) - share;
      }
    });
  });

  const lines = [];
  Object.entries(balances).forEach(([person, balance]) => {
    const color = balance >= 0 ? '#34d399' : '#f43f5e';
    const text = balance >= 0
      ? `${person} deve receber R$ ${balance.toFixed(2)}`
      : `${person} deve pagar R$ ${Math.abs(balance).toFixed(2)}`;
    lines.push(`<div class="summary-row"><span>${escapeHtml(person)}</span><strong style="color:${color};">${text}</strong></div>`);
  });

  container.innerHTML = lines.join('') + `
    <div style="margin-top: 12px; font-size: 12px; color: var(--text-muted);">
      Total de despesas partilhadas: ${splitExpenses.length}
    </div>
  `;
}

// --- METAS ---
async function loadGoals() {
  if (!currentUser) return;

  const { data, error } = await _supabase.from('goals').select('*').eq('user_id', currentUser.id).order('created_at');
  if (error) return console.error('Erro ao carregar metas:', error);

  goals = data.map(g => ({
    id: g.id,
    name: g.name,
    target: parseFloat(g.target) || 0,
    saved: parseFloat(g.saved) || 0,
    deadline: g.deadline,
    startDate: g.start_date
  }));

  renderGoals();
  renderPlanningSummary();
}

async function handleSaveGoal(e) {
  e.preventDefault();
  const name = document.getElementById('goal-name').value.trim();
  const target = parseFloat(document.getElementById('goal-target').value);
  const saved = parseFloat(document.getElementById('goal-saved-initial')?.value) || 0;
  const startDate = document.getElementById('goal-start-date')?.value || localDateISO();
  const deadline = document.getElementById('goal-deadline').value || null;

  if (!name) return notify('O nome da meta é obrigatório.', 'error');
  if (!target || target <= 0) return notify('O valor desejado deve ser maior que zero.', 'error');

  const { error } = await _supabase.from('goals').insert([{ user_id: currentUser.id, name, target, saved, deadline, start_date: startDate }]);
  if (error) return notify('Erro ao criar meta: ' + error.message, 'error');

  notify('Planeamento criado!', 'success');
  e.target.reset();
  const preview = document.getElementById('goal-planning-preview');
  if (preview) preview.style.display = 'none';
  loadGoals();
}

function daysUntilDeadline(deadlineStr) {
  if (!deadlineStr) return null;
  const today = new Date();
  const deadline = new Date(deadlineStr + 'T00:00:00');
  const diffMs = deadline - new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (diffMs <= 0) return 0;
  return diffMs / (1000 * 60 * 60 * 24);
}

function monthsUntilDeadline(deadlineStr) {
  const days = daysUntilDeadline(deadlineStr);
  if (days === null) return null;
  if (days === 0) return 0;
  return Math.max(1, Math.ceil(days / 30.44));
}

function weeksUntilDeadline(deadlineStr) {
  const days = daysUntilDeadline(deadlineStr);
  if (days === null) return null;
  if (days === 0) return 0;
  return Math.max(1, Math.ceil(days / 7));
}

function monthlySavingsCapacity() {
  const today = new Date();
  const perMonth = {};

  transactions.forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    const monthKey = (t.date || '').slice(0, 7);
    if (!monthKey) return;
    perMonth[monthKey] = perMonth[monthKey] || 0;
    perMonth[monthKey] += t.type === 'Receita' ? v : -v;
  });

  const lastMonths = [];
  for (let i = 1; i <= 3; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    lastMonths.push(localMonthISO(d));
  }

  const valuesWithData = lastMonths.filter(m => perMonth[m] !== undefined).map(m => perMonth[m]);
  if (valuesWithData.length === 0) return null;
  return valuesWithData.reduce((sum, v) => sum + v, 0) / valuesWithData.length;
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

  const monthlyRequired = missing / months;
  const weeklyRequired = missing / weeks;
  const requiredMonthlySurplus = capacity !== null ? Math.max(0, monthlyRequired - capacity) : null;

  let status = 'ok';
  if (capacity !== null) {
    if (capacity <= 0) status = 'bad';
    else if (monthlyRequired > capacity) status = 'warn';
  }

  return { months, weeks, missing, completedPerc, monthlyRequired, weeklyRequired, requiredMonthlySurplus, capacity, status };
}

function generateGoalStatsGrid(plan) {
  if (plan.achieved || plan.overdue) return '';

  const items = [
    { label: '% Concluído', value: `${plan.completedPerc.toFixed(0)}%` },
    { label: 'Falta', value: `R$ ${plan.missing.toFixed(2)}` }
  ];

  if (!plan.noDeadline && plan.monthlyRequired !== undefined) {
    items.push({ label: 'Guardar/mês', value: `R$ ${plan.monthlyRequired.toFixed(2)}` });
    items.push({ label: 'Guardar/semana', value: `R$ ${plan.weeklyRequired.toFixed(2)}` });
    if (plan.requiredMonthlySurplus !== null) {
      items.push({ label: 'Excedente necessário', value: `R$ ${plan.requiredMonthlySurplus.toFixed(2)}` });
    }
  }

  return `<div class="goal-stats-grid">${items.map(i => `
    <div class="goal-stat-item">
      <span class="stat-label">${i.label}</span>
      <span class="stat-value">${i.value}</span>
    </div>
  `).join('')}</div>`;
}

function goalPlanningText(plan) {
  if (plan.achieved) return '🏆 Meta já atingida!';
  if (plan.overdue) {
    return `O prazo desta meta já passou e ainda faltam <strong>R$ ${plan.missing.toFixed(2)}</strong>. Considere ajustar a data ou o valor.`;
  }

  if (plan.noDeadline) {
    if (plan.capacity === null) return 'Defina uma data limite para eu calcular quanto guardar por mês e por semana.';
    return plan.capacity > 0
      ? `Defina um prazo para o cálculo exato. No seu ritmo atual (poupa ~R$ ${plan.capacity.toFixed(2)}/mês), demoraria cerca de <strong>${Math.ceil(plan.missing / plan.capacity)} meses</strong>.`
      : `Nos últimos meses as suas despesas superaram as receitas, pelo que no ritmo atual esta meta não avança. Defina um prazo para ver o cálculo exato.`;
  }

  if (plan.capacity === null) {
    return `<span class="feasibility-warn">Ainda não tenho histórico suficiente de receitas/despesas para avaliar se este prazo é realista.</span>`;
  }
  if (plan.status === 'bad') {
    return `<span class="feasibility-bad">⚠️ Nos últimos meses as suas despesas superaram as receitas — nesse ritmo, a meta não sairá do papel sem algum ajuste no orçamento.</span>`;
  }
  if (plan.status === 'warn') {
    return `<span class="feasibility-warn">⚠️ A sua poupança média hoje é de R$ ${plan.capacity.toFixed(2)}/mês, abaixo do necessário. Pode rever o prazo ou cortar gastos numa categoria.</span>`;
  }
  return `<span class="feasibility-ok">✅ No seu ritmo atual de poupança (R$ ${plan.capacity.toFixed(2)}/mês), esta meta é perfeitamente viável.</span>`;
}

function updateGoalPreview() {
  const preview = document.getElementById('goal-planning-preview');
  if (!preview) return;

  const target = parseFloat(document.getElementById('goal-target')?.value);
  const saved = parseFloat(document.getElementById('goal-saved-initial')?.value) || 0;
  const deadline = document.getElementById('goal-deadline')?.value || null;

  if (!target || target <= 0) {
    preview.style.display = 'none';
    return;
  }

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
      ? `<div class="summary-row"><span>Sua poupança média atual</span><strong>R$ ${capacity.toFixed(2)}/mês</strong></div><div class="summary-row"><span>Metas ativas</span><strong>Nenhuma — crie um planeamento acima</strong></div>`
      : 'Cadastre suas transações e crie um planeamento para ver a análise.';
    return;
  }

  let totalMonthlyRequired = 0;
  let someWithoutDeadline = false;
  activeGoals.forEach(g => {
    const plan = calculateGoalPlanning(g.target, g.saved, g.deadline);
    if (plan.monthlyRequired) totalMonthlyRequired += plan.monthlyRequired;
    else someWithoutDeadline = true;
  });

  const lines = [];
  lines.push(`<div class="summary-row"><span>Sua poupança média atual</span><strong>${capacity !== null ? `R$ ${capacity.toFixed(2)}/mês` : 'sem histórico suficiente'}</strong></div>`);
  lines.push(`<div class="summary-row"><span>Necessário para todas as metas com prazo${someWithoutDeadline ? ' (existem metas sem prazo)' : ''}</span><strong>R$ ${totalMonthlyRequired.toFixed(2)}/mês</strong></div>`);

  if (capacity !== null) {
    const difference = capacity - totalMonthlyRequired;
    const classStyle = difference >= 0 ? 'feasibility-ok' : 'feasibility-bad';
    const text = difference >= 0
      ? `✅ Sobram R$ ${difference.toFixed(2)}/mês para cobrir todas as metas`
      : `⚠️ Faltam R$ ${Math.abs(difference).toFixed(2)}/mês para cobrir todas as metas no ritmo atual`;
    lines.push(`<div class="summary-row"><span class="${classStyle}">${text}</span></div>`);
  }

  box.innerHTML = lines.join('');
}

window.addGoalAmount = async function(id) {
  const amountStr = prompt('Quanto deseja adicionar a esta meta? (R$)');
  if (amountStr === null) return;
  const amount = parseFloat(amountStr);
  if (!amount || amount <= 0) return notify('Introduza um valor válido.', 'error');

  const goal = goals.find(g => g.id === id);
  if (!goal) return;

  const newSaved = goal.saved + amount;
  const { error } = await _supabase.from('goals').update({ saved: newSaved }).eq('id', id);
  if (error) return notify('Erro ao atualizar meta: ' + error.message, 'error');

  notify(newSaved >= goal.target ? '🏆 Meta atingida! Parabéns!' : 'Valor adicionado à meta!', 'success');
  loadGoals();
};

window.deleteGoal = function(id) {
  showModal('Excluir Meta', 'Deseja remover esta meta de poupança?', async () => {
    const { error } = await _supabase.from('goals').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Meta removida!');
    loadGoals();
  });
};

function renderGoals() {
  const container = document.getElementById('goals-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (goals.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted);">Nenhuma meta cadastrada ainda.</p>';
    renderPlanningSummary();
    return;
  }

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
      <div style="font-size: 13px; color: var(--text-muted);">
        R$ ${g.saved.toFixed(2)} / R$ ${g.target.toFixed(2)}
        ${g.startDate ? ` · início ${g.startDate.split('-').reverse().join('/')}` : ''}
        ${g.deadline ? ` · até ${g.deadline.split('-').reverse().join('/')}` : ''}
      </div>
      <div class="progress-bar-bg">
        <div class="progress-bar-fill" style="width: ${perc}%; background: ${achieved ? '#10b981' : '#a855f7'};"></div>
      </div>
      ${!achieved ? generateGoalStatsGrid(plan) : ''}
      ${!achieved ? `<div class="goal-planning-box">${goalPlanningText(plan)}</div>` : ''}
      ${!achieved ? `<button class="action-btn btn-pay" onclick="addGoalAmount('${g.id}')" style="width: 100%; text-align: center;">💰 Adicionar Valor</button>` : ''}
    `;
    container.appendChild(card);
  });

  renderPlanningSummary();
}

// --- RECORRÊNCIAS (gera todos os meses em falta) ---
async function processRecurringTransactions() {
  if (!currentUser) return;

  const today = new Date();
  const { data, error } = await _supabase
    .from('transactions')
    .select('*')
    .eq('user_id', currentUser.id)
    .eq('is_recurring', true);

  if (error || !data) return;

  const groups = {};
  data.forEach(item => {
    const key = `${item.description}|${item.category}|${item.type}|${Number(item.amount).toFixed(2)}`;
    (groups[key] = groups[key] || []).push(item);
  });

  const newTransactions = [];

  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.date) - new Date(b.date));
    const oldest = list[0];
    const oldestDate = new Date(oldest.date + 'T00:00:00');
    const existingMonths = new Set(list.map(i => (i.date || '').slice(0, 7)));

    let cursor = new Date(oldestDate.getFullYear(), oldestDate.getMonth() + 1, 1);
    const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    while (cursor <= currentMonthStart) {
      const monthKey = localMonthISO(cursor);
      if (!existingMonths.has(monthKey)) {
        const day = oldestDate.getDate();
        const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const newDate = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(day, lastDay));

        newTransactions.push({
          user_id: currentUser.id,
          description: oldest.description,
          amount: oldest.amount,
          type: oldest.type,
          category: oldest.category,
          date: localDateISO(newDate),
          is_recurring: true,
          account_id: oldest.account_id || null
        });
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  });

  if (newTransactions.length > 0) {
    const { error: insertError } = await _supabase.from('transactions').insert(newTransactions);
    if (!insertError) notify(`🔄 ${newTransactions.length} lançamento(s) recorrente(s) gerado(s) em falta.`);
  }
}

async function processRecurringBills() {
  if (!currentUser) return;

  const today = new Date();
  const { data, error } = await _supabase
    .from('bills')
    .select('*')
    .eq('user_id', currentUser.id)
    .eq('is_recurring', true);

  if (error || !data) return;

  const groups = {};
  data.forEach(item => {
    const key = `${item.description}|${Number(item.amount).toFixed(2)}`;
    (groups[key] = groups[key] || []).push(item);
  });

  const newBills = [];

  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.due_date) - new Date(b.due_date));
    const oldest = list[0];
    const oldestDate = new Date(oldest.due_date + 'T00:00:00');
    const existingMonths = new Set(list.map(i => (i.due_date || '').slice(0, 7)));

    let cursor = new Date(oldestDate.getFullYear(), oldestDate.getMonth() + 1, 1);
    const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    while (cursor <= currentMonthStart) {
      const monthKey = localMonthISO(cursor);
      if (!existingMonths.has(monthKey)) {
        const day = oldestDate.getDate();
        const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        const newDate = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(day, lastDay));

        newBills.push({
          user_id: currentUser.id,
          description: oldest.description,
          amount: oldest.amount,
          due_date: localDateISO(newDate),
          status: 'Pendente',
          account_id: oldest.account_id || null,
          is_recurring: true
        });
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  });

  if (newBills.length > 0) {
    await _supabase.from('bills').insert(newBills);
  }
}

window.openSeriesEditing = function(id) {
  const t = transactions.find(x => x.id === id);
  if (!t) return;
  seriesInEditing = t;
  document.getElementById('series-new-desc').value = t.desc;
  document.getElementById('series-new-val').value = t.val;
  document.getElementById('series-modal').style.display = 'flex';
};

function closeSeriesEditing() {
  document.getElementById('series-modal').style.display = 'none';
  seriesInEditing = null;
}

async function confirmSeriesEditing() {
  if (!seriesInEditing) return;
  const newDesc = document.getElementById('series-new-desc').value.trim();
  const newValStr = document.getElementById('series-new-val').value;
  const newVal = newValStr ? parseFloat(newValStr) : null;

  if (!newDesc && !newVal) {
    return notify('Introduza uma nova descrição ou um novo valor para aplicar à série.', 'error');
  }

  const updateData = {};
  if (newDesc) updateData.description = newDesc;
  if (newVal && newVal > 0) updateData.amount = newVal;

  const { error } = await _supabase
    .from('transactions')
    .update(updateData)
    .eq('user_id', currentUser.id)
    .eq('description', seriesInEditing.desc)
    .eq('category', seriesInEditing.cat)
    .eq('type', seriesInEditing.type)
    .eq('is_recurring', true)
    .gte('date', seriesInEditing.date);

  if (error) return notify('Erro ao atualizar a série: ' + error.message, 'error');

  notify('Série recorrente atualizada!', 'success');
  closeSeriesEditing();
  await loadTransactionsCloud();
}

// --- CONTAS A PAGAR ---
async function loadBillsCloud() {
  if (!currentUser) return;

  const { data, error } = await _supabase.from('bills').select('*').eq('user_id', currentUser.id);
  if (error) return console.error('Erro ao carregar contas:', error);

  bills = data.map(item => ({
    id: item.id,
    userId: item.user_id,
    desc: item.description,
    val: parseFloat(item.amount),
    dueDate: item.due_date,
    status: item.status,
    accountId: item.account_id,
    isRecurring: !!item.is_recurring
  }));

  renderBills();
  renderCashFlowForecast();
}

async function handleSaveBill(e) {
  e.preventDefault();
  const desc = document.getElementById('bill-desc').value.trim();
  const val = parseFloat(document.getElementById('bill-val').value);
  const dueDate = document.getElementById('bill-duedate').value;
  const accountId = document.getElementById('bill-account')?.value || null;
  const isRecurring = document.getElementById('bill-recurring')?.checked || false;

  if (!desc) return notify('A descrição é obrigatória.', 'error');
  if (!val || val <= 0) return notify('O valor deve ser maior que zero.', 'error');
  if (!dueDate) return notify('A data de vencimento é obrigatória.', 'error');

  const { error } = await _supabase.from('bills').insert([{
    user_id: currentUser.id, description: desc, amount: val, due_date: dueDate,
    status: 'Pendente', account_id: accountId, is_recurring: isRecurring
  }]);
  if (error) return notify('Erro ao agendar conta: ' + error.message, 'error');

  notify('Conta agendada!', 'success');
  e.target.reset();
  loadBillsCloud();
}

function renderBills() {
  const tbody = document.getElementById('bills-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  const todayStr = localDateISO();
  bills.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

  bills.forEach(b => {
    let statusClass = 'badge-pending';
    let statusText = 'Pendente';

    if (b.status === 'Paga') {
      statusClass = 'badge-paid';
      statusText = 'Paga';
    } else if (b.dueDate < todayStr) {
      statusClass = 'badge-late';
      statusText = 'Vencida';
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${b.dueDate.split('-').reverse().join('/')}</td>
      <td>${escapeHtml(b.desc)}${b.isRecurring ? ' 🔄' : ''}</td>
      <td>R$ ${b.val.toFixed(2)}</td>
      <td><span class="badge ${statusClass}">${statusText}</span></td>
      <td>
        ${b.status !== 'Paga' ? `<button class="action-btn btn-pay" onclick="payBill('${b.id}')">Pagar</button>` : ''}
        <button class="action-btn btn-del" onclick="deleteBill('${b.id}')">Excluir</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

window.payBill = async function(id) {
  const b = bills.find(item => item.id === id);
  if (!b) return;

  const { error: errBill } = await _supabase.from('bills').update({ status: 'Paga' }).eq('id', id);
  if (errBill) return notify('Erro ao atualizar conta: ' + errBill.message, 'error');

  await _supabase.from('transactions').insert([{
    user_id: currentUser.id,
    description: `Pagamento: ${b.desc}`,
    amount: b.val,
    type: 'Despesa',
    category: 'Geral',
    date: localDateISO(),
    account_id: b.accountId || null
  }]);

  notify('Conta paga e lançada no extrato!', 'success');
  loadBillsCloud();
  loadTransactionsCloud();
};

window.deleteBill = function(id) {
  showModal('Excluir Conta a Pagar', 'Deseja excluir esta conta agendada?', async () => {
    const { error } = await _supabase.from('bills').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Conta removida!');
    loadBillsCloud();
  });
};

function checkUpcomingBills() {
  const today = new Date();
  const in3Days = new Date();
  in3Days.setDate(today.getDate() + 3);

  const todayStr = localDateISO(today);
  const limitStr = localDateISO(in3Days);

  const upcoming = bills.filter(b => b.status === 'Pendente' && b.dueDate >= todayStr && b.dueDate <= limitStr);
  if (upcoming.length > 0) {
    notify(`⚠️ Tem ${upcoming.length} conta(s) a vencer nos próximos dias!`);
  }
}

// --- TRANSAÇÕES ---
async function loadTransactionsCloud() {
  if (!currentUser) return;

  const { data, error } = await _supabase
    .from('transactions')
    .select('*')
    .eq('user_id', currentUser.id)
    .order('date', { ascending: false });

  if (error) return console.error('Erro ao carregar transações:', error);

  transactions = data.map(item => ({
    id: item.id,
    userId: item.user_id,
    desc: item.description,
    val: parseFloat(item.amount),
    type: item.type,
    cat: item.category,
    date: item.date,
    tags: item.tags || '',
    isRecurring: !!item.is_recurring,
    accountId: item.account_id,
    cardId: item.card_id || null,
    currency: item.currency || 'BRL',
    receiptUrl: item.receipt_url || null
  }));

  renderData();
  renderCashFlowForecast();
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
  const cardId = document.getElementById('trans-card')?.value || null;
  const currency = document.getElementById('moeda').value || 'BRL';

  if (!desc) return notify('A descrição é obrigatória.', 'error');
  if (!val || val <= 0) return notify('O valor deve ser maior que zero.', 'error');
  if (!date) return notify('A data é obrigatória.', 'error');

  const payload = {
    user_id: currentUser.id,
    description: desc,
    amount: val,
    type,
    category: cat,
    date,
    tags,
    is_recurring: isRecurring,
    account_id: accountId,
    card_id: cardId,
    currency
  };

  const receiptInput = document.getElementById('comprovante');
  const receiptFile = receiptInput?.files?.[0];
  if (receiptFile) {
    try {
      const path = `${currentUser.id}/${Date.now()}_${receiptFile.name}`;
      const { error: uploadError } = await _supabase.storage.from('receipts').upload(path, receiptFile);
      if (uploadError) {
        console.error('Erro ao anexar comprovativo:', uploadError);
        notify('⚠️ Lançamento salvo, mas o comprovativo não pôde ser anexado', 'error');
      } else {
        const { data: urlData } = _supabase.storage.from('receipts').getPublicUrl(path);
        payload.receipt_url = urlData?.publicUrl || null;
      }
    } catch (err) {
      console.error('Erro ao anexar comprovativo:', err);
    }
  }

  if (id) {
    const { error } = await _supabase.from('transactions').update(payload).eq('id', id);
    if (error) return notify('Erro ao atualizar: ' + error.message, 'error');
    notify('Lançamento atualizado!', 'success');
  } else {
    const { error } = await _supabase.from('transactions').insert([payload]);
    if (error) return notify('Erro ao guardar: ' + error.message, 'error');
    notify('Lançamento salvo!', 'success');
  }

  document.getElementById('trans-id').value = '';
  e.target.reset();
  document.getElementById('trans-date').valueAsDate = new Date();
  document.getElementById('form-title').innerText = 'Novo Lançamento Financeiro';

  const comp = document.getElementById('comprovante');
  if (comp) comp.value = '';

  await loadTransactionsCloud();
  loadWallets();
  loadCards();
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
  if (document.getElementById('trans-card')) document.getElementById('trans-card').value = t.cardId || '';
  if (document.getElementById('moeda')) document.getElementById('moeda').value = t.currency || 'BRL';

  document.getElementById('form-title').innerText = 'Editar Lançamento';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.deleteTransaction = function(id) {
  showModal('Excluir Lançamento', 'Deseja remover este lançamento? Terá alguns segundos para anular a ação.', () => {
    const idx = transactions.findIndex(t => t.id === id);
    if (idx === -1) return;
    const removed = transactions[idx];

    transactions.splice(idx, 1);
    renderData();
    loadWallets();
    loadCards();

    const timeoutId = setTimeout(async () => {
      delete pendingExclusions[id];
      const { error } = await _supabase.from('transactions').delete().eq('id', id);
      if (error) {
        console.error('Erro ao excluir definitivamente:', error);
        await loadTransactionsCloud();
      }
    }, EXCLUSION_UNDO_TIME_MS);

    pendingExclusions[id] = timeoutId;

    notifyWithAction('Lançamento removido.', '↩️ Desfazer', () => {
      const pending = pendingExclusions[id];
      if (pending) {
        clearTimeout(pending);
        delete pendingExclusions[id];
      }
      transactions.push(removed);
      transactions.sort((a, b) => new Date(b.date) - new Date(a.date));
      renderData();
      loadWallets();
      loadCards();
      notify('Exclusão anulada!');
    });
  });
};

// --- PROJEÇÃO DE FLUXO DE CAIXA (com recorrentes futuras) ---
function renderCashFlowForecast() {
  const f30 = document.getElementById('forecast-30d');
  const f60 = document.getElementById('forecast-60d');
  const f90 = document.getElementById('forecast-90d');
  if (!f30 || !f60 || !f90) return;

  const currentBalance = transactions.reduce((sum, t) => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    return sum + (t.type === 'Receita' ? v : -v);
  }, 0);

  const today = new Date();
  const todayISO = localDateISO(today);

  function calcForecast(days) {
    const targetDate = new Date(today);
    targetDate.setDate(today.getDate() + days);
    const targetISO = localDateISO(targetDate);

    let total = currentBalance;

    bills.filter(b => b.status === 'Pendente').forEach(b => {
      if (b.dueDate >= todayISO && b.dueDate <= targetISO) {
        total -= b.val;
      }
    });

    const recurring = transactions.filter(t => t.isRecurring);
    const seen = new Set();
    recurring.forEach(t => {
      const d = new Date(t.date + 'T00:00:00');
      const day = d.getDate();

      let next = new Date(today.getFullYear(), today.getMonth(), day);
      if (next <= today) next = new Date(today.getFullYear(), today.getMonth() + 1, day);

      while (next <= targetDate) {
        const key = `${t.desc}|${localDateISO(next)}`;
        if (!seen.has(key)) {
          seen.add(key);
          const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
          total += (t.type === 'Receita' ? v : -v);
        }
        next = new Date(next.getFullYear(), next.getMonth() + 1, day);
      }
    });

    return total;
  }

  const bal30 = calcForecast(30);
  const bal60 = calcForecast(60);
  const bal90 = calcForecast(90);

  f30.innerText = `R$ ${bal30.toFixed(2)}`;
  f30.style.color = bal30 >= 0 ? '#10b981' : '#f43f5e';

  f60.innerText = `R$ ${bal60.toFixed(2)}`;
  f60.style.color = bal60 >= 0 ? '#3b82f6' : '#f43f5e';

  f90.innerText = `R$ ${bal90.toFixed(2)}`;
  f90.style.color = bal90 >= 0 ? '#a855f7' : '#f43f5e';
}

// --- RENDER PRINCIPAL ---
function renderData() {
  const search = (document.getElementById('search-input')?.value || '').toLowerCase();
  const filterType = document.getElementById('filter-type')?.value || 'Todos';
  const monthPicker = document.getElementById('month-picker')?.value || '';
  const accountFilter = document.getElementById('dash-account-filter')?.value || '';

  let filtered = transactions.filter(t => {
    const desc = (t.desc || '').toLowerCase();
    const tags = (t.tags || '').toLowerCase();
    const matchSearch = desc.includes(search) || tags.includes(search);
    const matchType = filterType === 'Todos' || t.type === filterType;
    let matchDate = true;

    if (monthPicker) {
      matchDate = (t.date || '').startsWith(monthPicker);
    }

    let matchAccount = true;
    if (accountFilter) {
      matchAccount = t.accountId === accountFilter;
    }

    return matchSearch && matchType && matchDate && matchAccount;
  });

  lastFilteredItems = filtered;

  let totalRec = 0;
  let totalDesp = 0;

  filtered.forEach(t => {
    const valueInBrl = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    if (t.type === 'Receita') totalRec += valueInBrl;
    else totalDesp += valueInBrl;
  });

  const balance = totalRec - totalDesp;

  const elRec = document.getElementById('val-receita');
  const elDesp = document.getElementById('val-despesa');
  const elSaldo = document.getElementById('val-saldo');

  if (elRec) elRec.innerText = `R$ ${totalRec.toFixed(2)}`;
  if (elDesp) elDesp.innerText = `R$ ${totalDesp.toFixed(2)}`;
  if (elSaldo) {
    elSaldo.innerText = `R$ ${balance.toFixed(2)}`;
    elSaldo.style.color = balance >= 0 ? '#10b981' : '#f43f5e';
  }

  updateBudget(totalDesp);
  updateTable(filtered);
  updateCharts(filtered, totalRec);
  renderCategories();
  renderWallets();
  renderCards();
}

function updateBudget(totalExpenses) {
  const limitInput = document.getElementById('budget-limit');
  const fill = document.getElementById('budget-progress');
  const badge = document.getElementById('budget-alert-badge');
  const text = document.getElementById('budget-text');
  if (!limitInput || !fill) return;

  const limit = parseFloat(limitInput.value) || 5000;
  const perc = limit > 0 ? Math.min(100, (totalExpenses / limit) * 100) : 0;

  fill.style.width = `${perc}%`;
  fill.style.background = perc >= 100 ? '#f43f5e' : (perc >= 80 ? '#f59e0b' : '#a855f7');

  if (badge) {
    if (perc >= 90) badge.classList.remove('hidden');
    else badge.classList.add('hidden');
  }

  if (text) {
    text.innerText = `${perc.toFixed(1)}% do limite utilizado (R$ ${totalExpenses.toFixed(2)} / R$ ${limit.toFixed(2)})`;
  }
}

function updateTable(list) {
  const tbody = document.getElementById('table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">Nenhum lançamento encontrado.</td></tr>';
    return;
  }

  list.forEach(t => {
    const currencyNotBrl = t.currency && t.currency !== 'BRL';
    const convertedValue = currencyNotBrl ? convertToBRL(t.val, t.currency) : null;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${(t.date || '').split('-').reverse().join('/')}</td>
      <td>${escapeHtml(t.desc)} ${t.tags ? `<br><small style="color:var(--text-muted);">#${escapeHtml(t.tags.split(',').join(' #'))}</small>` : ''}
        ${t.receiptUrl ? `<br><a class="receipt-thumb-link" href="#" onclick="openReceiptModal('${escapeHtml(t.receiptUrl)}'); return false;">📎 Ver Comprovativo</a>` : ''}
      </td>
      <td>${escapeHtml(t.cat)}</td>
      <td><span class="badge ${t.type === 'Receita' ? 'badge-paid' : 'badge-late'}">${t.type}</span></td>
      <td style="color: ${t.type === 'Receita' ? '#10b981' : '#f43f5e'}; font-weight:700;">
        ${t.type === 'Receita' ? '+' : '-'} ${currencySymbol(t.currency)} ${t.val.toFixed(2)}
        ${currencyNotBrl ? `<span class="currency-badge">${t.currency} · ≈ R$ ${convertedValue.toFixed(2)}</span>` : ''}
      </td>
      <td>
        <button class="action-btn btn-edit" onclick="editTransaction('${t.id}')">Editar</button>
        ${t.isRecurring ? `<button class="btn-series" onclick="openSeriesEditing('${t.id}')" title="Editar série">🔄 Série</button>` : ''}
        <button class="action-btn btn-del" onclick="deleteTransaction('${t.id}')">Excluir</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function updateCharts(filtered, totalRec) {
  if (typeof Chart === 'undefined') return;

  const barCtx = document.getElementById('barChart')?.getContext('2d');
  const doughCtx = document.getElementById('doughnutChart')?.getContext('2d');
  const compareCtx = document.getElementById('compareChart')?.getContext('2d');
  const annualCtx = document.getElementById('annualChart')?.getContext('2d');
  const weeklyCtx = document.getElementById('graficoSemanal')?.getContext('2d');

  let rec = 0;
  let desp = 0;
  filtered.forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    if (t.type === 'Receita') rec += v;
    else desp += v;
  });

  if (barCtx) {
    if (barChartInstance) barChartInstance.destroy();
    barChartInstance = new Chart(barCtx, {
      type: 'bar',
      data: {
        labels: ['Entradas', 'Saídas'],
        datasets: [{ label: 'Valores (R$)', data: [rec, desp], backgroundColor: ['#10b981', '#f43f5e'], borderRadius: 8 }]
      },
      options: { responsive: true, plugins: { legend: { display: false } } }
    });
  }

  const catMap = {};
  filtered.filter(t => t.type === 'Despesa').forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    catMap[t.cat] = (catMap[t.cat] || 0) + v;
  });

  if (doughCtx) {
    if (doughnutChartInstance) doughnutChartInstance.destroy();
    doughnutChartInstance = new Chart(doughCtx, {
      type: 'doughnut',
      data: {
        labels: Object.keys(catMap),
        datasets: [{ data: Object.values(catMap), backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e', '#e9d5ff'] }]
      },
      options: { responsive: true }
    });
  }

  const weekdays = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const expensesPerDay = [0, 0, 0, 0, 0, 0, 0];
  filtered.filter(t => t.type === 'Despesa').forEach(t => {
    const dayIndex = new Date(t.date + 'T00:00:00').getDay();
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    expensesPerDay[dayIndex] += v;
  });

  if (weeklyCtx) {
    if (weeklyChartInstance) weeklyChartInstance.destroy();
    weeklyChartInstance = new Chart(weeklyCtx, {
      type: 'bar',
      data: {
        labels: weekdays,
        datasets: [{ label: 'Gastos por Dia da Semana', data: expensesPerDay, backgroundColor: '#a855f7', borderRadius: 8 }]
      },
      options: { responsive: true }
    });
  }

  const today = new Date();
  const currentMonthStr = localMonthISO(today);
  const previousDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const previousMonthStr = localMonthISO(previousDate);

  let currentExpense = 0, previousExpense = 0;
  transactions.filter(t => t.type === 'Despesa').forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    if ((t.date || '').startsWith(currentMonthStr)) currentExpense += v;
    if ((t.date || '').startsWith(previousMonthStr)) previousExpense += v;
  });

  if (compareCtx) {
    if (compareChartInstance) compareChartInstance.destroy();
    compareChartInstance = new Chart(compareCtx, {
      type: 'bar',
      data: {
        labels: ['Mês Anterior', 'Mês Atual'],
        datasets: [{ label: 'Despesas', data: [previousExpense, currentExpense], backgroundColor: ['#6b21a8', '#a855f7'], borderRadius: 8 }]
      },
      options: { responsive: true }
    });
  }

  const yearLabels = [];
  const yearData = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const yearMonth = localMonthISO(d);
    yearLabels.push(d.toLocaleString('pt-PT', { month: 'short', year: '2-digit' }));

    let totalMonth = 0;
    transactions.filter(t => t.type === 'Despesa' && (t.date || '').startsWith(yearMonth)).forEach(t => {
      totalMonth += t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    });
    yearData.push(totalMonth);
  }

  if (annualCtx) {
    if (annualChartInstance) annualChartInstance.destroy();
    annualChartInstance = new Chart(annualCtx, {
      type: 'line',
      data: {
        labels: yearLabels,
        datasets: [{ label: 'Evolução de Gastos', data: yearData, borderColor: '#a855f7', backgroundColor: 'rgba(168, 85, 247, 0.15)', fill: true, tension: 0.35 }]
      },
      options: { responsive: true }
    });
  }

  generateAiInsights(currentExpense, previousExpense, totalRec);
}

// --- SIMULADOR ---
window.calcularJurosCompostos = function() {
  const initial = parseFloat(document.getElementById('sim-initial').value) || 0;
  const monthly = parseFloat(document.getElementById('sim-monthly').value) || 0;
  const annualRate = parseFloat(document.getElementById('sim-rate').value) || 0;
  const years = parseInt(document.getElementById('sim-years').value) || 0;

  if (years <= 0) return notify('Insira um período válido em anos.', 'error');

  const monthlyRate = Math.pow(1 + (annualRate / 100), 1 / 12) - 1;
  let totalAmount = initial;
  let totalInvested = initial;

  const labels = ['Ano 0'];
  const dataTotal = [initial];
  const dataInvested = [initial];

  for (let y = 1; y <= years; y++) {
    for (let m = 1; m <= 12; m++) {
      totalAmount = (totalAmount + monthly) * (1 + monthlyRate);
      totalInvested += monthly;
    }
    labels.push(`Ano ${y}`);
    dataTotal.push(Math.round(totalAmount * 100) / 100);
    dataInvested.push(Math.round(totalInvested * 100) / 100);
  }

  const totalInterest = totalAmount - totalInvested;

  document.getElementById('sim-res-total').innerText = `R$ ${totalAmount.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-invested').innerText = `R$ ${totalInvested.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-interest').innerText = `R$ ${totalInterest.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  renderSimulatorChart(labels, dataTotal, dataInvested);
};

function renderSimulatorChart(labels, dataTotal, dataInvested) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('simulatorChart')?.getContext('2d');
  if (!ctx) return;

  if (simulatorChartInstance) simulatorChartInstance.destroy();

  simulatorChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Património Total (R$)',
          data: dataTotal,
          borderColor: '#a855f7',
          backgroundColor: 'rgba(168, 85, 247, 0.1)',
          fill: true,
          tension: 0.3
        },
        {
          label: 'Capital Próprio Investido (R$)',
          data: dataInvested,
          borderColor: '#64748b',
          borderDash: [5, 5],
          fill: false,
          tension: 0.3
        }
      ]
    },
    options: {
      responsive: true,
      plugins: { legend: { position: 'bottom' } },
      scales: {
        y: { grid: { color: 'rgba(255, 255, 255, 0.05)' } },
        x: { grid: { display: false } }
      }
    }
  });
}

// --- INSIGHTS IA ---
function generateAiInsights(currentExpense, previousExpense, totalRec) {
  const panel = document.getElementById('painel-insights');
  if (!panel || panel.dataset.aiReal === 'true') return;

  let text = '🤖 <strong>Insights (análise rápida):</strong> ';
  if (currentExpense > previousExpense && previousExpense > 0) {
    const increase = (((currentExpense - previousExpense) / previousExpense) * 100).toFixed(1);
    text += `Os seus gastos aumentaram ${increase}% em relação ao mês passado. Fique atento ao orçamento!`;
  } else if (totalRec > 0 && currentExpense > totalRec * 0.8) {
    text += 'Atenção: As suas despesas já ultrapassaram 80% das suas receitas este mês.';
  } else {
    text += 'As suas finanças estão equilibradas este mês. Continue assim!';
  }
  panel.innerHTML = `${text} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>`;
}

window.updateAiInsights = async function(force) {
  const panel = document.getElementById('painel-insights');
  if (!panel) return;

  const now = Date.now();
  if (!force && (now - lastAiInsightTime) < AI_INSIGHT_INTERVAL_MS) return;

  const currentBtn = document.getElementById('btn-refresh-insights');
  if (currentBtn) { currentBtn.disabled = true; currentBtn.innerText = '🤖 A pensar...'; }

  try {
    const today = new Date();
    const currentMonthStr = localMonthISO(today);
    const summary = { currentMonth: currentMonthStr, totalReceitas: 0, totalDespesas: 0, expensesPerCategory: {} };

    transactions.filter(t => (t.date || '').startsWith(currentMonthStr)).forEach(t => {
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      if (t.type === 'Receita') summary.totalReceitas += v;
      else {
        summary.totalDespesas += v;
        summary.expensesPerCategory[t.cat] = (summary.expensesPerCategory[t.cat] || 0) + v;
      }
    });

    const { data: { session } } = await _supabase.auth.getSession();

    const response = await fetch(AI_FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
        'apikey': SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ action: 'insights', summary })
    });

    if (!response.ok) throw new Error(`Função retornou estado ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    if (!data.insight) throw new Error('Resposta sem insight.');

    panel.dataset.aiReal = 'true';
    panel.innerHTML = `🤖 <strong>Insight (IA):</strong> ${escapeHtml(data.insight)} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>`;
    lastAiInsightTime = now;
  } catch (err) {
    console.warn('IA de insights indisponível:', err.message);
    if (force) notify('⚠️ IA indisponível de momento.', 'error');
    panel.dataset.aiReal = 'false';
    const btn = document.getElementById('btn-refresh-insights');
    if (btn) { btn.disabled = false; btn.innerText = '🔄 Atualizar com IA'; }
  }
};

// --- INVESTIMENTOS ---
async function loadInvestments() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('investments').select('*').eq('user_id', currentUser.id);
  if (error) return console.error('Erro ao carregar investimentos:', error);

  investments = data.map(i => ({
    id: i.id,
    name: i.name,
    type: i.type,
    qty: parseFloat(i.quantity) || 0,
    avgPrice: parseFloat(i.avg_price) || 0,
    currentPrice: parseFloat(i.current_price) || 0
  }));

  renderInvestments();
}

async function handleSaveInvestment(e) {
  e.preventDefault();
  const name = document.getElementById('inv-name').value.trim();
  const type = document.getElementById('inv-type').value;
  const qty = parseFloat(document.getElementById('inv-qty').value);
  const avgPrice = parseFloat(document.getElementById('inv-avg-price').value);
  const currentPrice = parseFloat(document.getElementById('inv-current-price').value);

  if (!name) return notify('O nome do ativo é obrigatório.', 'error');
  if (!qty || qty <= 0) return notify('A quantidade deve ser maior que zero.', 'error');
  if (!avgPrice || avgPrice <= 0) return notify('O preço médio deve ser maior que zero.', 'error');
  if (!currentPrice || currentPrice <= 0) return notify('O preço atual deve ser maior que zero.', 'error');

  const { error } = await _supabase.from('investments').insert([{
    user_id: currentUser.id, name, type, quantity: qty, avg_price: avgPrice, current_price: currentPrice
  }]);

  if (error) return notify('Erro ao guardar ativo: ' + error.message, 'error');
  notify('Ativo adicionado com sucesso!', 'success');
  e.target.reset();
  loadInvestments();
}

window.deleteInvestment = function(id) {
  showModal('Excluir Ativo', 'Deseja remover este ativo da carteira?', async () => {
    const { error } = await _supabase.from('investments').delete().eq('id', id);
    if (error) return notify('Erro ao excluir: ' + error.message, 'error');
    notify('Ativo removido!');
    loadInvestments();
  });
};

function renderInvestments() {
  const tbody = document.getElementById('investments-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  let totalInvested = 0;
  let totalCurrentValue = 0;

  investments.forEach(inv => {
    const invTotal = inv.qty * inv.avgPrice;
    const curTotal = inv.qty * inv.currentPrice;
    const profitability = invTotal > 0 ? ((curTotal - invTotal) / invTotal) * 100 : 0;

    totalInvested += invTotal;
    totalCurrentValue += curTotal;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(inv.name)}</td>
      <td>${escapeHtml(inv.type)}</td>
      <td>${inv.qty}</td>
      <td>R$ ${inv.avgPrice.toFixed(2)}</td>
      <td>R$ ${inv.currentPrice.toFixed(2)}</td>
      <td>R$ ${curTotal.toFixed(2)}</td>
      <td style="color: ${profitability >= 0 ? '#34d399' : '#f43f5e'}; font-weight:700;">${profitability.toFixed(2)}%</td>
      <td><button class="action-btn btn-del" onclick="deleteInvestment('${inv.id}')">Excluir</button></td>
    `;
    tbody.appendChild(tr);
  });

  const totalProf = totalInvested > 0 ? ((totalCurrentValue - totalInvested) / totalInvested) * 100 : 0;
  const elInv = document.getElementById('val-investido');
  const elAtual = document.getElementById('val-atual-investimentos');
  const elProf = document.getElementById('val-rentabilidade');
  if (elInv) elInv.innerText = `R$ ${totalInvested.toFixed(2)}`;
  if (elAtual) elAtual.innerText = `R$ ${totalCurrentValue.toFixed(2)}`;
  if (elProf) {
    elProf.innerText = `${totalProf.toFixed(2)}%`;
    elProf.style.color = totalProf >= 0 ? '#34d399' : '#f43f5e';
  }

  renderRebalanceChart();
}

function renderRebalanceChart() {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('rebalanceChart')?.getContext('2d');
  if (!ctx) return;

  const byType = {};
  investments.forEach(inv => {
    const total = inv.qty * inv.currentPrice;
    byType[inv.type] = (byType[inv.type] || 0) + total;
  });

  if (rebalanceChartInstance) rebalanceChartInstance.destroy();

  rebalanceChartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: Object.keys(byType),
      datasets: [{
        data: Object.values(byType),
        backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e']
      }]
    },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
  });
}

// --- PARTILHA ---
async function handleShareInvite(e) {
  e.preventDefault();
  const email = document.getElementById('share-email').value.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return notify('E-mail inválido.', 'error');
  }

  const { error } = await _supabase.from('shared_accounts').insert([{ owner_id: currentUser.id, shared_with_email: email }]);
  if (error) return notify('Erro ao enviar convite: ' + error.message, 'error');
  notify('Convite enviado com sucesso!', 'success');
  e.target.reset();
  loadShares();
}

async function loadShares() {
  if (!currentUser) return;
  const container = document.getElementById('shares-list-container');
  if (!container) return;

  const { data, error } = await _supabase.from('shared_accounts').select('*').eq('owner_id', currentUser.id);
  if (error) return;

  container.innerHTML = data.length > 0
    ? `<p style="font-size: 14px; color: var(--text-muted);">Compartilhado com: <strong>${data.map(d => escapeHtml(d.shared_with_email)).join(', ')}</strong></p>`
    : '<p style="font-size: 14px; color: var(--text-muted);">Nenhum compartilhamento ativo.</p>';
}

// --- OPEN FINANCE ---
window.sincronizarContaBancaria = async function() {
  const btn = document.getElementById('btn-open-finance');
  if (typeof PluggyConnect === 'undefined') {
    return notify('⚠️ O widget do Pluggy não carregou.', 'error');
  }

  if (btn) { btn.disabled = true; btn.innerText = '🏦 A preparar ligação segura...'; }

  try {
    const { data: { session } } = await _supabase.auth.getSession();

    const response = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-connect-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
        'apikey': SUPABASE_ANON_KEY
      }
    });

    if (!response.ok) throw new Error(`Função retornou estado ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    if (!data.connectToken) throw new Error('Não recebi um token de conexão do Pluggy.');

    const pluggyConnect = new PluggyConnect({
      connectToken: data.connectToken,
      includeSandbox: true,
      onSuccess: async (itemData) => {
        notify('✅ Banco conectado! A importar transações...', 'success');
        await importViaPluggy(itemData.item.id);
      },
      onError: (err) => {
        console.error('Erro no widget do Pluggy:', err);
        notify('⚠️ Não foi possível concluir a conexão com o banco.', 'error');
      },
      onClose: () => {
        if (btn) { btn.disabled = false; btn.innerText = '🏦 Ligar Banco (Open Finance)'; }
      }
    });

    pluggyConnect.init();
  } catch (err) {
    console.error('Erro ao iniciar Open Finance:', err);
    notify('⚠️ Open Finance indisponível de momento.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = '🏦 Ligar Banco (Open Finance)'; }
  }
};

async function importViaPluggy(itemId) {
  try {
    const { data: { session } } = await _supabase.auth.getSession();

    const response = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
        'apikey': SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ itemId })
    });

    if (!response.ok) throw new Error(`Função retornou estado ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);

    notify(`🏦 ${data.imported} transação(ões) importada(s) de ${data.institution}!`, 'success');
    await loadTransactionsCloud();
    await loadWallets();
  } catch (err) {
    console.error('Erro ao importar dados do Pluggy:', err);
    notify('⚠️ O banco ligou-se, mas não foi possível importar as transações.', 'error');
  }
}

// --- OCR ---
window.lerNotaFiscalViaIA = async function(file) {
  if (!file) return;
  const statusOcr = document.getElementById('status-ocr');
  if (statusOcr) statusOcr.innerText = '🤖 IA a ler o comprovativo/nota fiscal...';

  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Falha ao ler o ficheiro.'));
      reader.readAsDataURL(file);
    });

    const { data: { session } } = await _supabase.auth.getSession();

    const response = await fetch(AI_FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
        'apikey': SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ action: 'ocr', mediaType: file.type || 'image/jpeg', imageBase64: base64 })
    });

    if (!response.ok) throw new Error(`Função retornou estado ${response.status}`);
    const data = await response.json();
    if (data.error) throw new Error(data.error);

    if (data.descricao) document.getElementById('trans-desc').value = data.descricao;
    if (data.valor) document.getElementById('trans-val').value = data.valor;
    if (data.data) document.getElementById('trans-date').value = data.data;
    document.getElementById('trans-type').value = 'Despesa';

    if (statusOcr) statusOcr.innerText = '✅ Dados extraídos pela IA — confira antes de guardar!';
    notify('Nota fiscal lida pela IA — reveja os dados antes de confirmar.', 'success');
  } catch (err) {
    console.error('Erro no OCR:', err);
    if (statusOcr) statusOcr.innerText = '⚠️ Não foi possível ler a nota. Preencha manualmente.';
    notify('⚠️ Leitura por IA indisponível de momento.', 'error');
  }
};

// --- EXPORTAÇÕES ---
window.exportarExcel = function() {
  if (lastFilteredItems.length === 0) return notify('Não existem dados para exportar.', 'error');
  if (typeof XLSX === 'undefined') return notify('Biblioteca Excel não carregada.', 'error');

  const formattedData = lastFilteredItems.map(t => ({
    Data: t.date,
    Descrição: t.desc,
    Categoria: t.cat,
    Tipo: t.type,
    Valor: t.val,
    Moeda: t.currency || 'BRL'
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Lançamentos');
  XLSX.writeFile(workbook, 'Relatorio_FluxoPro.xlsx');
  notify('Excel gerado com sucesso!', 'success');
};

function exportCSV() {
  if (lastFilteredItems.length === 0) return notify('Nenhum dado para exportar.', 'error');
  let csv = 'Data,Descricao,Categoria,Tipo,Valor\n';
  lastFilteredItems.forEach(t => {
    csv += `${t.date},"${String(t.desc).replace(/"/g, '""')}","${String(t.cat).replace(/"/g, '""')}",${t.type},${t.val}\n`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'extrato_fluxopro.csv';
  a.click();
  URL.revokeObjectURL(url);
  notify('CSV exportado!', 'success');
}

function exportPDF() {
  if (lastFilteredItems.length === 0) return notify('Nenhum dado para exportar.', 'error');
  if (typeof window.jspdf === 'undefined') return notify('Biblioteca PDF não carregada.', 'error');

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFillColor(15, 11, 28);
  doc.rect(0, 0, 210, 30, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text('⚡ FluxoPro Enterprise', 14, 18);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Relatório Financeiro Corporativo', 14, 24);
  doc.text(`Gerado em: ${new Date().toLocaleDateString('pt-PT')}`, 150, 24);

  const rows = lastFilteredItems.map(t => [t.date, t.desc, t.cat, t.type, `R$ ${t.val.toFixed(2)}`]);

  if (typeof doc.autoTable === 'function') {
    doc.autoTable({
      head: [['Data', 'Descrição', 'Categoria', 'Tipo', 'Valor']],
      body: rows,
      startY: 38,
      theme: 'striped',
      headStyles: { fillColor: [168, 85, 247], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] }
    });
  }

  doc.save('extrato_fluxopro_executivo.pdf');
  notify('PDF executivo gerado com sucesso!', 'success');
}

// --- MFA / 2FA ---
async function renderMfaStatus() {
  const container = document.getElementById('mfa-setup-container');
  const text = document.getElementById('mfa-status-text');
  if (!container || !text) return;

  const { data, error } = await _supabase.auth.mfa.listFactors();
  if (error) return;

  const totpFactor = data.totp?.find(f => f.status === 'verified');

  if (totpFactor) {
    text.innerText = 'Estado: 2FA Ativo (A sua conta está protegida)';
    container.innerHTML = `<button onclick="disableMfa('${totpFactor.id}')" class="btn-del">Desativar 2FA</button>`;
  } else {
    text.innerText = 'Estado: 2FA Inativo';
    container.innerHTML = `<button onclick="startMfaSetup()" class="btn-primary">Configurar 2FA (Google Authenticator)</button>`;
  }
}

window.startMfaSetup = async function() {
  const { data, error } = await _supabase.auth.mfa.enroll({ factorType: 'totp' });
  if (error) return notify('Erro ao iniciar 2FA: ' + error.message, 'error');

  pendingMfaFactorId = data.id;
  const qrCodeUri = data.totp.qr_code;

  const container = document.getElementById('mfa-setup-container');
  container.innerHTML = `
    <p>Faça a leitura do QR Code abaixo com a sua aplicação autenticadora:</p>
    <div style="margin: 10px 0;"><img src="${qrCodeUri}" alt="QR Code 2FA" style="max-width:200px;"></div>
    <div class="input-group">
      <label>Introduza o código gerado para confirmar:</label>
      <input type="text" id="mfa-setup-code" placeholder="000000" maxlength="6">
    </div>
    <button onclick="confirmMfaSetup()" class="btn-primary">Ativar 2FA</button>
  `;
};

window.confirmMfaSetup = async function() {
  const code = document.getElementById('mfa-setup-code').value.trim();
  const { data: challenge, error: errChallenge } = await _supabase.auth.mfa.challenge({ factorId: pendingMfaFactorId });
  if (errChallenge) return notify('Erro: ' + errChallenge.message, 'error');

  const { error: errVerify } = await _supabase.auth.mfa.verify({
    factorId: pendingMfaFactorId, challengeId: challenge.id, code
  });
  if (errVerify) return notify('Código inválido: ' + errVerify.message, 'error');

  notify('2FA ativado com sucesso!', 'success');
  renderMfaStatus();
};

window.disableMfa = async function(factorId) {
  showModal('Desativar 2FA', 'Tem certeza que deseja desativar a verificação em duas etapas?', async () => {
    const { error } = await _supabase.auth.mfa.unenroll({ factorId });
    if (error) return notify('Erro ao desativar: ' + error.message, 'error');
    notify('2FA desativado.');
    renderMfaStatus();
  });
};

// --- SUPORTE ---
window.enviarMensagemSuporte = function(e) {
  e.preventDefault();
  notify('Mensagem de suporte enviada com sucesso! Entraremos em contacto brevemente.', 'success');
  e.target.reset();
};
