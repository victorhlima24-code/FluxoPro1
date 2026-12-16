// --- CONFIGURAÇÃO ---
const SUPABASE_URL = 'https://mtbcprghwtcmkfsskqtp.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_-dJjl0HjeTktRmhMuvChMw_4uDLb1c3';

const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
const AI_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/ai-assistant`;

// --- ESTADO ---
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
let wealthChartInstance = null;
let pendingDeleteAction = null;

const EXCLUSION_UNDO_TIME_MS = 6000;
let pendingExclusions = {};
let exchangeRates = { BRL: 1 };
let exchangeRatesLoaded = false;
let lastAiInsightTime = 0;
const AI_INSIGHT_INTERVAL_MS = 5 * 60 * 1000;
let seriesInEditing = null;
let compactMode = false;
let focusMode = false;
let selectedTransactions = new Set();
let auditLog = [];
const AUDIT_LOG_MAX = 100;
const NOTES_KEY = 'fluxopro_notes_v1';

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
  if (msg.includes('does not exist')) notify('⚠️ Tabela em falta no Supabase.', 'error');
  else if (error.code === '42501' || msg.includes('permission') || msg.includes('row-level security')) notify('⚠️ Sem permissão (RLS).', 'error');
  else if (error.code === '23505') notify('⚠️ Registo duplicado.', 'error');
  else if (msg.includes('JWT') || error.code === 'PGRST301') notify('⚠️ Sessão expirada.', 'error');
  else notify(fallbackMsg + ': ' + msg, 'error');
}

// --- LOGIN LANDING ---
window.showAuth = function(mode) {
  document.getElementById('landing-screen').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('login-box').style.display = mode === 'register' ? 'none' : 'block';
  document.getElementById('register-box').style.display = mode === 'register' ? 'block' : 'none';
  document.getElementById('forgot-box').style.display = 'none';
};

// --- MODO PRIVACIDADE / COMPACTO / FOCO ---
window.toggleStealthMode = function() {
  document.body.classList.toggle('stealth-mode');
  const isStealth = document.body.classList.contains('stealth-mode');
  const btn = document.getElementById('btn-stealth');
  if (btn) btn.innerText = isStealth ? '🙈' : '👁️';
  notify(isStealth ? 'Modo Privado ativado.' : 'Modo Privado desativado.');
};
window.toggleCompactMode = function() {
  compactMode = !compactMode;
  document.body.classList.toggle('compact-mode', compactMode);
  const btn = document.getElementById('btn-compact');
  if (btn) btn.innerText = compactMode ? '📏' : '📏';
  localStorage.setItem('fluxopro_compact', compactMode ? '1' : '0');
  notify(compactMode ? 'Modo compacto ativado' : 'Modo normal');
};
window.toggleFocusMode = function() {
  focusMode = !focusMode;
  document.body.classList.toggle('focus-mode', focusMode);
  const btn = document.getElementById('btn-focus');
  if (btn) btn.innerText = focusMode ? '🎯' : '🎯';
  notify(focusMode ? 'Modo Foco ativado' : 'Modo normal');
};

// --- NOTIFICAÇÕES ---
window.requestPushNotificationPermission = async function() {
  if (!('Notification' in window)) return notify('Dispositivo não suporta notificações.', 'error');
  try {
    const p = await Notification.requestPermission();
    if (p === 'granted') { notify('Notificações ativadas!', 'success'); new Notification('FluxoPro', { body: 'Notificações ativas.' }); }
    else notify('Notificações não autorizadas.', 'error');
  } catch (e) { notify('Erro: ' + e.message, 'error'); }
};

// --- CÂMBIO ---
async function loadExchangeRates() {
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=BRL&to=USD,EUR');
    if (!r.ok) throw new Error('Falha');
    const data = await r.json();
    exchangeRates = { BRL: 1, USD: data.rates?.USD ? 1 / data.rates.USD : 5, EUR: data.rates?.EUR ? 1 / data.rates.EUR : 5.5 };
  } catch { exchangeRates = { BRL: 1, USD: 5, EUR: 5.5 }; }
  exchangeRatesLoaded = true;
  renderData();
}
function convertToBRL(v, c) { return v * (exchangeRates[c] ?? 1); }
function currencySymbol(c) { return { BRL: 'R$', USD: 'US$', EUR: '€' }[c] || 'R$'; }

// --- MÁSCARAS ---
function maskDoc(v) { return v.replace(/\D/g, '').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); }
function maskPhone(v) { return v.replace(/\D/g, '').replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d)(\d{4})$/, '$1-$2'); }
function applyMasks() {
  [document.getElementById('reg-doc'), document.getElementById('edit-doc')].forEach(i => i?.addEventListener('input', e => e.target.value = maskDoc(e.target.value)));
  [document.getElementById('reg-phone'), document.getElementById('edit-phone')].forEach(i => i?.addEventListener('input', e => e.target.value = maskPhone(e.target.value)));
}

// --- TOASTS ---
function notify(text, type = 'info') {
  const c = document.getElementById('toast-container'); if (!c) return;
  const t = document.createElement('div'); t.className = 'toast';
  if (type === 'error') { t.style.borderLeft = '4px solid #f43f5e'; t.style.background = '#2a121d'; }
  else if (type === 'success') { t.style.borderLeft = '4px solid #10b981'; }
  t.innerText = text; c.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}
function notifyWithAction(text, label, onAction, dur = EXCLUSION_UNDO_TIME_MS) {
  const c = document.getElementById('toast-container'); if (!c) return;
  const t = document.createElement('div'); t.className = 'toast';
  const row = document.createElement('div'); row.className = 'toast-row';
  const span = document.createElement('span'); span.innerText = text;
  const btn = document.createElement('button'); btn.className = 'toast-undo-btn'; btn.type = 'button'; btn.innerText = label;
  btn.addEventListener('click', () => { onAction(); t.remove(); });
  row.appendChild(span); row.appendChild(btn); t.appendChild(row); c.appendChild(t);
  setTimeout(() => { if (t.isConnected) t.remove(); }, dur + 500);
}

// --- MODAIS ---
function showModal(title, message, onConfirm) {
  const m = document.getElementById('custom-modal'); if (!m) return;
  document.getElementById('modal-title').innerText = title;
  document.getElementById('modal-message').innerText = message;
  m.style.display = 'flex'; pendingDeleteAction = onConfirm;
}
function hideModal() {
  const m = document.getElementById('custom-modal'); if (m) m.style.display = 'none';
  pendingDeleteAction = null;
}
window.openReceiptModal = function(url) {
  const m = document.getElementById('receipt-modal'), b = document.getElementById('receipt-preview-body');
  if (!m || !b) return;
  if (!/^https?:\/\//i.test(url)) return notify('URL inválido.', 'error');
  const isPdf = url.toLowerCase().endsWith('.pdf');
  b.innerHTML = isPdf ? `<iframe src="${escapeHtml(url)}" style="width:100%; height:500px; border:none; border-radius:6px;"></iframe>` : `<img src="${escapeHtml(url)}" style="max-width:100%; max-height:500px; object-fit:contain; border-radius:6px;">`;
  m.style.display = 'flex';
};
window.closeReceiptModal = function() {
  const m = document.getElementById('receipt-modal'); if (m) m.style.display = 'none';
};

// --- PESQUISA GLOBAL ---
const COMMAND_ITEMS = [
  { icon: '📊', label: 'Ir para Painel', action: () => switchTab('section-dashboard', 'nav-dash'), keywords: 'painel dashboard' },
  { icon: '📅', label: 'Ir para Contas a Pagar', action: () => switchTab('section-bills', 'nav-bills'), keywords: 'contas pagar bills' },
  { icon: '🏷️', label: 'Ir para Categorias', action: () => switchTab('section-categories', 'nav-categories'), keywords: 'categorias' },
  { icon: '🎯', label: 'Ir para Planeamento', action: () => switchTab('section-goals', 'nav-goals'), keywords: 'metas goals' },
  { icon: '📈', label: 'Ir para Investimentos', action: () => switchTab('section-investments', 'nav-investments'), keywords: 'investimentos' },
  { icon: '🧮', label: 'Ir para Simulador', action: () => switchTab('section-simulator', 'nav-simulator'), keywords: 'simulador' },
  { icon: '💼', label: 'Ir para Contas', action: () => switchTab('section-accounts', 'nav-accounts'), keywords: 'contas carteiras' },
  { icon: '👤', label: 'Ir para Perfil', action: () => switchTab('section-profile', 'nav-profile'), keywords: 'perfil' },
  { icon: '💬', label: 'Ir para Suporte', action: () => switchTab('section-support', 'nav-support'), keywords: 'suporte' },
  { icon: '➕', label: 'Novo Lançamento', action: () => { switchTab('section-dashboard', 'nav-dash'); setTimeout(() => document.getElementById('trans-desc')?.focus(), 200); }, keywords: 'novo lancamento' },
  { icon: '🌓', label: 'Alternar Tema', action: () => document.getElementById('btn-theme')?.click(), keywords: 'tema theme' },
  { icon: '👁️', label: 'Modo Privado', action: () => toggleStealthMode(), keywords: 'privado' },
  { icon: '💾', label: 'Exportar Backup JSON', action: () => exportBackupJSON(), keywords: 'backup json' },
  { icon: '📥', label: 'Exportar CSV', action: () => exportCSV(), keywords: 'csv' },
  { icon: '📄', label: 'Gerar PDF', action: () => exportPDF(), keywords: 'pdf' },
  { icon: '📊', label: 'Exportar Excel', action: () => window.exportarExcel(), keywords: 'excel' },
  { icon: '🌐', label: 'Exportar HTML', action: () => exportHTMLReport(), keywords: 'html' },
  { icon: '🚪', label: 'Terminar Sessão', action: () => { if (confirm('Terminar sessão?')) _supabase.auth.signOut(); }, keywords: 'logout sair' }
];
let cmdSelectedIndex = 0, cmdFiltered = [];
window.openCommandPalette = function() {
  const m = document.getElementById('command-palette'); if (!m) return;
  m.style.display = 'flex';
  const input = document.getElementById('cmd-input'); input.value = ''; input.focus();
  renderCommandResults('');
};
function closeCommandPalette() { const m = document.getElementById('command-palette'); if (m) m.style.display = 'none'; }
function renderCommandResults(query) {
  const c = document.getElementById('cmd-results'); if (!c) return;
  const q = query.toLowerCase().trim();
  let items = COMMAND_ITEMS.filter(i => !q || i.label.toLowerCase().includes(q) || (i.keywords || '').includes(q)).map(i => ({ ...i, type: 'cmd' }));
  if (q) {
    const tx = transactions.filter(t => (t.desc || '').toLowerCase().includes(q) || (t.tags || '').toLowerCase().includes(q) || (t.cat || '').toLowerCase().includes(q)).slice(0, 8).map(t => ({
      icon: t.type === 'Receita' ? '💰' : '💸',
      label: `${t.desc} · R$ ${t.val.toFixed(2)}`, sub: `${t.date} · ${t.cat}`,
      action: () => { closeCommandPalette(); switchTab('section-dashboard', 'nav-dash'); setTimeout(() => { const i = document.getElementById('search-input'); if (i) { i.value = t.desc; renderData(); } }, 150); }
    }));
    items = [...items, ...tx];
  }
  cmdFiltered = items; cmdSelectedIndex = 0;
  if (items.length === 0) { c.innerHTML = '<div class="cmd-empty">Nenhum resultado</div>'; return; }
  c.innerHTML = items.map((it, i) => `<div class="cmd-item ${i === 0 ? 'selected' : ''}" data-index="${i}"><span class="cmd-icon">${it.icon}</span><span>${escapeHtml(it.label)}</span>${it.sub ? `<span class="cmd-sub">${escapeHtml(it.sub)}</span>` : ''}</div>`).join('');
  c.querySelectorAll('.cmd-item').forEach(el => el.addEventListener('click', () => { cmdFiltered[parseInt(el.dataset.index)].action(); closeCommandPalette(); }));
}
function initCommandPalette() {
  const m = document.getElementById('command-palette'), inp = document.getElementById('cmd-input');
  if (!m || !inp) return;
  inp.addEventListener('input', e => renderCommandResults(e.target.value));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeCommandPalette();
    if (e.key === 'ArrowDown') { e.preventDefault(); cmdSelectedIndex = Math.min(cmdSelectedIndex + 1, cmdFiltered.length - 1); updateSelectedCmd(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); cmdSelectedIndex = Math.max(cmdSelectedIndex - 1, 0); updateSelectedCmd(); }
    if (e.key === 'Enter') { e.preventDefault(); if (cmdFiltered[cmdSelectedIndex]) { cmdFiltered[cmdSelectedIndex].action(); closeCommandPalette(); } }
  });
  m.addEventListener('click', e => { if (e.target === m) closeCommandPalette(); });
}
function updateSelectedCmd() {
  const c = document.getElementById('cmd-results'); if (!c) return;
  c.querySelectorAll('.cmd-item').forEach((el, i) => { el.classList.toggle('selected', i === cmdSelectedIndex); if (i === cmdSelectedIndex) el.scrollIntoView({ block: 'nearest' }); });
}

// --- CALCULADORA ---
let calcExpr = '';
window.openQuickCalculator = function() {
  const m = document.getElementById('calc-modal'); if (!m) return;
  m.style.display = 'flex'; calcExpr = ''; updateCalcDisplay('0'); buildCalcKeys();
};
window.closeQuickCalculator = function() { const m = document.getElementById('calc-modal'); if (m) m.style.display = 'none'; };
function updateCalcDisplay(v) { const d = document.getElementById('calc-display'); if (d) d.value = v || '0'; }
function buildCalcKeys() {
  const c = document.getElementById('calc-keys'); if (!c || c.children.length > 0) return;
  ['C','(',')','/','7','8','9','*','4','5','6','-','1','2','3','+','0','.','=',''].forEach(k => {
    if (!k) return;
    const b = document.createElement('button'); b.innerText = k;
    if (['/','*','-','+'].includes(k)) b.className = 'op';
    if (k === '=') b.className = 'eq';
    if (k === 'C') b.className = 'clear';
    b.addEventListener('click', () => handleCalcKey(k));
    c.appendChild(b);
  });
}
function handleCalcKey(k) {
  if (k === 'C') { calcExpr = ''; updateCalcDisplay('0'); return; }
  if (k === '=') {
    try { const r = Function('"use strict"; return (' + calcExpr + ')')(); updateCalcDisplay(Number(r).toFixed(2).replace(/\.00$/, '')); calcExpr = String(r); }
    catch { updateCalcDisplay('Erro'); calcExpr = ''; }
    return;
  }
  calcExpr += k; updateCalcDisplay(calcExpr);
}

// --- NOTAS ---
window.openNotesPanel = function() { const m = document.getElementById('notes-modal'); if (!m) return; m.style.display = 'flex'; renderNotesList(); };
window.closeNotesPanel = function() { const m = document.getElementById('notes-modal'); if (m) m.style.display = 'none'; };
function getNotes() { try { return JSON.parse(localStorage.getItem(NOTES_KEY) || '[]'); } catch { return []; } }
function saveNotes(n) { localStorage.setItem(NOTES_KEY, JSON.stringify(n)); }
window.saveNote = function() {
  const t = document.getElementById('note-title').value.trim(), c = document.getElementById('note-content').value.trim();
  if (!t && !c) return notify('Preencha algo.', 'error');
  const notes = getNotes(); notes.unshift({ id: Date.now(), title: t || '(sem título)', content: c, date: new Date().toISOString() });
  saveNotes(notes);
  document.getElementById('note-title').value = ''; document.getElementById('note-content').value = '';
  renderNotesList(); notify('📝 Nota salva!', 'success');
};
window.deleteNote = function(id) { saveNotes(getNotes().filter(n => n.id !== id)); renderNotesList(); notify('Nota removida'); };
function renderNotesList() {
  const c = document.getElementById('notes-list'); if (!c) return;
  const notes = getNotes();
  if (notes.length === 0) { c.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center;">Nenhuma nota.</p>'; return; }
  c.innerHTML = notes.map(n => `<div class="note-item"><div><h5>${escapeHtml(n.title)}</h5><p>${escapeHtml(n.content)}</p><div class="note-meta">${new Date(n.date).toLocaleString('pt-PT')}</div></div><div class="note-actions"><button class="action-btn btn-del" onclick="deleteNote(${n.id})">✕</button></div></div>`).join('');
}

// --- BULK ---
window.toggleSelectAll = function(cb) {
  const tbody = document.getElementById('table-body'); if (!tbody) return;
  tbody.querySelectorAll('input[type="checkbox"]').forEach(b => {
    b.checked = cb.checked;
    if (cb.checked) selectedTransactions.add(b.dataset.id); else selectedTransactions.delete(b.dataset.id);
    b.closest('tr')?.classList.toggle('selected', cb.checked);
  });
  updateBulkBar();
};
function updateBulkBar() {
  const bar = document.getElementById('bulk-actions-bar'), cnt = document.getElementById('bulk-count');
  if (!bar || !cnt) return;
  cnt.innerText = selectedTransactions.size;
  if (selectedTransactions.size > 0) bar.classList.add('visible'); else bar.classList.remove('visible');
}
window.clearBulkSelection = function() {
  selectedTransactions.clear();
  document.querySelectorAll('#table-body input[type="checkbox"]').forEach(b => { b.checked = false; b.closest('tr')?.classList.remove('selected'); });
  const sa = document.getElementById('select-all-tx'); if (sa) sa.checked = false;
  updateBulkBar();
};
window.bulkApplyCategory = async function() {
  const cat = document.getElementById('bulk-category')?.value;
  if (!cat) return notify('Selecione uma categoria.', 'error');
  if (selectedTransactions.size === 0) return notify('Nenhuma seleção.', 'error');
  const ids = Array.from(selectedTransactions);
  const { error } = await _supabase.from('transactions').update({ category: cat }).in('id', ids);
  if (error) return handleSupabaseError(error, 'Erro ao atualizar');
  notify(`✅ ${ids.length} atualizada(s).`, 'success');
  clearBulkSelection(); await loadTransactionsCloud();
};
window.bulkDelete = async function() {
  if (selectedTransactions.size === 0) return notify('Nenhuma seleção.', 'error');
  const n = selectedTransactions.size;
  showModal('Excluir em Massa', `Excluir ${n} transação(ões)?`, async () => {
    const ids = Array.from(selectedTransactions);
    const { error } = await _supabase.from('transactions').delete().in('id', ids);
    if (error) return handleSupabaseError(error, 'Erro ao excluir');
    notify(`🗑️ ${n} excluída(s).`);
    clearBulkSelection(); await loadTransactionsCloud();
  });
};

// --- AUDIT ---
function logAudit(action) {
  auditLog.unshift({ action, time: new Date().toISOString() });
  if (auditLog.length > AUDIT_LOG_MAX) auditLog.length = AUDIT_LOG_MAX;
  try { localStorage.setItem('fluxopro_audit', JSON.stringify(auditLog)); } catch {}
}
function loadAuditLog() { try { auditLog = JSON.parse(localStorage.getItem('fluxopro_audit') || '[]'); } catch { auditLog = []; } }
window.showAuditLog = function() {
  const m = document.getElementById('custom-modal'); if (!m) return;
  document.getElementById('modal-title').innerText = '📋 Histórico';
  const body = document.getElementById('modal-message');
  if (auditLog.length === 0) body.innerHTML = '<p style="color: var(--text-muted);">Nenhuma ação registada.</p>';
  else body.innerHTML = `<div style="max-height: 320px; overflow-y: auto; text-align: left;">${auditLog.slice(0, 30).map(a => `<div class="audit-item"><span>${escapeHtml(a.action)}</span><span class="audit-time">${new Date(a.time).toLocaleString('pt-PT')}</span></div>`).join('')}</div>`;
  m.style.display = 'flex';
  const c = document.getElementById('modal-btn-cancel'), cf = document.getElementById('modal-btn-confirm');
  if (c) c.innerText = 'Fechar'; if (cf) cf.style.display = 'none';
  pendingDeleteAction = () => { if (cf) cf.style.display = 'inline-block'; if (c) c.innerText = 'Cancelar'; };
};

// --- ALERTAS ---
function renderSmartAlerts() {
  const box = document.getElementById('smart-alerts-box'); if (!box) return;
  const alerts = [];
  const today = new Date(), todayStr = localDateISO(today), cm = localMonthISO(today);
  const late = bills.filter(b => b.status === 'Pendente' && b.dueDate < todayStr);
  if (late.length > 0) alerts.push({ type: 'danger', icon: '🚨', text: `<strong>${late.length} conta(s) vencida(s)</strong>.` });
  const in3 = new Date(); in3.setDate(today.getDate() + 3);
  const soon = bills.filter(b => b.status === 'Pendente' && b.dueDate >= todayStr && b.dueDate <= localDateISO(in3));
  if (soon.length > 0) alerts.push({ type: 'warning', icon: '⏰', text: `<strong>${soon.length} conta(s)</strong> vencem em 3 dias.` });
  const limit = parseFloat(document.getElementById('budget-limit')?.value) || 5000;
  const monthExp = transactions.filter(t => t.type === 'Despesa' && (t.date || '').startsWith(cm)).reduce((s, t) => s + (t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val), 0);
  if (monthExp > limit) alerts.push({ type: 'danger', icon: '💸', text: `<strong>Orçamento excedido em R$ ${(monthExp - limit).toFixed(2)}</strong>.` });
  else if (monthExp > limit * 0.85) alerts.push({ type: 'warning', icon: '⚠️', text: `<strong>${((monthExp / limit) * 100).toFixed(0)}%</strong> do orçamento usado.` });
  const monthInc = transactions.filter(t => t.type === 'Receita' && (t.date || '').startsWith(cm)).reduce((s, t) => s + (t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val), 0);
  if (monthInc > 0 && monthExp > monthInc) alerts.push({ type: 'danger', icon: '📉', text: `Despesas > receitas em <strong>R$ ${(monthExp - monthInc).toFixed(2)}</strong>.` });
  const lateG = goals.filter(g => g.deadline && g.saved < g.target && g.deadline < todayStr);
  if (lateG.length > 0) alerts.push({ type: 'warning', icon: '🎯', text: `<strong>${lateG.length} meta(s)</strong> com prazo expirado.` });
  if (alerts.length === 0) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  box.innerHTML = alerts.map(a => `<div class="alert-card ${a.type}"><span class="alert-icon">${a.icon}</span><span>${a.text}</span></div>`).join('');
}

// --- PROJEÇÃO PATRIMONIAL ---
function renderWealthProjection() {
  const today = new Date(), perMonth = {};
  transactions.forEach(t => {
    const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
    const k = (t.date || '').slice(0, 7); if (!k) return;
    perMonth[k] = (perMonth[k] || 0) + (t.type === 'Receita' ? v : -v);
  });
  const last3 = [];
  for (let i = 1; i <= 3; i++) { const d = new Date(today.getFullYear(), today.getMonth() - i, 1); last3.push(localMonthISO(d)); }
  const vals = last3.filter(m => perMonth[m] !== undefined).map(m => perMonth[m]);
  const avgNet = vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
  const balance = transactions.reduce((s, t) => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; return s + (t.type === 'Receita' ? v : -v); }, 0);
  const w3 = balance + avgNet * 3, w6 = balance + avgNet * 6, w12 = balance + avgNet * 12;
  const el3 = document.getElementById('wealth-3m'), el6 = document.getElementById('wealth-6m'), el12 = document.getElementById('wealth-12m');
  if (el3) el3.innerText = `R$ ${w3.toFixed(2)}`;
  if (el6) el6.innerText = `R$ ${w6.toFixed(2)}`;
  if (el12) el12.innerText = `R$ ${w12.toFixed(2)}`;
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('wealthChart')?.getContext('2d'); if (!ctx) return;
  if (wealthChartInstance) wealthChartInstance.destroy();
  wealthChartInstance = new Chart(ctx, {
    type: 'line',
    data: { labels: ['Atual', '3m', '6m', '9m', '12m'], datasets: [{ label: 'Património (R$)', data: [balance, w3, w6, balance + avgNet * 9, w12], borderColor: '#10b981', backgroundColor: 'rgba(16,185,129,0.15)', fill: true, tension: 0.35, pointBackgroundColor: '#10b981' }] },
    options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
  });
}

// --- EXPORT HTML ---
window.exportHTMLReport = function() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  const totalRec = lastFilteredItems.filter(t => t.type === 'Receita').reduce((s, t) => s + t.val, 0);
  const totalDesp = lastFilteredItems.filter(t => t.type === 'Despesa').reduce((s, t) => s + t.val, 0);
  const balance = totalRec - totalDesp;
  const rows = lastFilteredItems.map(t => `<tr><td>${t.date}</td><td>${escapeHtml(t.desc)}</td><td>${escapeHtml(t.cat)}</td><td>${t.type}</td><td style="color:${t.type === 'Receita' ? '#10b981' : '#f43f5e'};font-weight:bold;">R$ ${t.val.toFixed(2)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="UTF-8"><title>Relatório FluxoPro</title><style>body{font-family:system-ui,sans-serif;background:#f8f5ff;color:#1e1035;padding:30px}h1{color:#6b21a8}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:20px 0}.card{background:#fff;border-radius:12px;padding:16px;box-shadow:0 2px 8px rgba(0,0,0,.08)}.card h3{color:#6b21a8;font-size:12px;text-transform:uppercase;margin-bottom:6px}.card .v{font-size:22px;font-weight:800}.rec .v{color:#10b981}.desp .v{color:#f43f5e}.sal .v{color:#a855f7}table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)}th{background:#a855f7;color:#fff;padding:10px;text-align:left;font-size:12px}td{padding:10px;border-bottom:1px solid #eee;font-size:13px}tr:hover td{background:#f8f5ff}.footer{margin-top:20px;text-align:center;color:#6b21a8;font-size:12px}</style></head><body><h1>⚡ FluxoPro Enterprise — Relatório</h1><p>Gerado em ${new Date().toLocaleString('pt-PT')}</p><div class="cards"><div class="card rec"><h3>Receitas</h3><div class="v">R$ ${totalRec.toFixed(2)}</div></div><div class="card desp"><h3>Despesas</h3><div class="v">R$ ${totalDesp.toFixed(2)}</div></div><div class="card sal"><h3>Saldo</h3><div class="v">R$ ${balance.toFixed(2)}</div></div></div><table><thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Tipo</th><th>Valor</th></tr></thead><tbody>${rows}</tbody></table><div class="footer">FluxoPro Enterprise © ${new Date().getFullYear()}</div></body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `relatorio_fluxopro_${localDateISO()}.html`; a.click();
  URL.revokeObjectURL(url);
  notify('🌐 Relatório HTML gerado!', 'success');
};

// --- ATALHOS ---
function setupKeyboardShortcuts() {
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.key.toLowerCase() === 'n') {
      e.preventDefault(); switchTab('section-dashboard', 'nav-dash');
      const d = document.getElementById('trans-desc');
      if (d) { d.focus(); window.scrollTo({ top: d.offsetTop - 100, behavior: 'smooth' }); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommandPalette(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); openQuickCalculator(); }
    if (e.key === 'Escape') { closeQuickCalculator(); closeNotesPanel(); closeCommandPalette(); }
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
  loadAuditLog();

  if (localStorage.getItem('fluxopro_compact') === '1') { compactMode = true; document.body.classList.add('compact-mode'); }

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

  setTimeout(() => { if (document.getElementById('sim-initial') && typeof Chart !== 'undefined') calcularJurosCompostos(); }, 500);
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(err => console.warn('SW não registado:', err.message));
    });
  }
}

function showMfaScreen() {
  ['login-box', 'register-box', 'forgot-box', 'reset-password-box'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
  document.getElementById('landing-screen').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('mfa-verify-box').style.display = 'block';
}

async function handleMfaVerifyLogin(e) {
  e.preventDefault();
  const code = document.getElementById('mfa-code-input').value.trim();
  const { data: factors, error: errF } = await _supabase.auth.mfa.listFactors();
  if (errF) return notify('Erro 2FA: ' + errF.message, 'error');
  const factor = factors.totp?.[0]; if (!factor) return notify('Sem fator 2FA.', 'error');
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

  let st = null;
  document.getElementById('search-input')?.addEventListener('input', () => { clearTimeout(st); st = setTimeout(renderData, 250); });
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
  document.querySelectorAll('.page-section').forEach(s => s.style.display = 'none');
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const sec = document.getElementById(sectionId), nav = document.getElementById(navId);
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

  setTimeout(() => {
    const sel = document.getElementById('bulk-category');
    if (sel) categories.forEach(c => { const o = document.createElement('option'); o.value = c.name; o.innerText = c.name; sel.appendChild(o); });
  }, 800);
}

async function handleRegister(e) {
  e.preventDefault();
  const name = document.getElementById('reg-name').value.trim(), email = document.getElementById('reg-email').value.trim();
  const doc = document.getElementById('reg-doc').value, phone = document.getElementById('reg-phone').value;
  const profile = document.getElementById('reg-profile').value, pw = document.getElementById('reg-password').value;
  if (pw.length < 8) return notify('Mínimo 8 caracteres.', 'error');
  const { error } = await _supabase.auth.signUp({ email, password: pw, options: { data: { name, doc, phone, profile } } });
  if (error) return handleSupabaseError(error, 'Erro no registo');
  notify('Conta criada!', 'success');
  document.getElementById('register-box').style.display = 'none';
  document.getElementById('login-box').style.display = 'block';
}
async function handleLogin(e) {
  e.preventDefault();
  const { error } = await _supabase.auth.signInWithPassword({ email: document.getElementById('login-email').value, password: document.getElementById('login-password').value });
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
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Palavra-passe atualizada!', 'success');
  document.getElementById('reset-password-box').style.display = 'none';
  const { data: { session } } = await _supabase.auth.getSession();
  if (session && session.user) {
    currentUser = { id: session.user.id, email: session.user.email, name: session.user.user_metadata?.name || session.user.user_metadata?.full_name, doc: session.user.user_metadata?.doc, phone: session.user.user_metadata?.phone, profile: session.user.user_metadata?.profile || 'Pessoal' };
    startSystem();
  } else document.getElementById('login-box').style.display = 'block';
}
async function handleUpdateProfile(e) {
  e.preventDefault();
  const name = document.getElementById('edit-name').value.trim();
  if (!name) return notify('Nome obrigatório.', 'error');
  const { error } = await _supabase.auth.updateUser({ data: { name, doc: document.getElementById('edit-doc').value, phone: document.getElementById('edit-phone').value } });
  if (error) return handleSupabaseError(error, 'Erro');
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
  const s = document.getElementById('trans-cat'); if (!s) return;
  const cur = s.value; s.innerHTML = '';
  if (categories.length === 0) { const o = document.createElement('option'); o.value = 'Geral'; o.innerText = 'Geral'; s.appendChild(o); }
  else categories.forEach(c => { const o = document.createElement('option'); o.value = c.name; o.innerText = c.name; s.appendChild(o); });
  if (cur) s.value = cur;
  const i = document.getElementById('import-default-cat');
  if (i) {
    const curI = i.value; i.innerHTML = '';
    categories.forEach(c => { const o = document.createElement('option'); o.value = c.name; o.innerText = c.name; i.appendChild(o); });
    if (curI) i.value = curI;
  }
}
async function handleAddCategory(e) {
  e.preventDefault();
  const name = document.getElementById('cat-name-input').value.trim();
  const limit = parseFloat(document.getElementById('cat-limit-input').value) || 0;
  if (!name) return notify('Nome obrigatório.', 'error');
  if (categories.some(c => c.name.toLowerCase() === name.toLowerCase())) return notify('Já existe!', 'error');
  const { data, error } = await _supabase.from('categories').insert([{ user_id: currentUser.id, name, limit_val: limit }]).select();
  if (error) return handleSupabaseError(error, 'Erro');
  categories.push({ id: data[0].id, name: data[0].name, limit: parseFloat(data[0].limit_val) || 0 });
  updateCategorySelects(); renderCategories(); renderData(); e.target.reset();
  notify('Categoria criada!', 'success');
}
window.removeCategory = function(id, name) {
  showModal('Remover Categoria', `Apagar "${name}"?`, async () => {
    const { error } = await _supabase.from('categories').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    categories = categories.filter(c => c.id !== id);
    updateCategorySelects(); renderCategories(); renderData(); notify('Removida!');
  });
};
function renderCategories() {
  const c = document.getElementById('categories-list-container'); if (!c) return;
  c.innerHTML = '';
  if (categories.length === 0) { c.innerHTML = '<p style="color: var(--text-muted);">Nenhuma categoria.</p>'; return; }
  const cm = localMonthISO(), exp = {};
  transactions.forEach(t => {
    if (t.type === 'Despesa' && (t.date || '').startsWith(cm)) {
      const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val;
      exp[t.cat] = (exp[t.cat] || 0) + v;
    }
  });
  categories.forEach(cat => {
    const e = exp[cat.name] || 0, p = cat.limit > 0 ? Math.min(100, (e / cat.limit) * 100) : 0;
    const rem = cat.limit > 0 ? cat.limit - e : null;
    const cls = p >= 100 ? 'over' : (p >= 80 ? 'warn' : 'ok');
    const card = document.createElement('div'); card.className = 'category-card';
    card.innerHTML = `<div class="category-card-header"><h4>${escapeHtml(cat.name)}</h4><button class="action-btn btn-del" onclick="removeCategory('${cat.id}', '${escapeHtml(cat.name)}')">Excluir</button></div><div><span style="font-size:13px;color:var(--text-muted);">Gastos: <strong>R$ ${e.toFixed(2)}</strong> ${cat.limit > 0 ? `/ R$ ${cat.limit.toFixed(2)}` : ''}</span></div>${cat.limit > 0 ? `<div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${p}%;background:${p >= 100 ? '#f43f5e' : (p >= 80 ? '#f59e0b' : '#a855f7')};"></div></div><div class="envelope-remaining ${cls}">${rem >= 0 ? `Restam R$ ${rem.toFixed(2)}` : `Ultrapassou R$ ${Math.abs(rem).toFixed(2)}`}</div>` : ''}`;
    c.appendChild(card);
  });
}

// --- CONTAS ---
async function loadWallets() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('accounts').select('*').eq('user_id', currentUser.id).order('name');
  if (error) { handleSupabaseError(error, 'Erro'); accounts = []; updateAccountSelects(); renderWallets(); return; }
  accounts = data.map(a => ({ id: a.id, name: a.name, initial: parseFloat(a.initial_balance) || 0 }));
  updateAccountSelects(); renderWallets();
}
function updateAccountSelects() {
  [document.getElementById('trans-account'), document.getElementById('bill-account')].forEach(s => {
    if (!s) return;
    const cur = s.value; s.innerHTML = '';
    if (accounts.length === 0) {
      const o = document.createElement('option'); o.value = ''; o.innerText = 'Nenhuma conta criada'; o.disabled = true; o.selected = true; s.appendChild(o);
    } else {
      const o = document.createElement('option'); o.value = ''; o.innerText = 'Sem conta'; s.appendChild(o);
      accounts.forEach(a => { const op = document.createElement('option'); op.value = a.id; op.innerText = a.name; s.appendChild(op); });
    }
    if (cur && accounts.some(a => a.id === cur)) s.value = cur;
  });
  const df = document.getElementById('dash-account-filter');
  if (df) { const cur = df.value; df.innerHTML = '<option value="">Todas as contas</option>'; accounts.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.innerText = a.name; df.appendChild(o); }); if (cur) df.value = cur; }
  const ia = document.getElementById('import-default-account');
  if (ia) { const cur = ia.value; ia.innerHTML = '<option value="">Sem conta</option>'; accounts.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.innerText = a.name; ia.appendChild(o); }); if (cur) ia.value = cur; }
}
async function handleSaveAccount(e) {
  e.preventDefault();
  const name = document.getElementById('account-name').value.trim();
  const initial = parseFloat(document.getElementById('account-initial').value) || 0;
  if (!name) return notify('Nome obrigatório.', 'error');
  const { error } = await _supabase.from('accounts').insert([{ user_id: currentUser.id, name, initial_balance: initial }]);
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Conta criada!', 'success'); e.target.reset(); await loadWallets();
}
window.deleteWallet = function(id) {
  showModal('Excluir Conta', 'Remover?', async () => {
    const { error } = await _supabase.from('accounts').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    notify('Removida!'); loadWallets();
  });
};
function renderWallets() {
  const c = document.getElementById('accounts-list-container'); if (!c) return;
  c.innerHTML = '';
  if (accounts.length === 0) { c.innerHTML = '<p style="color: var(--text-muted);">Nenhuma conta.</p>'; return; }
  accounts.forEach(a => {
    const moved = transactions.filter(t => t.accountId === a.id).reduce((s, t) => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; return s + (t.type === 'Receita' ? v : -v); }, 0);
    const bal = a.initial + moved;
    const card = document.createElement('div'); card.className = 'category-card';
    card.innerHTML = `<div class="category-card-header"><h4>${escapeHtml(a.name)}</h4><button class="action-btn btn-del" onclick="deleteWallet('${a.id}')">Excluir</button></div><div style="font-size:24px;font-weight:800;color:${bal >= 0 ? '#a855f7' : '#f43f5e'};">R$ ${bal.toFixed(2)}</div><span style="font-size:12px;color:var(--text-muted);">Saldo inicial: R$ ${a.initial.toFixed(2)}</span>`;
    c.appendChild(card);
  });
}

// --- METAS ---
async function loadGoals() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('goals').select('*').eq('user_id', currentUser.id).order('created_at');
  if (error) { handleSupabaseError(error, 'Erro'); goals = []; renderGoals(); return; }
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
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Meta criada!', 'success'); e.target.reset();
  const p = document.getElementById('goal-planning-preview'); if (p) p.style.display = 'none';
  loadGoals();
}
function daysUntilDeadline(s) { if (!s) return null; const t = new Date(), d = new Date(s + 'T00:00:00'); const ms = d - new Date(t.getFullYear(), t.getMonth(), t.getDate()); return ms <= 0 ? 0 : ms / 86400000; }
function monthsUntilDeadline(s) { const d = daysUntilDeadline(s); return d === null ? null : (d === 0 ? 0 : Math.max(1, Math.ceil(d / 30.44))); }
function weeksUntilDeadline(s) { const d = daysUntilDeadline(s); return d === null ? null : (d === 0 ? 0 : Math.max(1, Math.ceil(d / 7))); }
function monthlySavingsCapacity() {
  const today = new Date(), perMonth = {};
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
  const months = monthsUntilDeadline(deadlineStr), weeks = weeksUntilDeadline(deadlineStr);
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
  if (plan.achieved) return '🏆 Meta atingida!';
  if (plan.overdue) return `O prazo já passou e faltam <strong>R$ ${plan.missing.toFixed(2)}</strong>.`;
  if (plan.noDeadline) {
    if (plan.capacity === null) return 'Defina uma data limite.';
    return plan.capacity > 0 ? `No ritmo (R$ ${plan.capacity.toFixed(2)}/mês), ~${Math.ceil(plan.missing / plan.capacity)} meses.` : 'Despesas > receitas.';
  }
  if (plan.capacity === null) return `<span class="feasibility-warn">Sem histórico.</span>`;
  if (plan.status === 'bad') return `<span class="feasibility-bad">⚠️ Despesas superaram receitas.</span>`;
  if (plan.status === 'warn') return `<span class="feasibility-warn">⚠️ Poupança (R$ ${plan.capacity.toFixed(2)}/mês) abaixo do necessário.</span>`;
  return `<span class="feasibility-ok">✅ No ritmo atual (R$ ${plan.capacity.toFixed(2)}/mês), viável.</span>`;
}
function updateGoalPreview() {
  const p = document.getElementById('goal-planning-preview'); if (!p) return;
  const target = parseFloat(document.getElementById('goal-target')?.value), saved = parseFloat(document.getElementById('goal-saved-initial')?.value) || 0;
  const deadline = document.getElementById('goal-deadline')?.value || null;
  if (!target || target <= 0) { p.style.display = 'none'; return; }
  const plan = calculateGoalPlanning(target, saved, deadline);
  p.innerHTML = generateGoalStatsGrid(plan) + `<div>${goalPlanningText(plan)}</div>`; p.style.display = 'block';
}
function renderPlanningSummary() {
  const box = document.getElementById('planning-summary-box'); if (!box) return;
  const cap = monthlySavingsCapacity(), active = goals.filter(g => g.saved < g.target);
  if (active.length === 0) {
    box.innerHTML = cap !== null ? `<div class="summary-row"><span>Poupança média</span><strong>R$ ${cap.toFixed(2)}/mês</strong></div><div class="summary-row"><span>Metas ativas</span><strong>Nenhuma</strong></div>` : 'Cadastre transações e crie uma meta.';
    return;
  }
  let tmr = 0, someNo = false;
  active.forEach(g => { const p = calculateGoalPlanning(g.target, g.saved, g.deadline); if (p.monthlyRequired) tmr += p.monthlyRequired; else someNo = true; });
  const lines = [];
  lines.push(`<div class="summary-row"><span>Poupança média</span><strong>${cap !== null ? `R$ ${cap.toFixed(2)}/mês` : 'sem histórico'}</strong></div>`);
  lines.push(`<div class="summary-row"><span>Necessário p/ metas${someNo ? ' (algumas sem prazo)' : ''}</span><strong>R$ ${tmr.toFixed(2)}/mês</strong></div>`);
  if (cap !== null) {
    const d = cap - tmr; const cls = d >= 0 ? 'feasibility-ok' : 'feasibility-bad';
    lines.push(`<div class="summary-row"><span class="${cls}">${d >= 0 ? `✅ Sobram R$ ${d.toFixed(2)}/mês` : `⚠️ Faltam R$ ${Math.abs(d).toFixed(2)}/mês`}</span></div>`);
  }
  box.innerHTML = lines.join('');
}
window.addGoalAmount = async function(id) {
  const s = prompt('Quanto adicionar? (R$)'); if (s === null) return;
  const a = parseFloat(s); if (!a || a <= 0) return notify('Valor inválido.', 'error');
  const g = goals.find(x => x.id === id); if (!g) return;
  const { error } = await _supabase.from('goals').update({ saved: g.saved + a }).eq('id', id);
  if (error) return handleSupabaseError(error, 'Erro');
  notify(g.saved + a >= g.target ? '🏆 Meta atingida!' : 'Adicionado!', 'success');
  loadGoals();
};
window.deleteGoal = function(id) {
  showModal('Excluir Meta', 'Remover?', async () => {
    const { error } = await _supabase.from('goals').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    notify('Removida!'); loadGoals();
  });
};
function renderGoals() {
  const c = document.getElementById('goals-list-container'); if (!c) return;
  c.innerHTML = '';
  if (goals.length === 0) { c.innerHTML = '<p style="color: var(--text-muted);">Nenhuma meta.</p>'; renderPlanningSummary(); return; }
  goals.forEach(g => {
    const perc = g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0;
    const ach = g.saved >= g.target; const plan = calculateGoalPlanning(g.target, g.saved, g.deadline);
    const card = document.createElement('div'); card.className = 'category-card';
    card.innerHTML = `<div class="category-card-header"><h4>${ach ? '🏆 ' : ''}${escapeHtml(g.name)}</h4><button class="action-btn btn-del" onclick="deleteGoal('${g.id}')">Excluir</button></div><div style="font-size:13px;color:var(--text-muted);">R$ ${g.saved.toFixed(2)} / R$ ${g.target.toFixed(2)}${g.deadline ? ` · até ${g.deadline.split('-').reverse().join('/')}` : ''}</div><div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${perc}%;background:${ach ? '#10b981' : '#a855f7'};"></div></div>${!ach ? generateGoalStatsGrid(plan) : ''}${!ach ? `<div class="goal-planning-box">${goalPlanningText(plan)}</div>` : ''}${!ach ? `<button class="action-btn btn-pay" onclick="addGoalAmount('${g.id}')" style="width:100%;">💰 Adicionar Valor</button>` : ''}`;
    c.appendChild(card);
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
  data.forEach(i => { const k = `${i.description}|${i.category}|${i.type}|${Number(i.amount).toFixed(2)}`; (groups[k] = groups[k] || []).push(i); });
  const news = [];
  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.date) - new Date(b.date));
    const oldest = list[0], od = new Date(oldest.date + 'T00:00:00');
    const ex = new Set(list.map(i => (i.date || '').slice(0, 7)));
    let cur = new Date(od.getFullYear(), od.getMonth() + 1, 1);
    const cms = new Date(today.getFullYear(), today.getMonth(), 1);
    while (cur <= cms) {
      const mk = localMonthISO(cur);
      if (!ex.has(mk)) {
        const day = od.getDate(), lastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
        const nd = new Date(cur.getFullYear(), cur.getMonth(), Math.min(day, lastDay));
        news.push({ user_id: currentUser.id, description: oldest.description, amount: oldest.amount, type: oldest.type, category: oldest.category, date: localDateISO(nd), is_recurring: true, account_id: oldest.account_id || null });
      }
      cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
    }
  });
  if (news.length > 0) { const { error: e } = await _supabase.from('transactions').insert(news); if (!e) notify(`🔄 ${news.length} recorrência(s) gerada(s).`); }
}
async function processRecurringBills() {
  if (!currentUser) return;
  const today = new Date();
  const { data, error } = await _supabase.from('bills').select('*').eq('user_id', currentUser.id).eq('is_recurring', true);
  if (error || !data) return;
  const groups = {};
  data.forEach(i => { const k = `${i.description}|${Number(i.amount).toFixed(2)}`; (groups[k] = groups[k] || []).push(i); });
  const news = [];
  Object.values(groups).forEach(list => {
    list.sort((a, b) => new Date(a.due_date) - new Date(b.due_date));
    const oldest = list[0], od = new Date(oldest.due_date + 'T00:00:00');
    const ex = new Set(list.map(i => (i.due_date || '').slice(0, 7)));
    let cur = new Date(od.getFullYear(), od.getMonth() + 1, 1);
    const cms = new Date(today.getFullYear(), today.getMonth(), 1);
    while (cur <= cms) {
      const mk = localMonthISO(cur);
      if (!ex.has(mk)) {
        const day = od.getDate(), lastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
        const nd = new Date(cur.getFullYear(), cur.getMonth(), Math.min(day, lastDay));
        news.push({ user_id: currentUser.id, description: oldest.description, amount: oldest.amount, due_date: localDateISO(nd), status: 'Pendente', account_id: oldest.account_id || null, is_recurring: true });
      }
      cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
    }
  });
  if (news.length > 0) await _supabase.from('bills').insert(news);
}

// --- SÉRIE ---
window.openSeriesEditing = function(id) {
  const t = transactions.find(x => x.id === id); if (!t) return;
  seriesInEditing = t;
  document.getElementById('series-new-desc').value = t.desc;
  document.getElementById('series-new-val').value = t.val;
  document.getElementById('series-modal').style.display = 'flex';
};
function closeSeriesEditing() { document.getElementById('series-modal').style.display = 'none'; seriesInEditing = null; }
async function confirmSeriesEditing() {
  if (!seriesInEditing) return;
  const nd = document.getElementById('series-new-desc').value.trim(), nvS = document.getElementById('series-new-val').value;
  const nv = nvS ? parseFloat(nvS) : null;
  if (!nd && !nv) return notify('Preencha descrição ou valor.', 'error');
  const up = {};
  if (nd) up.description = nd; if (nv && nv > 0) up.amount = nv;
  const { error } = await _supabase.from('transactions').update(up).eq('user_id', currentUser.id).eq('description', seriesInEditing.desc).eq('category', seriesInEditing.cat).eq('type', seriesInEditing.type).eq('is_recurring', true).gte('date', seriesInEditing.date);
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Série atualizada!', 'success'); closeSeriesEditing(); await loadTransactionsCloud();
}

// --- CONTAS A PAGAR ---
async function loadBillsCloud() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('bills').select('*').eq('user_id', currentUser.id);
  if (error) { handleSupabaseError(error, 'Erro'); bills = []; renderBills(); renderCashFlowForecast(); return; }
  bills = data.map(i => ({ id: i.id, userId: i.user_id, desc: i.description, val: parseFloat(i.amount), dueDate: i.due_date, status: i.status, accountId: i.account_id, isRecurring: !!i.is_recurring }));
  renderBills(); renderCashFlowForecast();
}
async function handleSaveBill(e) {
  e.preventDefault();
  const desc = document.getElementById('bill-desc').value.trim();
  const val = parseFloat(document.getElementById('bill-val').value);
  const dueDate = document.getElementById('bill-duedate').value;
  const accountId = document.getElementById('bill-account')?.value || null;
  const isRecurring = document.getElementById('bill-recurring')?.checked || false;
  if (!desc) { notify('⚠️ Descrição obrigatória.', 'error'); return; }
  if (!val || val <= 0) { notify('⚠️ Valor inválido.', 'error'); return; }
  if (!dueDate) { notify('⚠️ Data obrigatória.', 'error'); return; }
  const { error } = await _supabase.from('bills').insert([{ user_id: currentUser.id, description: desc, amount: val, due_date: dueDate, status: 'Pendente', account_id: accountId, is_recurring: isRecurring }]);
  if (error) return handleSupabaseError(error, 'Erro');
  notify('✅ Conta agendada!', 'success'); e.target.reset(); await loadBillsCloud();
}
function renderBills() {
  const tbody = document.getElementById('bills-table-body'); if (!tbody) return;
  tbody.innerHTML = '';
  if (bills.length === 0) { tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:32px;">Nenhuma conta agendada.</td></tr>'; return; }
  const todayStr = localDateISO();
  bills.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  bills.forEach(b => {
    let cls = 'badge-pending', txt = 'Pendente';
    if (b.status === 'Paga') { cls = 'badge-paid'; txt = 'Paga'; }
    else if (b.dueDate < todayStr) { cls = 'badge-late'; txt = 'Vencida'; }
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${b.dueDate.split('-').reverse().join('/')}</td><td>${escapeHtml(b.desc)}${b.isRecurring ? ' 🔄' : ''}</td><td>R$ ${b.val.toFixed(2)}</td><td><span class="badge ${cls}">${txt}</span></td><td>${b.status !== 'Paga' ? `<button class="action-btn btn-pay" onclick="payBill('${b.id}')">Pagar</button>` : ''}<button class="action-btn btn-del" onclick="deleteBill('${b.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
}
window.payBill = async function(id) {
  const b = bills.find(i => i.id === id); if (!b) return;
  const { error: errB } = await _supabase.from('bills').update({ status: 'Paga' }).eq('id', id);
  if (errB) return handleSupabaseError(errB, 'Erro');
  await _supabase.from('transactions').insert([{ user_id: currentUser.id, description: `Pagamento: ${b.desc}`, amount: b.val, type: 'Despesa', category: 'Geral', date: localDateISO(), account_id: b.accountId || null }]);
  notify('Conta paga!', 'success'); loadBillsCloud(); loadTransactionsCloud();
};
window.deleteBill = function(id) {
  showModal('Excluir Conta', 'Remover?', async () => {
    const { error } = await _supabase.from('bills').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    notify('Removida!'); loadBillsCloud();
  });
};
function checkUpcomingBills() {
  const today = new Date(), in3 = new Date(); in3.setDate(today.getDate() + 3);
  const tS = localDateISO(today), lS = localDateISO(in3);
  const up = bills.filter(b => b.status === 'Pendente' && b.dueDate >= tS && b.dueDate <= lS);
  if (up.length > 0) notify(`⚠️ ${up.length} conta(s) a vencer em 3 dias!`);
}

// --- TRANSAÇÕES ---
async function loadTransactionsCloud() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('transactions').select('*').eq('user_id', currentUser.id).order('date', { ascending: false });
  if (error) { handleSupabaseError(error, 'Erro'); transactions = []; renderData(); return; }
  transactions = data.map(i => ({ id: i.id, userId: i.user_id, desc: i.description, val: parseFloat(i.amount), type: i.type, cat: i.category, date: i.date, tags: i.tags || '', isRecurring: !!i.is_recurring, accountId: i.account_id, currency: i.currency || 'BRL', receiptUrl: i.receipt_url || null }));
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
  const ri = document.getElementById('comprovante'), rf = ri?.files?.[0];
  if (rf) {
    try {
      const path = `${currentUser.id}/${Date.now()}_${rf.name}`;
      const { error: ue } = await _supabase.storage.from('receipts').upload(path, rf);
      if (ue) notify('⚠️ Comprovativo não anexado.', 'error');
      else { const { data: ud } = _supabase.storage.from('receipts').getPublicUrl(path); payload.receipt_url = ud?.publicUrl || null; }
    } catch (err) { console.error(err); }
  }
  if (id) {
    const { error } = await _supabase.from('transactions').update(payload).eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    logAudit(`Editou transação: ${desc}`);
    notify('Atualizado!', 'success');
  } else {
    const { error } = await _supabase.from('transactions').insert([payload]);
    if (error) return handleSupabaseError(error, 'Erro');
    logAudit(`Criou transação: ${desc} (R$ ${val})`);
    notify('Salvo!', 'success');
  }
  document.getElementById('trans-id').value = ''; e.target.reset();
  document.getElementById('trans-date').valueAsDate = new Date();
  document.getElementById('form-title').innerText = 'Novo Lançamento Financeiro';
  const comp = document.getElementById('comprovante'); if (comp) comp.value = '';
  await loadTransactionsCloud(); loadWallets();
}
window.editTransaction = function(id) {
  const t = transactions.find(i => i.id === id); if (!t) return;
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
    const idx = transactions.findIndex(t => t.id === id); if (idx === -1) return;
    const removed = transactions[idx];
    transactions.splice(idx, 1); renderData(); loadWallets();
    logAudit(`Excluiu transação: ${removed.desc}`);
    const tid = setTimeout(async () => {
      delete pendingExclusions[id];
      const { error } = await _supabase.from('transactions').delete().eq('id', id);
      if (error) { console.error(error); await loadTransactionsCloud(); }
    }, EXCLUSION_UNDO_TIME_MS);
    pendingExclusions[id] = tid;
    notifyWithAction('Lançamento removido.', '↩️ Desfazer', () => {
      const p = pendingExclusions[id]; if (p) { clearTimeout(p); delete pendingExclusions[id]; }
      transactions.push(removed); transactions.sort((a, b) => new Date(b.date) - new Date(a.date));
      renderData(); loadWallets(); notify('Anulado!');
    });
  });
};

// --- PROJEÇÃO FLUXO ---
function renderCashFlowForecast() {
  const f30 = document.getElementById('forecast-30d'), f60 = document.getElementById('forecast-60d'), f90 = document.getElementById('forecast-90d');
  if (!f30 || !f60 || !f90) return;
  const balance = transactions.reduce((s, t) => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; return s + (t.type === 'Receita' ? v : -v); }, 0);
  const today = new Date(), tS = localDateISO(today);
  function calc(d) {
    const td = new Date(today); td.setDate(today.getDate() + d);
    const tgtS = localDateISO(td);
    let total = balance;
    bills.filter(b => b.status === 'Pendente').forEach(b => { if (b.dueDate >= tS && b.dueDate <= tgtS) total -= b.val; });
    const rec = transactions.filter(t => t.isRecurring), seen = new Set();
    rec.forEach(t => {
      const d2 = new Date(t.date + 'T00:00:00'), day = d2.getDate();
      let n = new Date(today.getFullYear(), today.getMonth(), day);
      if (n <= today) n = new Date(today.getFullYear(), today.getMonth() + 1, day);
      while (n <= td) {
        const k = `${t.desc}|${localDateISO(n)}`;
        if (!seen.has(k)) { seen.add(k); const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; total += (t.type === 'Receita' ? v : -v); }
        n = new Date(n.getFullYear(), n.getMonth() + 1, day);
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
  const ds = document.getElementById('filter-date-start')?.value || '';
  const de = document.getElementById('filter-date-end')?.value || '';
  let filtered = transactions.filter(t => {
    const d = (t.desc || '').toLowerCase(), tg = (t.tags || '').toLowerCase();
    const ms = d.includes(search) || tg.includes(search);
    const mt = filterType === 'Todos' || t.type === filterType;
    let md = true;
    if (monthPicker) md = (t.date || '').startsWith(monthPicker);
    else { if (ds && (t.date || '') < ds) md = false; if (de && (t.date || '') > de) md = false; }
    let ma = true; if (accountFilter) ma = t.accountId === accountFilter;
    return ms && mt && md && ma;
  });
  lastFilteredItems = filtered;
  let totalRec = 0, totalDesp = 0;
  filtered.forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; if (t.type === 'Receita') totalRec += v; else totalDesp += v; });
  const balance = totalRec - totalDesp;
  const elR = document.getElementById('val-receita'), elD = document.getElementById('val-despesa'), elS = document.getElementById('val-saldo');
  if (elR) elR.innerText = `R$ ${totalRec.toFixed(2)}`;
  if (elD) elD.innerText = `R$ ${totalDesp.toFixed(2)}`;
  if (elS) { elS.innerText = `R$ ${balance.toFixed(2)}`; elS.style.color = balance >= 0 ? '#10b981' : '#f43f5e'; }
  updateBudget(totalDesp); updateTable(filtered); updateCharts(filtered, totalRec);
  renderCategories(); renderWallets(); renderSmartAlerts(); renderWealthProjection();
  document.querySelectorAll('#table-body input[type="checkbox"]').forEach(b => { if (selectedTransactions.has(b.dataset.id)) { b.checked = true; b.closest('tr')?.classList.add('selected'); } });
  updateBulkBar();
}
function updateBudget(t) {
  const l = document.getElementById('budget-limit'), f = document.getElementById('budget-progress'), b = document.getElementById('budget-alert-badge'), tx = document.getElementById('budget-text');
  if (!l || !f) return;
  const lim = parseFloat(l.value) || 5000, p = lim > 0 ? Math.min(100, (t / lim) * 100) : 0;
  f.style.width = `${p}%`; f.style.background = p >= 100 ? '#f43f5e' : (p >= 80 ? '#f59e0b' : '#a855f7');
  if (b) { if (p >= 90) b.classList.remove('hidden'); else b.classList.add('hidden'); }
  if (tx) tx.innerText = `${p.toFixed(1)}% do limite (R$ ${t.toFixed(2)} / R$ ${lim.toFixed(2)})`;
}
function updateTable(list) {
  const tbody = document.getElementById('table-body'); if (!tbody) return;
  tbody.innerHTML = '';
  if (list.length === 0) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:32px;">Nenhum lançamento.</td></tr>'; return; }
  list.forEach(t => {
    const notBrl = t.currency && t.currency !== 'BRL';
    const conv = notBrl ? convertToBRL(t.val, t.currency) : null;
    const tagsHtml = t.tags ? t.tags.split(',').filter(Boolean).map(tag => `<span class="tag-chip-click" onclick="filterByTag('${escapeHtml(tag.trim())}')">#${escapeHtml(tag.trim())}</span>`).join('') : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="checkbox" data-id="${t.id}" style="width:16px;height:16px;accent-color:var(--accent-purple);cursor:pointer;"></td><td>${(t.date || '').split('-').reverse().join('/')}</td><td>${escapeHtml(t.desc)} ${tagsHtml ? `<br><small>${tagsHtml}</small>` : ''}${t.receiptUrl ? `<br><a class="receipt-thumb-link" href="#" onclick="openReceiptModal('${escapeHtml(t.receiptUrl)}'); return false;">📎 Ver</a>` : ''}</td><td>${escapeHtml(t.cat)}</td><td><span class="badge ${t.type === 'Receita' ? 'badge-paid' : 'badge-late'}">${t.type}</span></td><td style="color:${t.type === 'Receita' ? '#10b981' : '#f43f5e'};font-weight:700;">${t.type === 'Receita' ? '+' : '-'} ${currencySymbol(t.currency)} ${t.val.toFixed(2)}${notBrl ? `<span class="currency-badge">${t.currency} · ≈ R$ ${conv.toFixed(2)}</span>` : ''}</td><td><button class="action-btn btn-edit" onclick="editTransaction('${t.id}')">Editar</button>${t.isRecurring ? `<button class="btn-series" onclick="openSeriesEditing('${t.id}')">🔄 Série</button>` : ''}<button class="action-btn btn-del" onclick="deleteTransaction('${t.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) { selectedTransactions.add(cb.dataset.id); cb.closest('tr')?.classList.add('selected'); }
      else { selectedTransactions.delete(cb.dataset.id); cb.closest('tr')?.classList.remove('selected'); }
      updateBulkBar();
    });
  });
}
window.filterByTag = function(tag) {
  const i = document.getElementById('search-input');
  if (i) { i.value = tag; renderData(); notify(`Filtrado: #${tag}`); }
};
function updateCharts(filtered, totalRec) {
  if (typeof Chart === 'undefined') return;
  const bC = document.getElementById('barChart')?.getContext('2d');
  const dC = document.getElementById('doughnutChart')?.getContext('2d');
  const cmpC = document.getElementById('compareChart')?.getContext('2d');
  const annC = document.getElementById('annualChart')?.getContext('2d');
  const wkC = document.getElementById('graficoSemanal')?.getContext('2d');
  let rec = 0, desp = 0;
  filtered.forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; if (t.type === 'Receita') rec += v; else desp += v; });
  if (bC) {
    if (barChartInstance) barChartInstance.destroy();
    barChartInstance = new Chart(bC, { type: 'bar', data: { labels: ['Entradas', 'Saídas'], datasets: [{ label: 'R$', data: [rec, desp], backgroundColor: ['#10b981', '#f43f5e'], borderRadius: 8 }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } } });
  }
  const cm = {};
  filtered.filter(t => t.type === 'Despesa').forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; cm[t.cat] = (cm[t.cat] || 0) + v; });
  if (dC) {
    if (doughnutChartInstance) doughnutChartInstance.destroy();
    doughnutChartInstance = new Chart(dC, { type: 'doughnut', data: { labels: Object.keys(cm), datasets: [{ data: Object.values(cm), backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e', '#e9d5ff'] }] }, options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } } } });
  }
  const today = new Date(), cmS = localMonthISO(today), pmS = localMonthISO(new Date(today.getFullYear(), today.getMonth() - 1, 1));
  let ce = 0, pe = 0;
  transactions.filter(t => t.type === 'Despesa').forEach(t => { const v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; if ((t.date || '').startsWith(cmS)) ce += v; if ((t.date || '').startsWith(pmS)) pe += v; });
  if (cmpC) {
    if (compareChartInstance) compareChartInstance.destroy();
    compareChartInstance = new Chart(cmpC, { type: 'bar', data: { labels: ['Mês Anterior', 'Mês Atual'], datasets: [{ label: 'R$', data: [pe, ce], backgroundColor: ['#6b21a8', '#a855f7'], borderRadius: 8 }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } } });
  }
  if (annC) {
    const labels = [], data = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1), ym = localMonthISO(d);
      labels.push(d.toLocaleString('pt-PT', { month: 'short', year: '2-digit' }));
      let tot = 0;
      transactions.filter(t => t.type === 'Despesa' && (t.date || '').startsWith(ym)).forEach(t => { tot += t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; });
      data.push(tot);
    }
    if (annualChartInstance) annualChartInstance.destroy();
    annualChartInstance = new Chart(annC, { type: 'line', data: { labels, datasets: [{ label: 'R$', data, borderColor: '#a855f7', backgroundColor: 'rgba(168,85,247,0.15)', fill: true, tension: 0.35, pointBackgroundColor: '#a855f7' }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } } });
  }
  if (wkC) {
    const wk = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'], pd = [0, 0, 0, 0, 0, 0, 0];
    filtered.filter(t => t.type === 'Despesa').forEach(t => { const idx = new Date((t.date || '') + 'T00:00:00').getDay(), v = t.currency && t.currency !== 'BRL' ? convertToBRL(t.val, t.currency) : t.val; pd[idx] += v; });
    if (weeklyChartInstance) weeklyChartInstance.destroy();
    weeklyChartInstance = new Chart(wkC, { type: 'bar', data: { labels: wk, datasets: [{ label: 'R$', data: pd, backgroundColor: '#a855f7', borderRadius: 8 }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } } });
  }
  generateAiInsights(ce, pe, totalRec);
}

// --- SIMULADOR ---
window.calcularJurosCompostos = function() {
  const initial = parseFloat(document.getElementById('sim-initial').value) || 0;
  const monthly = parseFloat(document.getElementById('sim-monthly').value) || 0;
  const annualRate = parseFloat(document.getElementById('sim-rate').value) || 0;
  const years = parseInt(document.getElementById('sim-years').value) || 0;
  if (years <= 0) return notify('Período inválido.', 'error');
  const mr = Math.pow(1 + (annualRate / 100), 1 / 12) - 1;
  let total = initial, inv = initial;
  const labels = ['Ano 0'], dt = [initial], di = [initial];
  for (let y = 1; y <= years; y++) {
    for (let m = 1; m <= 12; m++) { total = (total + monthly) * (1 + mr); inv += monthly; }
    labels.push(`Ano ${y}`); dt.push(Math.round(total * 100) / 100); di.push(Math.round(inv * 100) / 100);
  }
  document.getElementById('sim-res-total').innerText = `R$ ${total.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-invested').innerText = `R$ ${inv.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('sim-res-interest').innerText = `R$ ${(total - inv).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  renderSimulatorChart(labels, dt, di);
};
function renderSimulatorChart(labels, dt, di) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('simulatorChart')?.getContext('2d'); if (!ctx) return;
  if (simulatorChartInstance) simulatorChartInstance.destroy();
  simulatorChartInstance = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [
      { label: 'Património', data: dt, borderColor: '#a855f7', backgroundColor: 'rgba(168,85,247,0.1)', fill: true, tension: 0.3 },
      { label: 'Investido', data: di, borderColor: '#64748b', borderDash: [5, 5], fill: false, tension: 0.3 }
    ] },
    options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } }, scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#a78bfa' } }, x: { ticks: { color: '#a78bfa' } } } }
  });
}

// --- INSIGHTS ---
function generateAiInsights(ce, pe, tr) {
  const p = document.getElementById('painel-insights'); if (!p || p.dataset.aiReal === 'true') return;
  let t = '🤖 <strong>Insights:</strong> ';
  if (ce > pe && pe > 0) { const inc = (((ce - pe) / pe) * 100).toFixed(1); t += `Gastos aumentaram ${inc}% vs mês passado.`; }
  else if (tr > 0 && ce > tr * 0.8) t += 'Despesas > 80% das receitas.';
  else t += 'Finanças equilibradas.';
  p.innerHTML = `${t} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar</button> <button class="insights-refresh-btn" onclick="showAuditLog()" style="margin-left: 6px; background: rgba(59,130,246,0.15); border-color: #3b82f6;">📋 Histórico</button>`;
}
window.updateAiInsights = async function(force) {
  const p = document.getElementById('painel-insights'); if (!p) return;
  const now = Date.now();
  if (!force && (now - lastAiInsightTime) < AI_INSIGHT_INTERVAL_MS) return;
  const cb = document.getElementById('btn-refresh-insights');
  if (cb) { cb.disabled = true; cb.innerText = '🤖 A pensar...'; }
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
    p.dataset.aiReal = 'true';
    p.innerHTML = `🤖 <strong>Insight (IA):</strong> ${escapeHtml(data.insight)} <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar</button> <button class="insights-refresh-btn" onclick="showAuditLog()" style="margin-left: 6px; background: rgba(59,130,246,0.15); border-color: #3b82f6;">📋 Histórico</button>`;
    lastAiInsightTime = now;
  } catch (err) {
    console.warn('IA indisponível:', err.message);
    if (force) notify('⚠️ IA indisponível.', 'error');
    p.dataset.aiReal = 'false';
    const b = document.getElementById('btn-refresh-insights');
    if (b) { b.disabled = false; b.innerText = '🔄 Atualizar'; }
  }
};

// --- INVESTIMENTOS ---
async function loadInvestments() {
  if (!currentUser) return;
  const { data, error } = await _supabase.from('investments').select('*').eq('user_id', currentUser.id);
  if (error) { handleSupabaseError(error, 'Erro'); investments = []; renderInvestments(); return; }
  investments = data.map(i => ({ id: i.id, name: i.name, type: i.type, qty: parseFloat(i.quantity) || 0, avgPrice: parseFloat(i.avg_price) || 0, currentPrice: parseFloat(i.current_price) || 0 }));
  renderInvestments();
}
async function handleSaveInvestment(e) {
  e.preventDefault();
  const name = document.getElementById('inv-name').value.trim(), type = document.getElementById('inv-type').value;
  const qty = parseFloat(document.getElementById('inv-qty').value), ap = parseFloat(document.getElementById('inv-avg-price').value), cp = parseFloat(document.getElementById('inv-current-price').value);
  if (!name) return notify('Nome obrigatório.', 'error');
  if (!qty || qty <= 0) return notify('Qtd inválida.', 'error');
  if (!ap || ap <= 0) return notify('Preço médio inválido.', 'error');
  if (!cp || cp <= 0) return notify('Preço atual inválido.', 'error');
  const { error } = await _supabase.from('investments').insert([{ user_id: currentUser.id, name, type, quantity: qty, avg_price: ap, current_price: cp }]);
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Ativo adicionado!', 'success'); e.target.reset(); loadInvestments();
}
window.deleteInvestment = function(id) {
  showModal('Excluir Ativo', 'Remover?', async () => {
    const { error } = await _supabase.from('investments').delete().eq('id', id);
    if (error) return handleSupabaseError(error, 'Erro');
    notify('Removido!'); loadInvestments();
  });
};
function renderInvestments() {
  const tbody = document.getElementById('investments-table-body'); if (!tbody) return;
  tbody.innerHTML = '';
  if (investments.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:24px;">Nenhum ativo.</td></tr>';
    const a = document.getElementById('val-investido'), b = document.getElementById('val-atual-investimentos'), c = document.getElementById('val-rentabilidade');
    if (a) a.innerText = 'R$ 0,00'; if (b) b.innerText = 'R$ 0,00'; if (c) c.innerText = '0%';
    renderRebalanceChart(); return;
  }
  let ti = 0, tc = 0;
  investments.forEach(inv => {
    const it = inv.qty * inv.avgPrice, ct = inv.qty * inv.currentPrice, p = it > 0 ? ((ct - it) / it) * 100 : 0;
    ti += it; tc += ct;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${escapeHtml(inv.name)}</td><td>${escapeHtml(inv.type)}</td><td>${inv.qty}</td><td>R$ ${inv.avgPrice.toFixed(2)}</td><td>R$ ${inv.currentPrice.toFixed(2)}</td><td>R$ ${ct.toFixed(2)}</td><td style="color:${p >= 0 ? '#34d399' : '#f43f5e'};font-weight:700;">${p.toFixed(2)}%</td><td><button class="action-btn btn-del" onclick="deleteInvestment('${inv.id}')">Excluir</button></td>`;
    tbody.appendChild(tr);
  });
  const tp = ti > 0 ? ((tc - ti) / ti) * 100 : 0;
  const a = document.getElementById('val-investido'), b = document.getElementById('val-atual-investimentos'), c = document.getElementById('val-rentabilidade');
  if (a) a.innerText = `R$ ${ti.toFixed(2)}`;
  if (b) b.innerText = `R$ ${tc.toFixed(2)}`;
  if (c) { c.innerText = `${tp.toFixed(2)}%`; c.style.color = tp >= 0 ? '#34d399' : '#f43f5e'; }
  renderRebalanceChart();
}
function renderRebalanceChart() {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('rebalanceChart')?.getContext('2d'); if (!ctx) return;
  if (rebalanceChartInstance) rebalanceChartInstance.destroy();
  const bt = {};
  investments.forEach(inv => { const t = inv.qty * inv.currentPrice; bt[inv.type] = (bt[inv.type] || 0) + t; });
  rebalanceChartInstance = new Chart(ctx, { type: 'doughnut', data: { labels: Object.keys(bt), datasets: [{ data: Object.values(bt), backgroundColor: ['#a855f7', '#c084fc', '#8b5cf6', '#34d399', '#fbbf24', '#f43f5e'] }] }, options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#a78bfa' } } } } });
}

// --- PARTILHA ---
async function handleShareInvite(e) {
  e.preventDefault();
  const email = document.getElementById('share-email').value.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return notify('E-mail inválido.', 'error');
  const { error } = await _supabase.from('shared_accounts').insert([{ owner_id: currentUser.id, shared_with_email: email }]);
  if (error) return handleSupabaseError(error, 'Erro');
  notify('Convite enviado!', 'success'); e.target.reset(); loadShares();
}
async function loadShares() {
  if (!currentUser) return;
  const c = document.getElementById('shares-list-container'); if (!c) return;
  const { data, error } = await _supabase.from('shared_accounts').select('*').eq('owner_id', currentUser.id);
  if (error) return;
  c.innerHTML = data.length > 0 ? `<p style="font-size:14px;color:var(--text-muted);">Partilhado com: <strong>${data.map(d => escapeHtml(d.shared_with_email)).join(', ')}</strong></p>` : '<p style="font-size:14px;color:var(--text-muted);">Nenhum compartilhamento ativo.</p>';
}

// --- OPEN FINANCE ---
window.sincronizarContaBancaria = async function() {
  const btn = document.getElementById('btn-open-finance');
  if (typeof PluggyConnect === 'undefined') return notify('⚠️ Widget Pluggy não carregou.', 'error');
  if (btn) { btn.disabled = true; btn.innerText = '🏦 A preparar...'; }
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    const r = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-connect-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    if (!data.connectToken) throw new Error('Sem token');
    const pc = new PluggyConnect({
      connectToken: data.connectToken, includeSandbox: true,
      onSuccess: async (itemData) => { notify('✅ Banco conectado!', 'success'); await importViaPluggy(itemData.item.id); },
      onError: (e) => { console.error(e); notify('⚠️ Erro na conexão.', 'error'); },
      onClose: () => { if (btn) { btn.disabled = false; btn.innerText = '🏦 Open Finance'; } }
    });
    pc.init();
  } catch (e) { console.error(e); notify('⚠️ Open Finance indisponível.', 'error'); }
  finally { if (btn) { btn.disabled = false; btn.innerText = '🏦 Open Finance'; } }
};
async function importViaPluggy(itemId) {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    const r = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }, body: JSON.stringify({ itemId }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    notify(`🏦 ${data.imported} importada(s)!`, 'success');
    await loadTransactionsCloud(); await loadWallets();
  } catch (e) { console.error(e); notify('⚠️ Erro ao importar.', 'error'); }
}

// --- OCR ---
window.lerNotaFiscalViaIA = async function(file) {
  if (!file) return;
  const so = document.getElementById('status-ocr'); if (so) so.innerText = '🤖 IA a ler...';
  try {
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('Falha')); r.readAsDataURL(file); });
    const { data: { session } } = await _supabase.auth.getSession();
    const r = await fetch(AI_FUNCTION_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }, body: JSON.stringify({ action: 'ocr', mediaType: file.type || 'image/jpeg', imageBase64: b64 }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    if (data.descricao) document.getElementById('trans-desc').value = data.descricao;
    if (data.valor) document.getElementById('trans-val').value = data.valor;
    if (data.data) document.getElementById('trans-date').value = data.data;
    document.getElementById('trans-type').value = 'Despesa';
    if (so) so.innerText = '✅ Dados extraídos!';
    notify('Nota lida!', 'success');
  } catch (e) { console.error(e); if (so) so.innerText = '⚠️ Não foi possível ler.'; notify('⚠️ IA indisponível.', 'error'); }
};

// --- EXPORT ---
window.exportarExcel = function() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  if (typeof XLSX === 'undefined') return notify('Excel não carregou.', 'error');
  const d = lastFilteredItems.map(t => ({ Data: t.date, Descrição: t.desc, Categoria: t.cat, Tipo: t.type, Valor: t.val, Moeda: t.currency || 'BRL' }));
  const ws = XLSX.utils.json_to_sheet(d), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lançamentos');
  XLSX.writeFile(wb, 'Relatorio_FluxoPro.xlsx');
  notify('Excel gerado!', 'success');
};
function exportCSV() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  let csv = 'Data,Descricao,Categoria,Tipo,Valor\n';
  lastFilteredItems.forEach(t => { csv += `${t.date},"${String(t.desc).replace(/"/g, '""')}","${String(t.cat).replace(/"/g, '""')}",${t.type},${t.val}\n`; });
  const b = new Blob([csv], { type: 'text/csv;charset=utf-8;' }), u = URL.createObjectURL(b);
  const a = document.createElement('a'); a.href = u; a.download = 'extrato_fluxopro.csv'; a.click(); URL.revokeObjectURL(u);
  notify('CSV exportado!', 'success');
}
function exportPDF() {
  if (lastFilteredItems.length === 0) return notify('Sem dados.', 'error');
  if (typeof window.jspdf === 'undefined') return notify('PDF não carregou.', 'error');
  const { jsPDF } = window.jspdf; const doc = new jsPDF();
  doc.setFillColor(15, 11, 28); doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(16); doc.setFont('helvetica', 'bold');
  doc.text('⚡ FluxoPro Enterprise', 14, 18);
  doc.setFontSize(9); doc.setFont('helvetica', 'normal');
  doc.text('Relatório Financeiro', 14, 24);
  doc.text(`Gerado: ${new Date().toLocaleDateString('pt-PT')}`, 150, 24);
  const rows = lastFilteredItems.map(t => [t.date, t.desc, t.cat, t.type, `R$ ${t.val.toFixed(2)}`]);
  if (typeof doc.autoTable === 'function') doc.autoTable({ head: [['Data', 'Descrição', 'Categoria', 'Tipo', 'Valor']], body: rows, startY: 38, theme: 'striped', headStyles: { fillColor: [168, 85, 247], textColor: 255, fontStyle: 'bold' }, alternateRowStyles: { fillColor: [248, 250, 252] } });
  doc.save('extrato_fluxopro_executivo.pdf');
  notify('PDF gerado!', 'success');
}

// --- BACKUP / RESTORE ---
window.exportBackupJSON = function() {
  if (!currentUser) return notify('Sem sessão.', 'error');
  const backup = { exportedAt: new Date().toISOString(), version: '1.0', user: { email: currentUser.email, name: currentUser.name }, transactions, bills, categories, accounts, goals, investments, shares };
  const b = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), u = URL.createObjectURL(b);
  const a = document.createElement('a'); a.href = u; a.download = `fluxopro_backup_${localDateISO()}.json`; a.click(); URL.revokeObjectURL(u);
  notify('💾 Backup JSON exportado!', 'success');
};
function initBackupRestore() {
  const e = document.getElementById('btn-backup-export'), i = document.getElementById('btn-backup-import'), f = document.getElementById('backup-file-input');
  if (e) e.addEventListener('click', exportBackupJSON);
  if (i && f) { i.addEventListener('click', () => f.click()); f.addEventListener('change', ev => { if (ev.target.files.length > 0) handleBackupRestore(ev.target.files[0]); }); }
}
async function handleBackupRestore(file) {
  if (!currentUser) return notify('Sem sessão.', 'error');
  try {
    const t = await file.text(), data = JSON.parse(t);
    if (!data.transactions) return notify('Backup inválido.', 'error');
    showModal('Restaurar Backup', `Restaurar ${data.transactions.length} transação(ões) e outros dados? Isto irá ADICIONAR ao perfil atual.`, async () => {
      let count = 0;
      if (data.transactions?.length) {
        const rows = data.transactions.map(t => ({ user_id: currentUser.id, description: t.desc || t.description, amount: t.val || t.amount, type: t.type, category: t.cat || t.category, date: t.date, tags: t.tags || '', is_recurring: !!t.isRecurring, currency: t.currency || 'BRL' }));
        const { error } = await _supabase.from('transactions').insert(rows);
        if (!error) count += rows.length;
      }
      if (data.bills?.length) { const rows = data.bills.map(b => ({ user_id: currentUser.id, description: b.desc || b.description, amount: b.val || b.amount, due_date: b.dueDate || b.due_date, status: b.status || 'Pendente', is_recurring: !!b.isRecurring })); await _supabase.from('bills').insert(rows); }
      if (data.categories?.length) { const ex = new Set(categories.map(c => c.name.toLowerCase())); const rows = data.categories.filter(c => !ex.has((c.name || '').toLowerCase())).map(c => ({ user_id: currentUser.id, name: c.name, limit_val: c.limit || 0 })); if (rows.length) await _supabase.from('categories').insert(rows); }
      if (data.goals?.length) { const rows = data.goals.map(g => ({ user_id: currentUser.id, name: g.name, target: g.target, saved: g.saved || 0, deadline: g.deadline, start_date: g.startDate })); await _supabase.from('goals').insert(rows); }
      if (data.investments?.length) { const rows = data.investments.map(i => ({ user_id: currentUser.id, name: i.name, type: i.type, quantity: i.qty || i.quantity, avg_price: i.avgPrice || i.avg_price, current_price: i.currentPrice || i.current_price })); await _supabase.from('investments').insert(rows); }
      notify(`✅ Backup restaurado! ${count} transação(ões).`, 'success');
      await startSystem();
    });
  } catch (err) { notify('Erro ao ler backup: ' + err.message, 'error'); }
}

// --- IMPORT ---
function initImport() {
  const bi = document.getElementById('btn-import-file'), fi = document.getElementById('import-file-input'), df = document.getElementById('import-defaults'), bc = document.getElementById('btn-import-confirm');
  if (bi && fi) { bi.addEventListener('click', () => fi.click()); fi.addEventListener('change', e => { if (e.target.files.length > 0) { if (df) df.style.display = 'grid'; } }); }
  if (bc) bc.addEventListener('click', () => { handleImportFile(); if (df) df.style.display = 'none'; });
}
async function handleImportFile() {
  if (!currentUser) return notify('Sessão inválida.', 'error');
  const fi = document.getElementById('import-file-input'), aid = document.getElementById('import-default-account')?.value || null, dc = document.getElementById('import-default-cat')?.value || 'Geral';
  if (!fi?.files?.length) return notify('Selecione um ficheiro.', 'error');
  const file = fi.files[0];
  Papa.parse(file, {
    header: false, skipEmptyLines: true,
    complete: async function(res) {
      const news = []; let si = 0;
      const fr = res.data[0]; if (fr && isNaN(parseFloat(String(fr[2] || '').replace(',', '.')))) si = 1;
      for (let i = si; i < res.data.length; i++) {
        const row = res.data[i];
        if (row.length >= 3 && row[0] && row[1] && row[2]) {
          const val = parseFloat(String(row[2]).replace(',', '.'));
          if (!isNaN(val) && val !== 0) news.push({ user_id: currentUser.id, description: String(row[1]).trim(), amount: Math.abs(val), type: val < 0 ? 'Despesa' : 'Receita', category: dc, date: String(row[0]).trim(), account_id: aid });
        }
      }
      if (news.length === 0) return notify('Nenhuma transação válida.', 'error');
      const { error } = await _supabase.from('transactions').insert(news);
      if (error) return handleSupabaseError(error, 'Erro');
      notify(`✅ ${news.length} importada(s)!`, 'success');
      fi.value = ''; await loadTransactionsCloud(); loadWallets();
    },
    error: function(err) { notify('Erro ao ler ficheiro: ' + err.message, 'error'); }
  });
}

// --- FILTROS DATA ---
function initDateRangeFilter() {
  const s = document.getElementById('filter-date-start'), e = document.getElementById('filter-date-end'), c = document.getElementById('btn-clear-dates');
  if (s) s.addEventListener('change', renderData);
  if (e) e.addEventListener('change', renderData);
  if (c) c.addEventListener('click', () => { if (s) s.value = ''; if (e) e.value = ''; renderData(); });
}

// --- ONLINE ---
function initOnlineIndicator() {
  const b = document.getElementById('offline-banner'); if (!b) return;
  function u() { b.style.display = navigator.onLine ? 'none' : 'block'; }
  window.addEventListener('online', () => { u(); notify('✅ Ligação restaurada', 'success'); });
  window.addEventListener('offline', () => { u(); notify('⚠️ Sem internet', 'error'); });
  u();
}

// --- MFA ---
async function renderMfaStatus() {
  const c = document.getElementById('mfa-setup-container'), t = document.getElementById('mfa-status-text');
  if (!c || !t) return;
  const { data, error } = await _supabase.auth.mfa.listFactors();
  if (error) return;
  const tf = data.totp?.find(f => f.status === 'verified');
  if (tf) { t.innerText = 'Estado: 2FA Ativo'; c.innerHTML = `<button onclick="disableMfa('${tf.id}')" class="btn-del">Desativar 2FA</button>`; }
  else { t.innerText = 'Estado: 2FA Inativo'; c.innerHTML = `<button onclick="startMfaSetup()" class="btn-primary">Configurar 2FA</button>`; }
}
window.startMfaSetup = async function() {
  const { data, error } = await _supabase.auth.mfa.enroll({ factorType: 'totp' });
  if (error) return notify('Erro 2FA: ' + error.message, 'error');
  pendingMfaFactorId = data.id;
  const c = document.getElementById('mfa-setup-container');
  c.innerHTML = `<p>Leia o QR Code com Google Authenticator:</p><div style="margin:10px 0;"><img src="${data.totp.qr_code}" alt="QR" style="max-width:200px;"></div><div class="input-group"><label>Código:</label><input type="text" id="mfa-setup-code" placeholder="000000" maxlength="6"></div><button onclick="confirmMfaSetup()" class="btn-primary">Ativar 2FA</button>`;
};
window.confirmMfaSetup = async function() {
  const code = document.getElementById('mfa-setup-code').value.trim();
  const { data: ch, error: ec } = await _supabase.auth.mfa.challenge({ factorId: pendingMfaFactorId });
  if (ec) return notify('Erro: ' + ec.message, 'error');
  const { error: ev } = await _supabase.auth.mfa.verify({ factorId: pendingMfaFactorId, challengeId: ch.id, code });
  if (ev) return notify('Código inválido.', 'error');
  notify('2FA ativado!', 'success'); renderMfaStatus();
};
window.disableMfa = async function(fid) {
  showModal('Desativar 2FA', 'Confirma?', async () => {
    const { error } = await _supabase.auth.mfa.unenroll({ factorId: fid });
    if (error) return notify('Erro: ' + error.message, 'error');
    notify('2FA desativado.'); renderMfaStatus();
  });
};

// --- SUPORTE ---
window.enviarMensagemSuporte = function(e) {
  e.preventDefault();
  notify('Mensagem enviada! Entraremos em contacto.', 'success');
  e.target.reset();
};
```[cite: 5]

---

### 2. `index.html`

```html
<!DOCTYPE html>
<html lang="pt-PT">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>FluxoPro Enterprise - Gestão Financeira Inteligente</title>
  <link rel="stylesheet" href="style.css">
  <link rel="manifest" href="manifest.json">
  <meta name="theme-color" content="#a855f7">
  <link rel="icon" href="icons/icon-192.png">
  <link rel="apple-touch-icon" href="icons/icon-192.png">
  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2" defer></script>
  <script src="https://cdn.jsdelivr.net/npm/chart.js" defer></script>
  <script src="https://cdn.jsdelivr.net/npm/papaparse@5.4.1/papaparse.min.js" defer></script>
  <script src="https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js" defer></script>
  <script src="https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js" defer></script>
  <script src="https://cdn.sheetjs.com/xlsx-latest/package/dist/xlsx.full.min.js" defer></script>
  <script src="https://cdn.pluggy.ai/pluggy-connect/latest/pluggy-connect.js" defer></script>
  <script src="script.js" defer></script>
</head>
<body>

  <div id="toast-container"></div>

  <!-- BANNER OFFLINE -->
  <div id="offline-banner" style="display: none;">⚠️ Sem ligação à internet — a mostrar dados em cache</div>

  <!-- MODAL DE CONFIRMAÇÃO -->
  <div id="custom-modal" class="modal-overlay" style="display: none;">
    <div class="modal-card">
      <h3 id="modal-title">Confirmação</h3>
      <p id="modal-message">Tem certeza que deseja realizar esta ação?</p>
      <div class="modal-actions">
        <button id="modal-btn-cancel" class="btn-secondary">Cancelar</button>
        <button id="modal-btn-confirm" class="btn-del-confirm">Confirmar</button>
      </div>
    </div>
  </div>

  <!-- MODAL DE COMPROVATIVOS -->
  <div id="receipt-modal" class="modal-overlay" style="display: none; z-index: 100000;">
    <div class="modal-card" style="max-width: 800px; width: 90%; max-height: 90vh; display: flex; flex-direction: column;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
        <h3>Comprovativo da Operação</h3>
        <button type="button" class="btn-secondary" onclick="closeReceiptModal()" style="padding: 5px 12px;">✕ Fechar</button>
      </div>
      <div id="receipt-preview-body" style="flex: 1; overflow: auto; text-align: center; display: flex; justify-content: center; align-items: center; min-height: 300px; background: rgba(0,0,0,0.2); border-radius: 8px; padding: 10px;"></div>
    </div>
  </div>

  <!-- MODAL SÉRIE -->
  <div id="series-modal" class="modal-overlay" style="display: none;">
    <div class="modal-card series-modal-card">
      <h3>Editar Série Recorrente</h3>
      <p>Isto altera todos os lançamentos recorrentes futuros com a mesma descrição, categoria e tipo.</p>
      <div class="form-grid">
        <input type="text" id="series-new-desc" placeholder="Nova descrição">
        <input type="number" step="0.01" id="series-new-val" placeholder="Novo valor (R$)">
      </div>
      <div class="modal-actions">
        <button type="button" id="series-btn-cancel" class="btn-secondary">Cancelar</button>
        <button type="button" id="series-btn-confirm" class="btn-del-confirm" style="background: #f59e0b;">Aplicar à Série</button>
      </div>
    </div>
  </div>

  <!-- PALETA DE COMANDOS -->
  <div id="command-palette" class="modal-overlay" style="display: none; z-index: 200000; align-items: flex-start; padding-top: 80px;">
    <div class="modal-card" style="max-width: 620px; width: 90%; padding: 0; text-align: left; overflow: hidden;">
      <div style="padding: 16px; border-bottom: 1px solid var(--border-color);">
        <input type="text" id="cmd-input" placeholder="Pesquisar secções, lançamentos, ações..." style="width: 100%; padding: 12px 14px; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 10px; color: var(--text-main); font-size: 15px; outline: none;">
      </div>
      <div id="cmd-results" style="max-height: 420px; overflow-y: auto; padding: 8px;"></div>
      <div style="padding: 10px 16px; border-top: 1px solid var(--border-color); font-size: 11px; color: var(--text-muted); text-align: center;">
        ↑↓ navegar · Enter selecionar · Esc fechar
      </div>
    </div>
  </div>

  <!-- CALCULADORA RÁPIDA -->
  <div id="calc-modal" class="modal-overlay" style="display: none; z-index: 150000; align-items: flex-start; padding-top: 100px;">
    <div class="modal-card" style="max-width: 340px; text-align: left;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <h3 style="margin-bottom: 0;">🧮 Calculadora Rápida</h3>
        <button onclick="closeQuickCalculator()" class="btn-secondary" style="padding: 4px 10px;">✕</button>
      </div>
      <input type="text" id="calc-display" readonly value="0" style="width: 100%; padding: 14px; font-size: 22px; text-align: right; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 10px; color: var(--text-main); font-weight: 800; margin-bottom: 12px;">
      <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;" id="calc-keys"></div>
    </div>
  </div>

  <!-- NOTAS RÁPIDAS -->
  <div id="notes-modal" class="modal-overlay" style="display: none; z-index: 150000; align-items: flex-start; padding-top: 80px;">
    <div class="modal-card" style="max-width: 520px; text-align: left;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <h3 style="margin-bottom: 0;">📝 Notas Rápidas</h3>
        <button onclick="closeNotesPanel()" class="btn-secondary" style="padding: 4px 10px;">✕</button>
      </div>
      <div class="form-grid" style="margin-bottom: 12px; grid-template-columns: 1fr;">
        <input type="text" id="note-title" placeholder="Título da nota">
      </div>
      <textarea id="note-content" placeholder="Escreva a sua nota..." rows="4" style="width: 100%; background: var(--bg-primary); border: 1px solid var(--border-color); color: var(--text-main); padding: 10px; border-radius: 10px; font-family: inherit; margin-bottom: 12px;"></textarea>
      <button onclick="saveNote()" class="btn-add" style="width: 100%;">Salvar Nota</button>
      <div id="notes-list" style="margin-top: 16px; max-height: 280px; overflow-y: auto;"></div>
    </div>
  </div>

  <!-- LANDING PAGE -->
  <div id="landing-screen" class="landing-root">
    <nav class="landing-nav">
      <div class="brand-logo" style="margin-bottom: 0; font-size: 24px;">⚡ FluxoPro <span style="font-size: 12px; color: var(--accent-purple); font-weight: 500;">ENTERPRISE</span></div>
      <div class="landing-nav-actions">
        <button type="button" class="btn-secondary" onclick="showAuth('login')">Entrar</button>
        <button type="button" class="btn-primary" style="width: auto;" onclick="showAuth('register')">Criar Conta</button>
      </div>
    </nav>

    <section class="landing-hero">
      <div class="landing-hero-content">
        <span class="landing-eyebrow">✦ PLATAFORMA FINANCEIRA DE ALTO PADRÃO</span>
        <h1 class="landing-title">
          O controlo financeiro definitivo para o seu <span class="landing-gradient">negócio e património</span>.
        </h1>
        <p class="landing-subtitle">
          Sincronize contas bancárias via Open Finance, processe recibos com Inteligência Artificial e antecipe decisões com relatórios executivos de nível corporativo — tudo num só lugar, seguro e privado.
        </p>
        <div class="landing-cta">
          <button type="button" class="btn-primary landing-cta-primary" onclick="showAuth('register')">
            Começar gratuitamente →
          </button>
          <button type="button" class="btn-secondary landing-cta-secondary" onclick="showAuth('login')">
            Já tenho conta
          </button>
        </div>
        <div class="landing-trust">
          <div class="trust-item"><strong>🔐</strong> Encriptação AES-256</div>
          <div class="trust-item"><strong>⚡</strong> Sincronização em tempo real</div>
          <div class="trust-item"><strong>🤖</strong> IA financeira integrada</div>
          <div class="trust-item"><strong>🇵🇹</strong> Suporte em português</div>
        </div>
      </div>

      <div class="landing-hero-visual">
        <div class="hero-card hero-card-1">
          <div class="hero-card-label">Balanço Geral</div>
          <div class="hero-card-value success">R$ 14.280,00</div>
          <div class="hero-card-trend">▲ +12.4% este mês</div>
        </div>
        <div class="hero-card hero-card-2">
          <div class="hero-card-label">Projeção 12 meses</div>
          <div class="hero-card-value purple">R$ 48.960,00</div>
          <div class="hero-card-trend">📈 Tendência positiva</div>
        </div>
        <div class="hero-card hero-card-3">
          <div class="hero-card-label">Orçamento mensal</div>
          <div class="hero-card-value warning">68%</div>
          <div class="hero-progress"><div class="hero-progress-fill" style="width: 68%;"></div></div>
        </div>
      </div>
    </section>

    <section class="landing-features">
      <div class="landing-section-header">
        <span class="landing-eyebrow-small">FUNCIONALIDADES</span>
        <h2>Tudo o que precisa para gerir o seu dinheiro com rigor</h2>
      </div>
      <div class="landing-features-grid">
        <div class="landing-feature">
          <div class="landing-feature-icon">📊</div>
          <h3>Painel Financeiro Completo</h3>
          <p>Receitas, despesas e balanço em tempo real com gráficos interativos e projeção de fluxo de caixa.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">🏦</div>
          <h3>Open Finance (Pluggy)</h3>
          <p>Ligue as suas contas bancárias com segurança e importe transações automaticamente.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">🤖</div>
          <h3>IA Financeira</h3>
          <p>Leitura automática de recibos, insights inteligentes e sugestões para poupar mais.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">🎯</div>
          <h3>Planeamento de Metas</h3>
          <p>Defina objetivos, veja quanto precisa de guardar por mês e acompanhe o progresso.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">📈</div>
          <h3>Investimentos</h3>
          <p>Acompanhe a sua carteira, rentabilidade e alocação por tipo de ativo.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">📅</div>
          <h3>Contas a Pagar</h3>
          <p>Agende as suas obrigações, receba alertas e pague com 1 clique.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">🔐</div>
          <h3>Segurança de nível bancário</h3>
          <p>Encriptação AES-256, 2FA nativo e RLS no Supabase — os seus dados só pertencem a você.</p>
        </div>
        <div class="landing-feature">
          <div class="landing-feature-icon">📤</div>
          <h3>Exportações executivas</h3>
          <p>CSV, PDF, Excel e HTML — relatórios profissionais prontos para partilhar.</p>
        </div>
      </div>
    </section>

    <section class="landing-steps">
      <div class="landing-section-header">
        <span class="landing-eyebrow-small">COMO FUNCIONA</span>
        <h2>Três passos para dominar o seu património</h2>
      </div>
      <div class="landing-steps-grid">
        <div class="landing-step">
          <div class="landing-step-number">01</div>
          <h3>Crie a sua conta</h3>
          <p>Registo em 30 segundos. Sem cartão de crédito. Sem compromissos.</p>
        </div>
        <div class="landing-step">
          <div class="landing-step-number">02</div>
          <h3>Sincronize ou adicione</h3>
          <p>Ligue os seus bancos via Open Finance ou insira os primeiros lançamentos manualmente.</p>
        </div>
        <div class="landing-step">
          <div class="landing-step-number">03</div>
          <h3>Decida com confiança</h3>
          <p>Consulte relatórios, projeções e insights para tomar decisões financeiras informadas.</p>
        </div>
      </div>
    </section>

    <section class="landing-security">
      <div class="landing-security-content">
        <span class="landing-eyebrow-small">SEGURANÇA</span>
        <h2>Os seus dados financeiros protegidos com o mais alto rigor</h2>
        <ul class="landing-security-list">
          <li>🔐 Encriptação AES-256 em repouso e em trânsito</li>
          <li>🛡️ Row Level Security (RLS) — cada utilizador só acede aos seus próprios dados</li>
          <li>🔑 Autenticação em Duas Etapas (2FA) com TOTP nativo</li>
          <li>🚫 Sem venda de dados. Sem publicidade. Sem rastreio.</li>
          <li>🇪🇺 Infraestrutura alojada em datacenters seguros</li>
        </ul>
      </div>
    </section>

    <section class="landing-cta-final">
      <h2>Pronto para transformar a sua gestão financeira?</h2>
      <p>Crie a sua conta agora e comece a usar o FluxoPro Enterprise em menos de um minuto.</p>
      <button type="button" class="btn-primary landing-cta-primary" onclick="showAuth('register')">
        Criar conta gratuita →
      </button>
    </section>

    <footer class="landing-footer">
      <div class="brand-logo" style="margin-bottom: 0; font-size: 22px;">⚡ FluxoPro Enterprise</div>
      <p style="font-size: 13px; color: var(--text-muted); max-width: 500px; margin: 12px auto;">A solução definitiva de inteligência financeira e gestão patrimonial de alto padrão.</p>
      <div class="landing-footer-bottom">© 2026 FluxoPro Enterprise. Todos os direitos reservados.</div>
    </footer>
  </div>

  <!-- ECRÃ DE AUTENTICAÇÃO -->
  <div id="auth-screen" class="auth-wrapper" style="display: none;">
    <div class="auth-box" id="login-box">
      <div class="brand-logo">⚡ FluxoPro</div>
      <h2>Aceda à sua Conta</h2>
      <p>Gestão financeira segura e inteligente</p>
      <form id="form-login">
        <div class="input-group"><label>E-mail Corporativo ou Pessoal</label><input type="email" id="login-email" required placeholder="seu@email.com"></div>
        <div class="input-group"><label>Palavra-passe</label><input type="password" id="login-password" required placeholder="••••••••"></div>
        <div class="forgot-password-link"><a href="#" id="go-to-forgot">Esqueci-me da palavra-passe</a></div>
        <button type="submit" class="btn-primary">Entrar na Plataforma</button>
      </form>
      <div class="divider"><span>ou continue com</span></div>
      <button type="button" id="btn-google-login" class="btn-google">
        <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
        Entrar com o Google
      </button>
      <div class="switch-auth">Primeira vez por cá? <a href="#" id="go-to-register">Criar conta segura</a></div>
    </div>

    <div class="auth-box" id="register-box" style="display: none;">
      <div class="brand-logo">⚡ FluxoPro</div>
      <h2>Criar Conta Profissional</h2>
      <p>Configure o seu acesso seguro à plataforma</p>
      <form id="form-register">
        <div class="input-group"><label>Nome Completo</label><input type="text" id="reg-name" required placeholder="Ex: João Silva"></div>
        <div class="input-group"><label>E-mail</label><input type="email" id="reg-email" required placeholder="seu@email.com"></div>
        <div class="input-group"><label>NIF ou Documento</label><input type="text" id="reg-doc" required placeholder="000.000.000" maxlength="18"></div>
        <div class="input-group"><label>Telefone / WhatsApp</label><input type="tel" id="reg-phone" required placeholder="912345678" maxlength="15"></div>
        <div class="input-group"><label>Perfil de Utilização</label><select id="reg-profile" class="select-styled"><option value="Pessoal">Pessoa Singular (Uso Pessoal)</option><option value="Empresarial">Pessoa Coletiva (Empresa / Empresário)</option></select></div>
        <div class="input-group"><label>Palavra-passe de Acesso</label><input type="password" id="reg-password" required placeholder="••••••••" minlength="8"></div>
        <button type="submit" class="btn-primary">Finalizar Registo Seguro</button>
      </form>
      <div class="switch-auth">Já possui conta? <a href="#" id="go-to-login">Iniciar Sessão</a></div>
    </div>

    <div class="auth-box" id="forgot-box" style="display: none;">
      <div class="brand-logo">⚡ FluxoPro</div>
      <h2>Recuperar Palavra-passe</h2>
      <p>Introduza o seu e-mail registado para receber o link de redefinição.</p>
      <form id="form-forgot">
        <div class="input-group"><label>E-mail Registado</label><input type="email" id="forgot-email" required placeholder="seu@email.com"></div>
        <button type="submit" class="btn-primary">Enviar Link por E-mail</button>
      </form>
      <div class="switch-auth"><a href="#" id="go-to-login-from-forgot">Voltar ao Início de Sessão</a></div>
    </div>

    <div class="auth-box" id="mfa-verify-box" style="display: none;">
      <div class="brand-logo">⚡ FluxoPro</div>
      <h2>Verificação em Duas Etapas</h2>
      <p>Introduza o código de 6 dígitos da sua aplicação autenticadora.</p>
      <form id="form-mfa-verify">
        <div class="input-group"><label>Código</label><input type="text" id="mfa-code-input" required placeholder="000000" maxlength="6" inputmode="numeric"></div>
        <button type="submit" class="btn-primary">Verificar e Entrar</button>
      </form>
    </div>

    <div class="auth-box" id="reset-password-box" style="display: none;">
      <div class="brand-logo">⚡ FluxoPro</div>
      <h2>Criar Nova Palavra-passe</h2>
      <p>Introduza a sua nova palavra-passe de acesso.</p>
      <form id="form-reset-password">
        <div class="input-group"><label>Nova Palavra-passe</label><input type="password" id="new-password" required placeholder="••••••••" minlength="8"></div>
        <button type="submit" class="btn-primary">Atualizar Palavra-passe</button>
      </form>
    </div>
  </div>

  <!-- APLICAÇÃO PRINCIPAL -->
  <div id="app-screen" class="app-container" style="display: none;">
    <aside class="sidebar">
      <div>
        <div class="sidebar-brand">⚡ FluxoPro</div>
        <nav class="sidebar-nav">
          <a href="#" class="nav-item active" id="nav-dash">Painel</a>
          <a href="#" class="nav-item" id="nav-bills">Contas a Pagar</a>
          <a href="#" class="nav-item" id="nav-categories">Categorias</a>
          <a href="#" class="nav-item" id="nav-goals">Planeamento</a>
          <a href="#" class="nav-item" id="nav-investments">Investimentos</a>
          <a href="#" class="nav-item" id="nav-simulator">Simulador Patrimonial</a>
          <a href="#" class="nav-item" id="nav-accounts">Contas & Carteiras</a>
          <a href="#" class="nav-item" id="nav-profile">O Meu Perfil</a>
          <a href="#" class="nav-item" id="nav-support">Suporte VIP</a>
        </nav>
      </div>
      <div>
        <button class="btn-theme" id="btn-theme">🌓 Alternar Tema</button>
        <button class="btn-logout" id="btn-logout">Terminar Sessão</button>
      </div>
    </aside>

    <main class="main-content">

      <!-- PAINEL -->
      <div id="section-dashboard" class="page-section">
        <header class="header-bar">
          <div>
            <h1>Painel Financeiro</h1>
            <p class="subtitle">Bem-vindo(a), <strong id="user-display-name">Utilizador</strong> <small style="opacity: 0.6;">(N = novo lançamento · Ctrl+K = pesquisa global)</small></p>
          </div>
          <div class="month-filter-box">
            <button onclick="openCommandPalette()" class="btn-secondary" title="Pesquisa Global">🔎</button>
            <button onclick="requestPushNotificationPermission()" class="btn-secondary" id="btn-push-notify" title="Notificações">🔔</button>
            <button onclick="toggleStealthMode()" class="btn-secondary" id="btn-stealth" title="Modo Privado">👁️</button>
            <button onclick="toggleCompactMode()" class="btn-secondary" id="btn-compact" title="Modo Compacto">📏</button>
            <button onclick="toggleFocusMode()" class="btn-secondary" id="btn-focus" title="Modo Foco">🎯</button>
            <button onclick="openQuickCalculator()" class="btn-secondary" title="Calculadora">🧮</button>
            <button onclick="openNotesPanel()" class="btn-secondary" title="Notas">📝</button>
            <button onclick="sincronizarContaBancaria()" class="btn-primary" style="background: #a855f7; font-size: 0.85rem; padding: 8px 12px;" id="btn-open-finance">🏦 Open Finance</button>
            <label for="month-picker">📅</label>
            <input type="month" id="month-picker" class="month-input">
            <label for="dash-account-filter">💼</label>
            <select id="dash-account-filter" class="month-input"><option value="">Todas as contas</option></select>
            <button id="btn-clear-month" class="btn-secondary">Ver Tudo</button>
          </div>
        </header>

        <div id="painel-insights" class="panel-card" style="margin-bottom: 20px;">
          <em>A IA está a analisar os seus dados para gerar insights...</em>
          <button id="btn-refresh-insights" class="insights-refresh-btn" onclick="updateAiInsights(true)">🔄 Atualizar com IA</button>
          <button class="insights-refresh-btn" onclick="showAuditLog()" style="margin-left: 6px; background: rgba(59,130,246,0.15); border-color: #3b82f6;">📋 Histórico</button>
        </div>

        <div id="smart-alerts-box" style="display: none; margin-bottom: 20px;"></div>

        <section class="cards-grid">
          <div class="card receita"><h3>Total Receitas</h3><div class="value" id="val-receita">R$ 0,00</div></div>
          <div class="card despesa"><h3>Total Despesas</h3><div class="value" id="val-despesa">R$ 0,00</div></div>
          <div class="card saldo"><h3>Balanço Geral</h3><div class="value" id="val-saldo">R$ 0,00</div></div>
        </section>

        <section class="panel-card" style="margin-bottom: 24px;">
          <h2>🔮 Projeção de Fluxo de Caixa Futuro</h2>
          <p class="subtitle" style="margin-bottom: 16px;">Estimativa automática com base nas suas contas agendadas e recorrências.</p>
          <div class="simulator-results-grid">
            <div class="simulator-result-card"><span>Próximos 30 Dias</span><h4 id="forecast-30d" style="color: #a855f7;">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Próximos 60 Dias</span><h4 id="forecast-60d" style="color: #3b82f6;">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Próximos 90 Dias</span><h4 id="forecast-90d" style="color: #10b981;">R$ 0,00</h4></div>
          </div>
        </section>

        <section class="panel-card" style="margin-bottom: 24px;">
          <h2>💰 Projeção Patrimonial (12 meses)</h2>
          <p class="subtitle" style="margin-bottom: 16px;">Estimativa baseada na média líquida dos últimos 3 meses.</p>
          <div class="simulator-results-grid">
            <div class="simulator-result-card"><span>Em 3 meses</span><h4 id="wealth-3m" style="color: #3b82f6;">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Em 6 meses</span><h4 id="wealth-6m" style="color: #a855f7;">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Em 12 meses</span><h4 id="wealth-12m" style="color: #10b981;">R$ 0,00</h4></div>
          </div>
          <canvas id="wealthChart" style="max-height: 260px;"></canvas>
        </section>

        <section class="budget-section" id="budget-card-container">
          <div class="budget-header">
            <h3>🎯 Teto de Limite Financeiro Mensal</h3>
            <div><span>Limite: R$ </span><input type="number" id="budget-limit" value="5000" class="input-budget"></div>
          </div>
          <div class="progress-bar-bg"><div class="progress-bar-fill" id="budget-progress"></div></div>
          <div class="budget-status-row">
            <span id="budget-alert-badge" class="badge-alert hidden">⚠️ Limite Crítico!</span>
            <div class="budget-text" id="budget-text">0% do limite utilizado</div>
          </div>
        </section>

        <section class="panel-card" id="section-new-trans-card">
          <h2 id="form-title">Novo Lançamento Financeiro</h2>
          <div style="margin-bottom: 15px; padding: 12px; background: rgba(168, 85, 247, 0.05); border-radius: 12px; border: 1px dashed var(--border-color);">
            <p id="status-ocr" style="color: var(--accent-purple); font-weight: bold; margin-bottom: 5px; font-size: 14px;"></p>
            <label for="leitor-nota" style="display:block; margin-bottom:5px; font-size: 14px; font-weight:600;">📷 Ler Fatura/Recibo (IA):</label>
            <input type="file" id="leitor-nota" accept="image/*" onchange="lerNotaFiscalViaIA(this.files[0])" style="font-size: 12px;">
          </div>
          <form id="form-transaction">
            <input type="hidden" id="trans-id">
            <div class="form-grid">
              <input type="text" id="trans-desc" placeholder="Descrição da Operação" required>
              <input type="number" step="0.01" id="trans-val" placeholder="Valor (R$)" required min="0.01">
              <select id="moeda" required>
                <option value="BRL">Real (BRL)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="EUR">Euro (EUR)</option>
              </select>
              <select id="trans-type">
                <option value="Receita">Entrada (+)</option>
                <option value="Despesa">Saída (-)</option>
              </select>
              <select id="trans-cat"></select>
              <select id="trans-account"></select>
              <input type="date" id="trans-date" required>
              <input type="text" id="trans-tags" placeholder="Etiquetas (ex: trabalho, urgente)">
              <div class="input-group" style="grid-column: span 2;">
                <label for="comprovante" style="font-size: 0.85rem; color: var(--text-muted);">📎 Anexar Comprovativo (Opcional):</label>
                <input type="file" id="comprovante" accept="image/*, .pdf">
              </div>
            </div>
            <div class="form-options">
              <label class="checkbox-label"><input type="checkbox" id="trans-recurring"> 🔄 Despesa/Receita Recorrente (Mensal)</label>
            </div>
            <button type="submit" class="btn-add">Confirmar Lançamento</button>
          </form>
        </section>

        <section class="charts-grid">
          <div class="panel-card"><h2>Balanço Entradas vs Saídas</h2><canvas id="barChart"></canvas></div>
          <div class="panel-card"><h2>Análise por Categoria</h2><canvas id="doughnutChart"></canvas></div>
        </section>

        <section class="charts-grid">
          <div class="panel-card"><h2>📊 Comparação Mês Anterior vs Atual</h2><canvas id="compareChart"></canvas></div>
          <div class="panel-card"><h2>📈 Evolução de Gastos (12 meses)</h2><canvas id="annualChart"></canvas></div>
        </section>

        <section class="panel-card">
          <h2>📅 Gastos por Dia da Semana</h2>
          <canvas id="graficoSemanal"></canvas>
        </section>

        <section class="panel-card">
          <div class="table-header">
            <h2>Histórico de Operações</h2>
            <div class="export-actions">
              <button class="btn-export" id="btn-export">📥 CSV</button>
              <button class="btn-export btn-pdf" id="btn-print-pdf">📄 PDF</button>
              <button class="btn-export" id="btn-export-excel" onclick="exportarExcel()" style="background: #10b981; color: white; border: none;">📊 Excel</button>
              <button class="btn-export" id="btn-export-html" onclick="exportHTMLReport()" style="background: #6366f1; color: white; border: none;">🌐 HTML</button>
            </div>
          </div>
          <div class="table-controls">
            <input type="text" id="search-input" placeholder="🔍 Pesquisar por descrição ou etiqueta... (Ctrl + K)">
            <select id="filter-type">
              <option value="Todos">Todos os Tipos</option>
              <option value="Receita">Apenas Entradas</option>
              <option value="Despesa">Apenas Saídas</option>
            </select>
            <div class="date-range-filter">
              <input type="date" id="filter-date-start" title="Data Início">
              <span>→</span>
              <input type="date" id="filter-date-end" title="Data Fim">
              <button id="btn-clear-dates" class="btn-secondary" title="Limpar datas">✕</button>
            </div>
            <button class="btn-export" id="btn-import-file" style="background: #3b82f6; color: white; border: none;">📤 Importar CSV/OFX</button>
            <button class="btn-export" id="btn-backup-export" style="background: #10b981; color: white; border: none;">💾 Backup JSON</button>
            <button class="btn-export" id="btn-backup-import" style="background: #f59e0b; color: white; border: none;">📂 Restaurar</button>
          </div>
          <input type="file" id="import-file-input" accept=".csv,.ofx" style="display: none;">
          <input type="file" id="backup-file-input" accept=".json" style="display: none;">
          <div id="import-defaults" style="display: none; margin-bottom: 16px; gap: 12px;" class="form-grid">
            <select id="import-default-cat" title="Categoria padrão"></select>
            <select id="import-default-account" title="Conta padrão"></select>
            <button id="btn-import-confirm" class="btn-add" style="padding: 10px 20px;">Confirmar Importação</button>
          </div>

          <!-- BULK ACTIONS -->
          <div id="bulk-actions-bar">
            <strong style="color: var(--accent-purple); font-size: 13px;">✅ <span id="bulk-count">0</span> selecionada(s)</strong>
            <select id="bulk-category" style="padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border-color); background: var(--bg-primary); color: var(--text-main); font-size: 12px;">
              <option value="">Alterar categoria para...</option>
            </select>
            <button class="btn-secondary" onclick="bulkApplyCategory()" style="padding: 6px 12px; font-size: 12px;">Aplicar</button>
            <button class="btn-secondary" onclick="bulkDelete()" style="padding: 6px 12px; font-size: 12px; background: rgba(244,63,94,0.15); color: #f43f5e; border-color: #f43f5e;">🗑️ Excluir</button>
            <button class="btn-secondary" onclick="clearBulkSelection()" style="padding: 6px 12px; font-size: 12px;">✕ Limpar</button>
          </div>

          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th style="width: 32px;"><input type="checkbox" id="select-all-tx" onchange="toggleSelectAll(this)"></th>
                  <th>Data</th><th>Descrição</th><th>Categoria</th><th>Tipo</th><th>Valor</th><th>Ações</th>
                </tr>
              </thead>
              <tbody id="table-body"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- CONTAS A PAGAR -->
      <div id="section-bills" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>Contas a Pagar & Vencimentos</h1><p class="subtitle">Gerencie as suas obrigações financeiras futuras</p></div>
        </header>
        <section class="panel-card">
          <h2>Agendar Nova Conta</h2>
          <form id="form-bill">
            <div class="form-grid">
              <input type="text" id="bill-desc" placeholder="Nome da Conta (ex: Renda)" required>
              <input type="number" step="0.01" id="bill-val" placeholder="Valor (R$)" required min="0.01">
              <input type="date" id="bill-duedate" required>
              <select id="bill-account"></select>
              <label class="checkbox-label" style="grid-column: span 2;"><input type="checkbox" id="bill-recurring"> 🔄 Conta Recorrente (Mensal)</label>
            </div>
            <button type="submit" class="btn-add">Agendar Conta</button>
          </form>
        </section>
        <section class="panel-card">
          <h2>As Suas Contas Agendadas</h2>
          <div class="table-responsive">
            <table>
              <thead><tr><th>Vencimento</th><th>Descrição</th><th>Valor</th><th>Estado</th><th>Ações</th></tr></thead>
              <tbody id="bills-table-body"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- CATEGORIAS -->
      <div id="section-categories" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>Gestor de Categorias & Metas</h1><p class="subtitle">Crie categorias personalizadas e defina limites por área</p></div>
        </header>
        <section class="panel-card">
          <h2>Adicionar Nova Categoria</h2>
          <form id="form-add-category">
            <div class="form-grid">
              <input type="text" id="cat-name-input" placeholder="Nome da Categoria" required>
              <input type="number" step="0.01" id="cat-limit-input" placeholder="Meta de Gastos R$">
              <button type="submit" class="btn-add">Criar Categoria</button>
            </div>
          </form>
        </section>
        <section class="panel-card">
          <h2>As Suas Categorias</h2>
          <div id="categories-list-container" class="cards-grid"></div>
        </section>
      </div>

      <!-- PLANEAMENTO -->
      <div id="section-goals" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>🎯 Planeamento de Metas</h1><p class="subtitle">Defina objetivos e acompanhe o progresso de poupança</p></div>
        </header>
        <section class="panel-card">
          <h2>Criar Planeamento</h2>
          <form id="form-goal">
            <div class="form-grid">
              <input type="text" id="goal-name" placeholder="Nome da Meta" required>
              <input type="number" step="0.01" id="goal-target" placeholder="Valor Desejado (R$)" required min="0.01">
              <input type="number" step="0.01" id="goal-saved-initial" placeholder="Valor Já Guardado (R$)" min="0">
              <input type="date" id="goal-start-date">
              <input type="date" id="goal-deadline" placeholder="Data Limite">
            </div>
            <div id="goal-planning-preview" class="goal-planning-box" style="display: none;"></div>
            <button type="submit" class="btn-add">Criar Meta</button>
          </form>
        </section>
        <section class="panel-card">
          <h2>Resumo de Planeamento</h2>
          <div id="planning-summary-box" class="goal-planning-box">A carregar...</div>
        </section>
        <section class="panel-card">
          <h2>O Seu Progresso</h2>
          <div id="goals-list-container" class="cards-grid"></div>
        </section>
      </div>

      <!-- INVESTIMENTOS -->
      <div id="section-investments" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>📈 Investimentos & Rebalanceamento</h1><p class="subtitle">Acompanhe ativos e consulte a alocação da sua carteira</p></div>
        </header>
        <section class="cards-grid">
          <div class="card"><h3>Total Investido</h3><div class="value" id="val-investido">R$ 0,00</div></div>
          <div class="card"><h3>Valor Atual</h3><div class="value" id="val-atual-investimentos">R$ 0,00</div></div>
          <div class="card"><h3>Rentabilidade</h3><div class="value" id="val-rentabilidade">0%</div></div>
        </section>
        <section class="panel-card">
          <h2>Gráfico de Alocação Atual da Carteira</h2>
          <canvas id="rebalanceChart"></canvas>
        </section>
        <section class="panel-card">
          <h2>Novo Ativo</h2>
          <form id="form-investment">
            <div class="form-grid">
              <input type="text" id="inv-name" placeholder="Nome do Ativo" required>
              <select id="inv-type">
                <option value="Ação">Ação</option>
                <option value="FII">Fundo Imobiliário</option>
                <option value="Renda Fixa">Renda Fixa</option>
                <option value="Tesouro">Tesouro Direto</option>
                <option value="Cripto">Criptomoeda</option>
              </select>
              <input type="number" step="0.00000001" id="inv-qty" placeholder="Quantidade" required min="0.00000001">
              <input type="number" step="0.01" id="inv-avg-price" placeholder="Preço Médio (R$)" required min="0.01">
              <input type="number" step="0.01" id="inv-current-price" placeholder="Preço Atual (R$)" required min="0.01">
            </div>
            <button type="submit" class="btn-add">Adicionar Ativo</button>
          </form>
        </section>
        <section class="panel-card">
          <h2>A Sua Carteira</h2>
          <div class="table-responsive">
            <table>
              <thead><tr><th>Ativo</th><th>Tipo</th><th>Qtd.</th><th>Preço Médio</th><th>Preço Atual</th><th>Valor Atual</th><th>Rentabilidade</th><th>Ações</th></tr></thead>
              <tbody id="investments-table-body"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- SIMULADOR -->
      <div id="section-simulator" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>Simulador de Juros Compostos</h1><p class="subtitle">Projete o crescimento de longo prazo do seu património</p></div>
        </header>
        <section class="panel-card">
          <form id="form-simulator" onsubmit="event.preventDefault(); calcularJurosCompostos();">
            <div class="form-grid">
              <input type="number" step="0.01" id="sim-initial" value="10000" required min="0">
              <input type="number" step="0.01" id="sim-monthly" value="1000" required min="0">
              <input type="number" step="0.1" id="sim-rate" value="10.5" required min="0">
              <input type="number" id="sim-years" value="10" required min="1" max="60">
            </div>
            <button type="submit" class="btn-add" style="margin-top: 15px;">Calcular Projeção</button>
          </form>
          <div class="simulator-results-grid">
            <div class="simulator-result-card"><span>Total Acumulado</span><h4 id="sim-res-total">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Total Investido</span><h4 id="sim-res-invested">R$ 0,00</h4></div>
            <div class="simulator-result-card"><span>Juros</span><h4 id="sim-res-interest" style="color: #10b981;">R$ 0,00</h4></div>
          </div>
        </section>
        <section class="panel-card"><canvas id="simulatorChart"></canvas></section>
      </div>

      <!-- CONTAS & CARTEIRAS -->
      <div id="section-accounts" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>💼 Contas & Carteiras</h1><p class="subtitle">Gerencie o saldo de instituições bancárias e carteiras virtuais</p></div>
        </header>
        <section class="panel-card">
          <h2>Nova Conta</h2>
          <form id="form-account">
            <div class="form-grid">
              <input type="text" id="account-name" placeholder="Nome da Conta" required>
              <input type="number" step="0.01" id="account-initial" placeholder="Saldo Inicial (R$)" value="0">
            </div>
            <button type="submit" class="btn-add">Criar Conta</button>
          </form>
        </section>
        <section class="panel-card">
          <h2>As Suas Contas</h2>
          <div id="accounts-list-container" class="cards-grid"></div>
        </section>
        <section class="panel-card">
          <h2>👥 Partilha de Conta com Outro Utilizador</h2>
          <form id="form-share-invite">
            <div class="form-grid">
              <input type="email" id="share-email" placeholder="E-mail do utilizador convidado" required>
              <button type="submit" class="btn-add">Enviar Convite</button>
            </div>
          </form>
          <div id="shares-list-container" style="margin-top: 16px;"></div>
        </section>
      </div>

      <!-- PERFIL -->
      <div id="section-profile" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>Configurações do Perfil</h1><p class="subtitle">Gerencie e atualize os seus dados de registo</p></div>
        </header>
        <section class="panel-card max-w-2xl">
          <h2>Dados da Sua Conta</h2>
          <form id="form-update-profile">
            <div class="form-grid-profile">
              <div class="input-group"><label>Nome Completo</label><input type="text" id="edit-name" required></div>
              <div class="input-group"><label>E-mail</label><input type="email" id="edit-email" disabled style="opacity: 0.6;"></div>
              <div class="input-group"><label>Documento / NIF</label><input type="text" id="edit-doc" required maxlength="18"></div>
              <div class="input-group"><label>Telefone</label><input type="tel" id="edit-phone" required maxlength="15"></div>
            </div>
            <button type="submit" class="btn-primary">Atualizar Dados</button>
          </form>
        </section>
        <section class="panel-card max-w-2xl">
          <h2>🔐 Verificação em Duas Etapas (2FA)</h2>
          <p id="mfa-status-text" class="subtitle">A verificar estado...</p>
          <div id="mfa-setup-container" style="margin-top: 16px;"></div>
        </section>
      </div>

      <!-- SUPORTE -->
      <div id="section-support" class="page-section" style="display: none;">
        <header class="header-bar">
          <div><h1>Central de Atendimento & Suporte VIP</h1><p class="subtitle">Precisa de ajuda? A nossa equipa de especialistas está ao dispor</p></div>
        </header>
        <div class="cards-grid">
          <div class="card" style="padding: 30px; text-align: center;">
            <div style="font-size: 36px; margin-bottom: 12px;">💬</div>
            <h3 style="margin-bottom: 8px;">Atendimento via WhatsApp</h3>
            <p style="color: var(--text-muted); font-size: 14px; margin-bottom: 20px;">Tire dúvidas rápidas diretamente com o nosso suporte técnico.</p>
            <a href="https://wa.me/5511999999999?text=Olá!%20Preciso%20de%20ajuda%20no%20FluxoPro." target="_blank" class="btn-primary" style="display: inline-block; text-align: center; text-decoration: none; background: #25d366; color: #fff; font-weight: 600;">Conversar no WhatsApp</a>
          </div>
          <div class="card" style="padding: 30px; text-align: center;">
            <div style="font-size: 36px; margin-bottom: 12px;">✉️</div>
            <h3 style="margin-bottom: 8px;">Suporte por E-mail</h3>
            <p style="color: var(--text-muted); font-size: 14px; margin-bottom: 20px;">Envie relatórios, dúvidas detalhadas ou sugestões para a nossa equipa.</p>
            <a href="mailto:suporte@fluxopro.com?subject=Suporte%20FluxoPro%20-%20Dúvida&body=Olá,%20preciso%20de%20suporte..." class="btn-primary" style="display: inline-block; text-align: center; text-decoration: none; background: #475569; color: #fff; font-weight: 600;">Enviar E-mail</a>
          </div>
        </div>
        <section class="panel-card" style="margin-top: 30px;">
          <h2>📩 Enviar Mensagem Direta</h2>
          <form id="form-support-msg" onsubmit="enviarMensagemSuporte(event)">
            <div class="form-grid">
              <input type="text" id="sup-name" placeholder="O seu nome" required>
              <input type="email" id="sup-email" placeholder="O seu e-mail de contacto" required>
              <textarea id="sup-message" placeholder="Escreva a sua mensagem..." rows="4" style="grid-column: span 2; background: var(--bg-secondary); border: 1px solid var(--border-color); color: var(--text-main); padding: 12px; border-radius: 8px;" required></textarea>
            </div>
            <button type="submit" class="btn-add" style="margin-top: 15px;">Enviar Mensagem</button>
          </form>
        </section>
      </div>

    </main>
  </div>

</body>
</html>
```[cite: 6, 7]

Precisa de fazer alguma alteração nestes códigos ou enviar o `style.css` / `manifest.json`?