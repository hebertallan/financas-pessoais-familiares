import './styles.css';
import { configReady, supabase } from './lib/supabase.js';

document.title = 'Finanças — pessoal, Casinha e investimentos';

const app = document.querySelector('#app');
const state = { session: null, workspace: null, units: [], transactions: [], splits: [], categories: [], page: 'dashboard', view: 'personal', unitCode: '', month: '', editingCategory: null, importDraft: null, reviewLimit: 50, importBatches: [], importSourceRows: [], provisions: [], passwordRecovery: false, menuOpen: false };
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateFmt = new Intl.DateTimeFormat('pt-BR');
const escapeHtml = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formatDate = value => value ? dateFmt.format(new Date(value + 'T12:00:00')) : '—';
const labelView = { personal: 'Pessoal', casinha: 'Casinha', investments: 'Investimentos', informational: 'Pessoal' };
const viewIcons = { personal: '◉', casinha: '⌂', investments: '⌁', informational: '◎' };

function showMessage(text, kind='info') {
  const node = document.querySelector('#notice');
  if (!node) return;
  node.textContent = text;
  node.className = 'notice ' + kind;
}
function renderConfigError() {
  app.innerHTML = '<main class="center-screen"><section class="login-card"><div class="brand-mark">F</div><h1>Falta conectar o banco</h1><p>Crie o arquivo <code>.env.local</code> a partir do <code>.env.example</code> e informe a URL do Supabase e a chave pública do projeto.</p><p class="muted">Não use aqui a senha do banco nem uma chave service_role.</p></section></main>';
}
function renderLogin(message='') {
  app.innerHTML = '<main class="center-screen"><section class="login-card"><div class="brand-mark">F</div><p class="eyebrow">FINANÇAS PESSOAIS E FAMILIARES</p><h1>Entre no seu espaço</h1><p class="muted">Acesso protegido pela sua conta do Supabase.</p><div id="notice" class="notice">' + escapeHtml(message) + '</div><form id="login-form"><label>E-mail<input name="email" type="email" autocomplete="username" required value="' + escapeHtml(import.meta.env.VITE_LOGIN_EMAIL || '') + '"></label><label>Senha<input name="password" type="password" autocomplete="current-password" required></label><button class="button primary wide" type="submit">Entrar</button></form><button id="reset-password" class="text-button">Esqueci minha senha</button></section></main>';
  document.querySelector('#login-form')?.addEventListener('submit', signIn);
}
function renderPasswordRecovery(message='') {
  app.innerHTML = '<main class="center-screen"><section class="login-card"><div class="brand-mark">F</div><p class="eyebrow">FINANÇAS PESSOAIS E FAMILIARES</p><h1>Crie uma nova senha</h1><p class="muted">Escolha uma senha com pelo menos 8 caracteres.</p><div id="notice" class="notice">' + escapeHtml(message) + '</div><form id="password-recovery-form"><label>Nova senha<input name="password" type="password" autocomplete="new-password" minlength="8" required></label><label>Confirme a nova senha<input name="password_confirmation" type="password" autocomplete="new-password" minlength="8" required></label><button class="button primary wide" type="submit">Salvar nova senha</button></form></section></main>';
}
async function signIn(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Entrando…';
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
    if (error) {
      button.disabled = false; button.textContent = 'Entrar';
      showMessage('Não foi possível entrar. Confira o e-mail e a senha.', 'error');
    }
  } catch {
    button.disabled = false; button.textContent = 'Entrar';
    showMessage('Não consegui conectar ao Supabase. Confira sua conexão e tente novamente.', 'error');
  }
}
async function saveRecoveredPassword(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const password = String(form.get('password') || '');
  const confirmation = String(form.get('password_confirmation') || '');
  if (password.length < 8) return showMessage('A senha precisa ter pelo menos 8 caracteres.', 'error');
  if (password !== confirmation) return showMessage('As senhas não são iguais.', 'error');
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Salvando…';
  const { error } = await supabase.auth.updateUser({ password });
  if (error) { button.disabled = false; button.textContent = 'Salvar nova senha'; showMessage(error.message || 'Não foi possível atualizar a senha.', 'error'); return; }
  state.passwordRecovery = false;
  await startSession(state.session);
  showMessage('Senha atualizada. Você já está conectado.', 'success');
}

async function loadAll(buildQuery) {
  const rows = [];
  for (let from=0; ; from+=1000) {
    const { data, error } = await buildQuery().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}
async function loadTransactions(workspaceId) {
  const columns = 'id,financial_unit_id,source_row_id,occurred_on,description,amount,direction,movement_kind,status';
  try {
    return await loadAll(() => supabase.from('financial_transactions').select(columns + ',payment_origin').eq('workspace_id', workspaceId).order('occurred_on', { ascending: false }));
  } catch {
    // Banco ainda sem a coluna payment_origin: histórico entra sem origem.
    return loadAll(() => supabase.from('financial_transactions').select(columns).eq('workspace_id', workspaceId).order('occurred_on', { ascending: false }));
  }
}
async function loadProvisions(workspaceId) {
  try {
    const { data, error } = await supabase.from('recurring_provisions')
      .select('id,financial_unit_id,financial_category_id,description,expected_amount,direction,due_day,payment_origin,is_active,starts_on,ends_on')
      .eq('workspace_id', workspaceId).eq('is_active', true).order('due_day', { ascending: true, nullsFirst: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}
async function loadData() {
  const { data: workspace, error: workspaceError } = await supabase.from('financial_workspaces').select('id,name').limit(1).maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) throw new Error('Sua conta ainda não tem acesso a um espaço financeiro.');
  state.workspace = workspace;
  const [units, transactions, splits, categories, batches, sourceRows] = await Promise.all([
    supabase.from('financial_units').select('id,code,name,reporting_view').eq('workspace_id', workspace.id).order('name'),
    loadTransactions(workspace.id),
    loadAll(() => supabase.from('transaction_splits').select('transaction_id,financial_category_id,amount').eq('workspace_id', workspace.id)),
    supabase.from('financial_categories').select('id,name,parent_category_id,reporting_view,nature,is_essential,is_active').eq('workspace_id', workspace.id).order('name'),
    supabase.from('import_batches').select('id,original_filename,source_name,storage_object_path,period_start,period_end,status,imported_at,metadata').eq('workspace_id', workspace.id).order('imported_at',{ascending:false}),
    loadAll(() => supabase.from('import_source_rows').select('id,import_batch_id,row_number').eq('workspace_id', workspace.id))
  ]);
  for (const result of [units, categories, batches]) if (result.error) throw result.error;
  state.units = units.data || [];
  state.transactions = transactions;
  state.splits = splits;
  state.categories = categories.data || [];
  state.importBatches = batches.data || [];
  state.importSourceRows = sourceRows;
  state.provisions = await loadProvisions(workspace.id);
  const latest = state.transactions[0]?.occurred_on;
  state.month ||= latest ? latest.slice(0,7) : new Date().toISOString().slice(0,7);
  if (!state.unitCode && state.view === 'casinha') state.unitCode = state.units.find(u => u.code === 'casinha')?.code || '';
}
function unitFor(transaction) { return state.units.find(u => u.id === transaction.financial_unit_id); }
function categoryNames(transactionId) {
  const categories = new Map(state.categories.map(c => [c.id,c]));
  return state.splits.filter(s => s.transaction_id === transactionId).map(s => {
    const category = categories.get(s.financial_category_id);
    if (!category) return '';
    const parent = category.parent_category_id ? categories.get(category.parent_category_id) : null;
    return parent ? parent.name + ' › ' + category.name : category.name;
  }).filter(Boolean).join(', ') || 'Sem categoria';
}
function inSelectedView(t) {
  const unit = unitFor(t);
  if (!unit) return false;
  // Lançamentos da Daiane (unidade informational) contam como receita/despesa do Pessoal.
  const view = unit.reporting_view === 'informational' ? 'personal' : unit.reporting_view;
  if (view !== state.view) return false;
  return state.view !== 'casinha' || !state.unitCode || unit.code === state.unitCode;
}
function isOperational(t) {
  return t.status === 'confirmed' && !['reimbursement','transfer','informational','adjustment','business_withdrawal','investment_contribution','investment_withdrawal','investment_income'].includes(t.movement_kind);
}
function totalsFor(items, view = state.view) {
  if (view === 'investments') {
    return items.reduce((a,t) => {
      if (t.status !== 'confirmed') return a;
      if (t.movement_kind === 'investment_income') a.income += Number(t.amount);
      if (t.movement_kind === 'investment_contribution') a.expense += Number(t.amount);
      if (t.movement_kind === 'investment_withdrawal') a.withdrawals += Number(t.amount);
      return a;
    }, { income:0, expense:0, withdrawals:0 });
  }
  return items.reduce((a,t) => {
    if (t.status !== 'confirmed') return a;
    // Informativo (Daiane): salário é receita, itens dela são despesa da casa.
    if (t.movement_kind === 'informational') {
      if (t.direction === 'inflow') a.income += Number(t.amount);
      if (t.direction === 'outflow') a.expense += Number(t.amount);
      return a;
    }
    if (!isOperational(t)) return a;
    if (t.direction === 'inflow' && t.movement_kind === 'income') a.income += Number(t.amount);
    if (t.direction === 'outflow' && t.movement_kind === 'expense') a.expense += Number(t.amount);
    return a;
  }, { income:0, expense:0, withdrawals:0 });
}
function getPeriodItems(month) { return state.transactions.filter(t => t.occurred_on?.startsWith(month) && inSelectedView(t)); }
function itemsFor(view, periodPrefix) {
  return state.transactions.filter(t => {
    if (!t.occurred_on?.startsWith(periodPrefix)) return false;
    const unitView = unitFor(t)?.reporting_view;
    return unitView === view || (view === 'personal' && unitView === 'informational');
  });
}
function periodLabel(month) {
  if (!month) return '';
  return new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
}
function metricCards(totals) {
  if (state.view === 'investments') return [
    ['Rendimentos', totals.income, 'result'],
    ['Aportes', totals.expense, 'neutral'],
    ['Resgates', totals.withdrawals, 'neutral']
  ];
  return [
    ['Receitas', totals.income, 'income'],
    ['Despesas', totals.expense, 'expense'],
    ['Saldo do mês', totals.income - totals.expense, 'result']
  ];
}
function renderBars(view = state.view) {
  const start = new Date(state.month + '-01T12:00:00');
  const months = [];
  for (let i=5;i>=0;i--) {
    const d = new Date(start.getFullYear(), start.getMonth()-i, 1);
    const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
    const total = totalsFor(itemsFor(view, key), view);
    months.push({key, income:total.income, expense:total.expense, name:new Intl.DateTimeFormat('pt-BR',{month:'short'}).format(d)});
  }
  const max = Math.max(1, ...months.flatMap(m => [m.income,m.expense]));
  return '<div class="chart-bars">' + months.map(m => '<div class="chart-month"><div class="bar-pair"><span class="bar income-bar" style="height:' + Math.max(3,m.income/max*100) + '%" title="Receitas: ' + money.format(m.income) + '"></span><span class="bar expense-bar" style="height:' + Math.max(3,m.expense/max*100) + '%" title="Despesas: ' + money.format(m.expense) + '"></span></div><span>' + escapeHtml(m.name) + '</span></div>').join('') + '</div>';
}
function renderRows(items, limit=8) {
  const rows = items.slice(0,limit).map(t => {
    const unit = unitFor(t);
    const isIn = t.direction === 'inflow';
    const signed = (isIn ? '+' : t.direction === 'outflow' ? '−' : '') + money.format(Number(t.amount));
    return '<tr><td>' + formatDate(t.occurred_on) + '</td><td><strong>' + escapeHtml(t.description) + '</strong><small>' + escapeHtml(categoryNames(t.id)) + '</small></td><td>' + escapeHtml(unit?.reporting_view === 'informational' ? 'Pessoal' : unit?.name || '—') + '</td><td><span class="status ' + escapeHtml(t.status) + '">' + (t.status === 'confirmed' ? 'Confirmado' : t.status === 'pending' ? 'Pendente' : 'Fora do relatório') + '</span></td><td class="amount ' + (isIn ? 'positive' : '') + '">' + signed + '</td></tr>';
  }).join('');
  return rows || '<tr><td colspan="5" class="empty">Nenhum lançamento neste período.</td></tr>';
}
function modulePending() {
  return state.transactions.filter(t => {
    if (t.status !== 'pending') return false;
    const unitView = unitFor(t)?.reporting_view;
    return unitView === state.view || (state.view === 'personal' && unitView === 'informational');
  }).length;
}
function pageShell(content) {
  ensureDashboardStyles();
  const pending = modulePending();
  const moduleLabel = labelView[state.view] || 'Pessoal';
  const pageTitle = state.page === 'dashboard' ? moduleLabel : ({ transactions:'Lançamentos', review:'Revisão pendente', categories:'Categorias', import:'Importar extrato', 'new-transaction':'Novo lançamento' }[state.page] || 'Painel');
  const title = state.page === 'dashboard' ? pageTitle : pageTitle + ' · ' + moduleLabel;
  const moduleButton = view => '<button data-view="' + view + '" class="module-button ' + (state.view===view?'active':'') + '" aria-pressed="' + (state.view===view) + '">' + viewIcons[view] + '<span>' + labelView[view] + '</span></button>';
  const navButton = (page, icon, label, extra='') => '<button data-page="' + page + '" class="' + (state.page===page?'active':'') + ' ' + extra + '"><span>' + icon + '</span>' + label + '</button>';
  app.innerHTML = '<div class="app-shell' + (state.menuOpen ? ' menu-open' : '') + '">' +
    (state.menuOpen ? '<div class="menu-overlay" data-action="close-menu"></div>' : '') +
    '<aside class="sidebar"><a class="logo" href="#" data-page="dashboard"><span class="brand-mark small">F</span><span>Finanças<small>Pessoal e familiar</small></span></a>' +
    '<div class="nav-label">MÓDULOS</div><div class="module-switcher">' + moduleButton('personal') + moduleButton('casinha') + moduleButton('investments') + '</div>' +
    '<div class="nav-label">' + escapeHtml(moduleLabel.toUpperCase()) + '</div><nav>' +
    navButton('dashboard','▦','Painel') + navButton('transactions','⇄','Lançamentos') + navButton('categories','◫','Categorias') + navButton('import','⇧','Importar CSV') +
    '<button data-page="review" class="review-link ' + (state.page==='review'?'active':'') + '"><span>◷</span>Revisão' + (pending ? '<b>'+pending+'</b>' : '') + '</button></nav>' +
    '<div class="sidebar-bottom"><div class="user-chip"><span class="avatar">' + escapeHtml(state.session.user.email?.slice(0,1).toUpperCase() || 'H') + '</span><span>' + escapeHtml(state.session.user.email || '') + '</span></div><button id="sign-out" class="sign-out">Sair</button></div></aside>' +
    '<main class="main"><header class="topbar"><button id="menu-toggle" class="menu-toggle" aria-label="Abrir ou fechar menu" aria-expanded="' + state.menuOpen + '">☰</button><div><p class="eyebrow">' + escapeHtml(moduleLabel.toUpperCase()) + '</p><h1>' + escapeHtml(title) + '</h1></div><div class="topbar-actions"><label class="month-control">Período<input id="month" type="month" value="' + escapeHtml(state.month) + '"></label><button data-page="new-transaction" class="button primary">+ Novo lançamento</button></div></header><div id="notice" class="notice"></div>' + content + '</main></div>';
}
// Essencialidade padrao por nome de categoria (categorias do Minhas Economias
// entraram sem is_essential). Valor gravado na categoria sempre vence o mapa.
const ESSENTIAL_CATEGORIES = new Set([
  'moradia','aluguel','condominio','luz','gas','internet','celular','casa',
  'manutencao da casa','empregada domestica','lavanderia',
  'alimentacao','supermercado','mercado','feira','acougue','padaria',
  'transporte','combustivel','pedagio','estacionamento','metro/onibus','uber',
  'manutencao do carro','seguro do carro','ipva',
  'saude','plano de saude','farmacia','medico','dentista',
  'educacao','faculdade','fies','fies e unicesumar',
  'impostos e taxas','impostos','iof','tarifas bancarias',
  'consorcio','juros de emprestimo','trabalho','pet shop','mae',
  'despesas casinha','material / obra','material/obra','obra casinha'
]);
const ADJUSTABLE_CATEGORIES = new Set([
  'lazer','viagens','compras','assinaturas','tv por assinatura','restaurante',
  'bar/balada','cafe/lanches','almoco','guloseimas','passeios',
  'cinema/teatro/show','futebol','hobbies','academia',
  'roupas e calcados','acessorios','eletronicos','perfumaria',
  'salao de beleza','presentes','moveis e decoracao','utensilios domesticos',
  'livraria','lavagem do carro','multas de transito','anuidade cartao','doacoes'
]);
function normalizeCategoryName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
function essentialityFor(category, root) {
  const stored = category?.is_essential ?? root?.is_essential;
  if (stored === true || stored === false) return stored;
  for (const candidate of [category, root]) {
    const name = normalizeCategoryName(candidate?.name);
    if (ESSENTIAL_CATEGORIES.has(name)) return true;
    if (ADJUSTABLE_CATEGORIES.has(name)) return false;
  }
  return null;
}
function renderSpendingBreakdown(items) {
  const categories = new Map(state.categories.map(c => [c.id,c]));
  const grouped = new Map();
  const splitsByTransaction = new Map();
  for (const split of state.splits) {
    const list = splitsByTransaction.get(split.transaction_id) || [];
    list.push(split);
    splitsByTransaction.set(split.transaction_id,list);
  }
  let essential=0, adjustable=0, unclassified=0;
  for (const tx of items) {
    if (tx.status !== 'confirmed' || !['expense','informational'].includes(tx.movement_kind) || tx.direction !== 'outflow') continue;
    for (const split of splitsByTransaction.get(tx.id) || []) {
      const category = categories.get(split.financial_category_id);
      if (!category) continue;
      const root = category.parent_category_id ? categories.get(category.parent_category_id) : category;
      if (!root) continue;
      const value = Number(split.amount || 0);
      const item = grouped.get(root.id) || {name:root.name,total:0};
      item.total += value;
      grouped.set(root.id,item);
      const essentiality = essentialityFor(category, root);
      if (essentiality === true) essential += value;
      else if (essentiality === false) adjustable += value;
      else unclassified += value;
    }
  }
  const rows = [...grouped.values()].sort((a,b)=>b.total-a.total);
  const max = Math.max(1,...rows.map(x=>x.total));
  const rowHtml = rows.slice(0,6).map(x=>'<div class="spending-row"><div class="spending-label"><strong>'+escapeHtml(x.name)+'</strong><span>'+money.format(x.total)+'</span></div><div class="spending-track"><i style="width:'+Math.max(2,x.total/max*100)+'%"></i></div></div>').join('');
  return '<section class="panel spending-panel"><div class="panel-heading"><div><h2>Gastos por categoria</h2><p>Despesas confirmadas · '+escapeHtml(periodLabel(state.month))+'</p></div></div>'+(rowHtml?'<div class="spending-content"><div class="spending-list">'+rowHtml+'</div><div class="essentiality-summary">'+[['essential-dot','Essenciais',essential],['adjustable-dot','Redut\u00edveis',adjustable],['unclassified-dot','A classificar',unclassified]].filter(([, , value]) => value > 0).map(([dot,label,value]) => '<span><i class="'+dot+'"></i><b>'+label+'</b><strong>'+money.format(value)+'</strong></span>').join('')+'</div></div>':'<div class="empty">Ainda não há despesas confirmadas com categoria neste período.</div>')+'</section>';
}
// ---------- Painel financeiro ----------
// Estilos do painel ficam embutidos aqui porque o snapshot local não traz
// src/styles.css; assim o commit não sobrescreve o CSS real do repositório.
function ensureDashboardStyles() {
  if (document.querySelector('#dashboard-styles')) return;
  const style = document.createElement('style');
  style.id = 'dashboard-styles';
  style.textContent = `
    .dash-pending{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;border:1px solid #e5a13d;background:#fff7e8;border-radius:14px;padding:14px 18px;margin-bottom:18px}
    .dash-pending strong{font-size:1.05rem}
    .dash-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-bottom:18px}
    .dash-card{background:var(--surface,#fff);border:1px solid var(--border,#e6e6e6);border-radius:16px;padding:18px;box-shadow:0 1px 3px rgba(0,0,0,.05)}
    .dash-card h2{margin:0 0 2px;font-size:1.05rem}
    .dash-card .dash-sub{margin:0 0 14px;opacity:.65;font-size:.85rem;text-transform:capitalize}
    .dash-row{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-size:.95rem}
    .dash-row span{opacity:.75}
    .dash-row.total{border-top:1px solid var(--border,#e6e6e6);margin-top:8px;padding-top:10px;font-weight:700}
    .dash-row.year{font-size:.82rem;opacity:.75;border-top:1px dashed var(--border,#e6e6e6);margin-top:8px;padding-top:8px}
    .dash-compare{border-radius:14px;padding:14px 18px;margin-bottom:18px;background:var(--surface,#fff);border:1px solid var(--border,#e6e6e6);font-size:.98rem}
    .dash-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-bottom:18px}
    .dash-cols .panel{margin:0}
    .origin-row{margin:12px 0}
    .origin-label{display:flex;justify-content:space-between;gap:12px;font-size:.95rem;margin-bottom:5px}
    .origin-track{height:10px;border-radius:99px;background:rgba(0,0,0,.07);overflow:hidden}
    .origin-track i{display:block;height:100%;border-radius:99px;background:#3b82f6}
    .origin-row.card i{background:#8b5cf6}
    .origin-row.unknown i{background:#b6b6b6}
    .dash-note{font-size:.85rem;opacity:.7;margin-top:10px}
    .provision-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border,#eee)}
    .provision-row:last-child{border-bottom:none}
    .provision-main strong{display:block}
    .provision-main small{opacity:.65}
    .provision-side{display:flex;gap:10px;align-items:center}
    .provision-badge{font-size:.75rem;font-weight:700;border-radius:99px;padding:3px 10px;background:#eef2ff;color:#3730a3}
    .provision-badge.done{background:#e7f7ec;color:#166534}

    .dash-hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin-bottom:18px}
    .dash-hero .dash-card{padding:20px}
    .dash-hero .hero-main{background:linear-gradient(135deg,#14532d,#166534);color:#fff;border:none}
    .dash-hero .hero-main .dash-sub{opacity:.85}
    .dash-hero .hero-value{font-size:1.9rem;font-weight:800;letter-spacing:-.02em;line-height:1.1}
    .dash-hero .hero-label{font-size:.82rem;text-transform:uppercase;letter-spacing:.08em;opacity:.75;margin-bottom:6px}
    .dash-hero .hero-delta{font-size:.85rem;margin-top:8px;opacity:.9}
    .dash-pos{color:#15803d}.dash-neg{color:#dc2626}
    .hero-main .dash-pos,.hero-main .dash-neg{color:#fff}
    .matrix-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
    .matrix{border-collapse:separate;border-spacing:0;width:100%;min-width:760px;font-size:.88rem;font-variant-numeric:tabular-nums}
    .matrix th,.matrix td{padding:7px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border,#f0f0f0)}
    .matrix th:first-child,.matrix td:first-child{text-align:left;position:sticky;left:0;background:var(--surface,#fff);z-index:1;max-width:220px;overflow:hidden;text-overflow:ellipsis}
    .matrix thead th{font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;opacity:.7;border-bottom:2px solid var(--border,#e6e6e6)}
    .matrix .sel{background:rgba(22,101,52,.07);font-weight:700}
    .matrix thead th.sel{background:rgba(22,101,52,.12);opacity:1}
    .matrix tr.section td{font-weight:800;text-transform:uppercase;font-size:.75rem;letter-spacing:.08em;padding-top:16px;border-bottom:none}
    .matrix tr.section.in td{color:#15803d}
    .matrix tr.section.out td{color:#b45309}
    .matrix tr.total td{font-weight:700;border-top:2px solid var(--border,#e6e6e6)}
    .matrix tr.saldo td{font-weight:800;font-size:.98rem;background:rgba(22,101,52,.06);border-top:2px solid #166534;border-bottom:none}
    .matrix td.zero{opacity:.3}
    .module-switcher{display:grid;grid-template-columns:1fr;gap:6px;margin-bottom:14px}
    .module-button{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:11px 14px;border:1px solid var(--border,#e6e6e6);border-radius:12px;background:transparent;font:inherit;font-weight:600;cursor:pointer;color:inherit}
    .module-button.active{background:#14532d;color:#fff;border-color:#14532d}
    .menu-toggle{display:none;align-items:center;justify-content:center;width:42px;height:42px;border:1px solid var(--border,#e6e6e6);border-radius:12px;background:var(--surface,#fff);font-size:1.25rem;cursor:pointer;flex:none}
    .menu-overlay{display:none}
    @media (max-width:860px){
      .menu-toggle{display:inline-flex}
      .app-shell .sidebar{position:fixed;top:0;left:0;bottom:0;width:min(300px,86vw);z-index:60;transform:translateX(-105%);transition:transform .25s ease;overflow-y:auto;box-shadow:0 0 40px rgba(0,0,0,.25)}
      .app-shell.menu-open .sidebar{transform:translateX(0)}
      .app-shell.menu-open .menu-overlay{display:block;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:55}
      .app-shell .main{margin-left:0!important;width:100%}
    }
    @media (max-width:640px){.dash-grid,.dash-cols,.dash-hero{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);
}
function blockCard(title, subtitle, rows) {
  return '<article class="dash-card"><h2>' + escapeHtml(title) + '</h2><p class="dash-sub">' + escapeHtml(subtitle) + '</p>' +
    rows.map(([label, value, cls]) => '<div class="dash-row ' + (cls || '') + '"><span>' + escapeHtml(label) + '</span><strong>' + (typeof value === 'number' ? money.format(value) : escapeHtml(value)) + '</strong></div>').join('') + '</article>';
}
function monthKeys(month, count) {
  const start = new Date(month + '-01T12:00:00');
  const keys = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(start.getFullYear(), start.getMonth() - i, 1);
    keys.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
  }
  return keys;
}
function signedClass(value) { return value > 0 ? 'dash-pos' : value < 0 ? 'dash-neg' : ''; }
function renderHeroCards(month, year) {
  const personal = totalsFor(itemsFor('personal', month), 'personal');
  const saldo = personal.income - personal.expense;
  const keys = monthKeys(month, 2);
  const prev = totalsFor(itemsFor('personal', keys[0]), 'personal');
  const prevSaldo = prev.income - prev.expense;
  const casinha = totalsFor(itemsFor('casinha', month), 'casinha');
  const invest = totalsFor(itemsFor('investments', month), 'investments');
  const expenses = itemsFor('personal', month).filter(t => t.status === 'confirmed' && t.direction === 'outflow' && ['expense','informational'].includes(t.movement_kind));
  const card = expenses.filter(t => t.payment_origin === 'credit_card').reduce((a, t) => a + Number(t.amount), 0);
  const debit = expenses.filter(t => t.payment_origin === 'debit_pix').reduce((a, t) => a + Number(t.amount), 0);
  const delta = saldo - prevSaldo;
  const hero = (label, value, sub, cls, valueCls) =>
    '<article class="dash-card ' + (cls || '') + '"><div class="hero-label">' + escapeHtml(label) + '</div>' +
    '<div class="hero-value ' + (valueCls || '') + '">' + money.format(value) + '</div>' +
    '<div class="hero-delta">' + sub + '</div></article>';
  return '<section class="dash-hero">' +
    hero('Saldo do mês · Pessoal', saldo,
      escapeHtml(periodLabel(month)) + ' · ' + (delta >= 0 ? '▲ ' : '▼ ') + money.format(Math.abs(delta)) + ' vs. mês anterior (' + money.format(prevSaldo) + ')',
      'hero-main') +
    hero('Entradas', personal.income, 'Salário líquido e demais receitas', '', 'dash-pos') +
    hero('Saídas', personal.expense, 'Despesas confirmadas do mês', '', 'dash-neg') +
    hero('Cartão × débito/Pix', card, 'no cartão · ' + money.format(debit) + ' em débito/Pix') +
    hero('Casinha · resultado', casinha.income - casinha.expense,
      money.format(casinha.income) + ' de locações · ' + money.format(casinha.expense) + ' de despesas e obra', '', signedClass(casinha.income - casinha.expense)) +
    hero('Investimentos · CDB', invest.income - invest.expense + invest.withdrawals,
      'Aportes ' + money.format(invest.expense) + ' · rendimentos ' + money.format(invest.income) + ' · resgates ' + money.format(invest.withdrawals), '', signedClass(invest.income - invest.expense + invest.withdrawals)) +
    '</section>';
}
function renderCategoryMatrix(month, view = 'personal') {
  const keys = monthKeys(month, 6);
  const categories = new Map(state.categories.map(c => [c.id, c]));
  const splitsByTransaction = new Map();
  for (const split of state.splits) {
    const list = splitsByTransaction.get(split.transaction_id) || [];
    list.push(split);
    splitsByTransaction.set(split.transaction_id, list);
  }
  const incomeRows = new Map(), expenseRows = new Map();
  const totals = keys.map(() => ({ income: 0, expense: 0 }));
  for (const t of state.transactions) {
    if (t.status !== 'confirmed' || !['income','expense','informational','investment_contribution','investment_withdrawal','investment_income'].includes(t.movement_kind)) continue;
    const unitView = unitFor(t)?.reporting_view;
    if (unitView !== view && !(view === 'personal' && unitView === 'informational')) continue;
    const idx = keys.indexOf((t.occurred_on || '').slice(0, 7));
    if (idx < 0) continue;
    const isIn = t.direction === 'inflow';
    if (!isIn && t.direction !== 'outflow') continue;
    const rows = isIn ? incomeRows : expenseRows;
    const splits = splitsByTransaction.get(t.id) || [];
    if (!splits.length) {
      const item = rows.get('Sem categoria') || { name: 'Sem categoria', values: keys.map(() => 0), total: 0 };
      item.values[idx] += Number(t.amount); item.total += Number(t.amount); rows.set('Sem categoria', item);
    }
    for (const split of splits) {
      const category = categories.get(split.financial_category_id);
      const name = category ? category.name : 'Sem categoria';
      const item = rows.get(name) || { name, values: keys.map(() => 0), total: 0 };
      item.values[idx] += Number(split.amount || 0);
      item.total += Number(split.amount || 0);
      rows.set(name, item);
    }
    totals[idx][isIn ? 'income' : 'expense'] += Number(t.amount);
  }
  const monthName = key => new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(key + '-01T00:00:00Z')).replace('.', '');
  const cell = (value, idx) => '<td class="' + (idx === keys.length - 1 ? 'sel ' : '') + (value === 0 ? 'zero' : '') + '">' + (value === 0 ? '—' : money.format(value)) + '</td>';
  const section = (title, rows, cls) => {
    const sorted = [...rows.values()].sort((a, b) => b.total - a.total);
    if (!sorted.length) return '';
    return '<tr class="section ' + cls + '"><td>' + escapeHtml(title) + '</td>' + keys.map(() => '<td></td>').join('') + '</tr>' +
      sorted.map(item => '<tr><td title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</td>' + item.values.map(cell).join('') + '</tr>').join('');
  };
  const totalRow = (label, field, cls) =>
    '<tr class="' + cls + '"><td>' + escapeHtml(label) + '</td>' + totals.map((t, idx) => cell(t[field], idx)).join('') + '</tr>';
  const saldoRow = '<tr class="saldo"><td>Saldo do mês</td>' + totals.map((t, idx) =>
    '<td class="' + (idx === keys.length - 1 ? 'sel ' : '') + signedClass(t.income - t.expense) + '">' + money.format(t.income - t.expense) + '</td>').join('') + '</tr>';
  return '<section class="panel"><div class="panel-heading"><div><h2>Categoria × mês</h2><p>' + escapeHtml(labelView[view]) + ' · últimos 6 meses até ' + escapeHtml(periodLabel(month)) + '</p></div></div>' +
    '<div class="matrix-wrap"><table class="matrix"><thead><tr><th>Categoria</th>' +
    keys.map((key, idx) => '<th class="' + (idx === keys.length - 1 ? 'sel' : '') + '">' + escapeHtml(monthName(key)) + '/' + key.slice(2, 4) + '</th>').join('') +
    '</tr></thead><tbody>' +
    section('Entradas', incomeRows, 'in') + totalRow('Total de entradas', 'income', 'total') +
    section('Saídas', expenseRows, 'out') + totalRow('Total de saídas', 'expense', 'total') +
    saldoRow +
    '</tbody></table></div></section>';
}
function renderOriginPanel(month) {
  const expenses = itemsFor('personal', month).filter(t => t.status === 'confirmed' && t.direction === 'outflow' && ['expense','informational'].includes(t.movement_kind));
  const sums = { credit_card: 0, debit_pix: 0, other: 0, unknown: 0 };
  for (const t of expenses) sums[t.payment_origin && sums[t.payment_origin] !== undefined ? t.payment_origin : 'unknown'] += Number(t.amount);
  const total = Object.values(sums).reduce((a, b) => a + b, 0);
  const rows = [
    ['Cartão de crédito', sums.credit_card, 'card'],
    ['Débito / Pix', sums.debit_pix, ''],
    ['Outra origem', sums.other, ''],
    ['Sem origem (histórico)', sums.unknown, 'unknown']
  ].filter(([, value]) => value > 0);
  const pct = value => total > 0 ? Math.round(value / total * 100) + '%' : '0%';
  const body = total <= 0
    ? '<div class="empty">Sem despesas pessoais confirmadas neste mês.</div>'
    : rows.map(([label, value, cls]) => '<div class="origin-row ' + cls + '"><div class="origin-label"><span>' + escapeHtml(label) + '</span><strong>' + money.format(value) + ' · ' + pct(value) + '</strong></div><div class="origin-track"><i style="width:' + Math.max(2, value / total * 100) + '%"></i></div></div>').join('') +
      (sums.unknown === total
        ? '<p class="dash-note">Todo o gasto deste mês é histórico sem origem registrada. A divisão cartão × débito/Pix começa a valer a partir das próximas importações.</p>'
        : sums.unknown > 0
          ? '<p class="dash-note">Parte do mês ainda é histórico sem origem; os percentuais incluem esse valor no total.</p>'
          : '');
  return '<section class="panel"><div class="panel-heading"><div><h2>Cartão × débito/Pix</h2><p>Despesas pessoais confirmadas · ' + escapeHtml(periodLabel(month)) + '</p></div></div>' + body + '</section>';
}
function provisionLaunched(provision, month) {
  const expected = Number(provision.expected_amount);
  const categoryIds = new Set();
  if (provision.financial_category_id) {
    categoryIds.add(provision.financial_category_id);
    for (const c of state.categories) if (c.parent_category_id === provision.financial_category_id) categoryIds.add(c.id);
    const own = state.categories.find(c => c.id === provision.financial_category_id);
    if (own?.parent_category_id) categoryIds.add(own.parent_category_id);
  }
  const splitsByTransaction = new Map();
  for (const split of state.splits) {
    const list = splitsByTransaction.get(split.transaction_id) || [];
    list.push(split);
    splitsByTransaction.set(split.transaction_id, list);
  }
  return state.transactions.some(t => {
    if (t.status !== 'confirmed' || !t.occurred_on?.startsWith(month)) return false;
    if (t.financial_unit_id !== provision.financial_unit_id || t.direction !== provision.direction) return false;
    const amount = Number(t.amount);
    if (expected > 0 && (amount < expected * 0.8 || amount > expected * 1.2)) return false;
    if (!categoryIds.size) return t.description.toLowerCase().includes(provision.description.toLowerCase());
    return (splitsByTransaction.get(t.id) || []).some(s => categoryIds.has(s.financial_category_id));
  });
}
function renderProvisionsPanel(month, view = state.view) {
  const monthStart = month + '-01';
  const monthEnd = month + '-31';
  const provisions = (state.provisions || [])
    .filter(p => { const unitView = state.units.find(u => u.id === p.financial_unit_id)?.reporting_view; return unitView === view || (view === 'personal' && unitView === 'informational'); })
    .filter(p => (!p.starts_on || p.starts_on <= monthEnd) && (!p.ends_on || p.ends_on >= monthStart))
    .sort((a, b) => (a.due_day || 99) - (b.due_day || 99));
  const totalOut = provisions.filter(p => p.direction === 'outflow').reduce((a, p) => a + Number(p.expected_amount), 0);
  const totalIn = provisions.filter(p => p.direction === 'inflow').reduce((a, p) => a + Number(p.expected_amount), 0);
  const originLabel = { credit_card: 'cartão', debit_pix: 'débito/Pix', other: 'outra origem' };
  const rows = provisions.map(p => {
    const unit = state.units.find(u => u.id === p.financial_unit_id);
    const launched = provisionLaunched(p, month);
    const detail = [p.due_day ? 'dia ' + p.due_day : 'sem dia fixo', unit?.reporting_view === 'informational' ? 'Pessoal' : unit?.name, originLabel[p.payment_origin]].filter(Boolean).join(' · ');
    return '<div class="provision-row"><div class="provision-main"><strong>' + escapeHtml(p.description) + '</strong><small>' + escapeHtml(detail) + '</small></div>' +
      '<div class="provision-side"><strong>' + (p.direction === 'inflow' ? '+' : '−') + money.format(Number(p.expected_amount)) + '</strong>' +
      '<span class="provision-badge ' + (launched ? 'done' : '') + '">' + (launched ? 'Já lançado' : 'Previsto') + '</span></div></div>';
  }).join('');
  const totals = provisions.length
    ? '<p class="dash-note">Total previsto do mês: <strong>' + money.format(totalOut) + '</strong> em saídas' + (totalIn > 0 ? ' e <strong>' + money.format(totalIn) + '</strong> em entradas' : '') + '. Provisão é previsão ajustável: o valor real entra no lançamento.</p>'
    : '';
  return '<section class="panel"><div class="panel-heading"><div><h2>Provisões recorrentes</h2><p>O que o mês já sabe que tem para pagar · ' + escapeHtml(periodLabel(month)) + '</p></div></div>' +
    (rows || '<div class="empty">Nenhuma provisão recorrente cadastrada para ' + escapeHtml(labelView[view] || view) + ' ainda.</div>') + totals + '</section>';
}
function renderMonthComparison(month, year) {
  const currentMonth = Number(month.slice(5, 7));
  const previous = [];
  for (let m = 1; m < currentMonth; m++) {
    const key = year + '-' + String(m).padStart(2, '0');
    const expense = totalsFor(itemsFor('personal', key), 'personal').expense;
    if (expense > 0) previous.push(expense);
  }
  if (!previous.length) return '';
  const average = previous.reduce((a, b) => a + b, 0) / previous.length;
  const current = totalsFor(itemsFor('personal', month), 'personal').expense;
  if (average <= 0) return '';
  const diff = Math.round((current - average) / average * 100);
  const text = diff === 0
    ? 'Gasto pessoal de ' + periodLabel(month) + ' está em linha com a média de ' + money.format(average) + ' dos ' + previous.length + ' meses anteriores de ' + year + '.'
    : 'Gasto pessoal de ' + periodLabel(month) + ' está ' + Math.abs(diff) + '% ' + (diff > 0 ? 'acima' : 'abaixo') + ' da média de ' + money.format(average) + ' dos ' + previous.length + ' meses anteriores de ' + year + '.';
  return '<section class="dash-compare">' + escapeHtml(text) + '</section>';
}
function heroCard(label, value, sub, cls, valueCls) {
  return '<article class="dash-card ' + (cls || '') + '"><div class="hero-label">' + escapeHtml(label) + '</div>' +
    '<div class="hero-value ' + (valueCls || '') + '">' + money.format(value) + '</div>' +
    '<div class="hero-delta">' + sub + '</div></article>';
}
function pendingBanner() {
  const pending = modulePending();
  return pending ? '<section class="dash-pending"><div><strong>' + pending + (pending === 1 ? ' lançamento aguardando revisão' : ' lançamentos aguardando revisão') + '</strong><div class="dash-note">Classifique para os números do painel ficarem completos.</div></div><button data-page="review" class="button primary">Revisar agora</button></section>' : '';
}
function recentPanel(month, view) {
  const recent = itemsFor(view, month).filter(t => t.status === 'confirmed').slice(0, 8);
  return '<section class="panel table-panel"><div class="panel-heading"><div><h2>Últimos lançamentos</h2><p>' + escapeHtml(periodLabel(month)) + ' · ' + escapeHtml(labelView[view]) + '</p></div><button data-page="transactions" class="link-button">Ver todos →</button></div><div class="table-scroll"><table><thead><tr><th>Data</th><th>Descrição e categoria</th><th>Unidade</th><th>Situação</th><th class="right">Valor</th></tr></thead><tbody>' + renderRows(recent) + '</tbody></table></div></section>';
}
function categorySum(month, view, names) {
  const ids = new Set(state.categories.filter(c => c.reporting_view === view && names.includes(c.name)).map(c => c.id));
  const txIds = new Set(itemsFor(view, month).filter(t => t.status === 'confirmed').map(t => t.id));
  return state.splits.filter(sp => txIds.has(sp.transaction_id) && ids.has(sp.financial_category_id)).reduce((a, sp) => a + Number(sp.amount || 0), 0);
}
function renderCasinhaDashboard(month) {
  const totals = totalsFor(itemsFor('casinha', month), 'casinha');
  const resultado = totals.income - totals.expense;
  const obra = categorySum(month, 'casinha', ['Obra Casinha','Material / Obra']);
  const despesas = Math.max(0, totals.expense - obra);
  const keys = monthKeys(month, 2);
  const prev = totalsFor(itemsFor('casinha', keys[0]), 'casinha');
  const prevResultado = prev.income - prev.expense;
  const delta = resultado - prevResultado;
  const content = pendingBanner() +
    '<section class="dash-hero">' +
    heroCard('Resultado do mês · Casinha', resultado, escapeHtml(periodLabel(month)) + ' · ' + (delta >= 0 ? '▲ ' : '▼ ') + money.format(Math.abs(delta)) + ' vs. mês anterior (' + money.format(prevResultado) + ')', 'hero-main') +
    heroCard('Locações', totals.income, 'Receita de hospedagem do mês', '', 'dash-pos') +
    heroCard('Despesas', despesas, 'Operação da casa no mês', '', 'dash-neg') +
    heroCard('Obra e material', obra, 'Investimento no imóvel no mês', '', 'dash-neg') +
    '</section>' +
    renderCategoryMatrix(month, 'casinha') +
    '<div class="dash-cols">' + renderSpendingBreakdown(itemsFor('casinha', month)) + renderProvisionsPanel(month, 'casinha') + '</div>' +
    recentPanel(month, 'casinha') +
    '<p class="report-note">Casinha separada do Pessoal: locação é receita dela, despesa e obra são custo dela.</p>';
  pageShell(content);
}
function renderInvestmentsDashboard(month) {
  const totals = totalsFor(itemsFor('investments', month), 'investments');
  const movimentacao = totals.income - totals.expense + totals.withdrawals;
  const content = pendingBanner() +
    '<section class="dash-hero">' +
    heroCard('Movimentação do mês · CDB', movimentacao, escapeHtml(periodLabel(month)) + ' · aportes, rendimentos e resgates', 'hero-main') +
    heroCard('Aportes', totals.expense, 'Dinheiro que entrou na reserva', '') +
    heroCard('Rendimentos', totals.income, 'Juros do mês', '', 'dash-pos') +
    heroCard('Resgates', totals.withdrawals, 'Dinheiro que saiu da reserva', '') +
    '</section>' +
    renderCategoryMatrix(month, 'investments') +
    renderProvisionsPanel(month, 'investments') +
    recentPanel(month, 'investments') +
    '<p class="report-note">Aporte não é despesa e resgate não é receita: aqui só movimentação de capital e rendimento.</p>';
  pageShell(content);
}
function renderDashboard() {
  ensureDashboardStyles();
  const month = state.month;
  const year = month.slice(0, 4);
  if (state.view === 'casinha') return renderCasinhaDashboard(month);
  if (state.view === 'investments') return renderInvestmentsDashboard(month);
  const personalMonth = itemsFor('personal', month);
  const content =
    pendingBanner() +
    renderHeroCards(month, year) +
    renderMonthComparison(month, year) +
    renderCategoryMatrix(month, 'personal') +
    '<div class="dash-cols">' + renderSpendingBreakdown(personalMonth) + renderOriginPanel(month) + '</div>' +
    renderProvisionsPanel(month, 'personal') +
    recentPanel(month, 'personal') +
    '<p class="report-note">Sem controle de saldo de contas: transferências, reembolsos e ajustes ficam fora das receitas e despesas. Aporte não é despesa; rendimento e resgate aparecem no módulo Investimentos.</p>';
  pageShell(content);
}
function renderTransactions() {
  const items = state.transactions.filter(t => inSelectedView(t) && t.occurred_on?.startsWith(state.month));
  const rows = renderRows(items, items.length || 1);
  pageShell('<section class="panel table-panel"><div class="panel-heading"><div><h2>' + items.length + ' lançamentos</h2><p>' + escapeHtml(periodLabel(state.month)) + ' • ' + escapeHtml(labelView[state.view]) + '</p></div></div><div class="table-scroll"><table><thead><tr><th>Data</th><th>Descrição e categoria</th><th>Unidade</th><th>Situação</th><th class="right">Valor</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>');
}
function activeCategories(view) {
  const byId = new Map(state.categories.map(c => [c.id,c]));
  return state.categories.filter(c => c.reporting_view === view && c.is_active &&
    (!c.parent_category_id || byId.get(c.parent_category_id)?.is_active));
}
function renderCategories() {
  const viewNames = { personal:'Pessoal', casinha:'Casinha', investments:'Investimentos', informational:'Pessoal' };
  const natureNames = { income:'Receita', expense:'Despesa', transfer:'Transferência', investment:'Investimento', reimbursement:'Reembolso', withdrawal:'Retirada', adjustment:'Ajuste', informational:'Informativo' };
  const categoryById = new Map(state.categories.map(c => [c.id,c]));
  const groups = Object.entries(viewNames).filter(([view]) => view === state.view).map(([view,label]) => {
    const roots = state.categories.filter(c => c.reporting_view===view && !c.parent_category_id).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
    if (!roots.length) return '';
    const rows = roots.map(parent => {
      const children = state.categories.filter(c => c.parent_category_id===parent.id).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
      const edit = state.editingCategory===parent.id
        ? '<form class="category-edit-form" data-edit-category-form="' + escapeHtml(parent.id) + '"><input name="name" required maxlength="120" value="' + escapeHtml(parent.name) + '"><button class="button primary" type="submit">Salvar</button><button class="button" type="button" data-cancel-edit>Cancelar</button></form>'
        : '<div class="category-row"><div><strong>' + escapeHtml(parent.name) + '</strong><small>' + escapeHtml(natureNames[parent.nature] || parent.nature) + (parent.is_active ? '' : ' · Inativa') + '</small></div><div class="category-actions"><button class="text-button" data-edit-category="' + escapeHtml(parent.id) + '">Renomear</button><button class="text-button" data-toggle-category="' + escapeHtml(parent.id) + '">' + (parent.is_active ? 'Desativar' : 'Reativar') + '</button></div></div>';
      const childRows = children.map(child => state.editingCategory===child.id
        ? '<form class="category-edit-form child-edit" data-edit-category-form="' + escapeHtml(child.id) + '"><input name="name" required maxlength="120" value="' + escapeHtml(child.name) + '"><button class="button primary" type="submit">Salvar</button><button class="button" type="button" data-cancel-edit>Cancelar</button></form>'
        : '<div class="category-row child-row"><div><strong>' + escapeHtml(child.name) + '</strong><small>' + escapeHtml(natureNames[child.nature] || child.nature) + (child.is_active ? '' : ' · Inativa') + '</small></div><div class="category-actions"><button class="text-button" data-edit-category="' + escapeHtml(child.id) + '">Renomear</button><button class="text-button" data-toggle-category="' + escapeHtml(child.id) + '">' + (child.is_active ? 'Desativar' : 'Reativar') + '</button></div></div>'
      ).join('');
      return '<section class="category-group"><div class="category-group-title">' + edit + '</div>' + childRows + '</section>';
    }).join('');
    return '<section class="category-view"><div class="category-view-title"><h2>' + label + '</h2><span>' + roots.length + ' grupos</span></div>' + rows + '</section>';
  }).join('');
  const parentOptions = Object.entries(viewNames).filter(([view]) => view === state.view).map(([view,label]) => {
    const roots = state.categories.filter(c => c.reporting_view===view && !c.parent_category_id).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
    if (!roots.length) return '';
    const options = roots.map(root => '<option value="' + escapeHtml(root.id) + '">▾ ' + escapeHtml(root.name) + '</option>' + state.categories.filter(c => c.parent_category_id===root.id).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(child => '<option value="" disabled>　↳ ' + escapeHtml(child.name) + '</option>').join('')).join('');
    return '<optgroup label="' + escapeHtml(label) + '">' + options + '</optgroup>';
  }).join('');
  const content = '<section class="panel category-create"><div class="panel-heading"><div><h2>Adicionar categoria</h2><p>As categorias são salvas no catálogo e mantêm os vínculos históricos.</p></div></div>' +
    '<form id="category-form" class="category-form">' +
    '<label>Nome<input name="name" required maxlength="120" placeholder="Ex.: Mercado"></label>' +
    '<input type="hidden" name="reporting_view" value="' + escapeHtml(state.view) + '">' +
    '<label>Natureza<select name="nature" required><option value="expense">Despesa</option><option value="income">Receita</option><option value="reimbursement">Reembolso</option><option value="investment">Investimento</option><option value="withdrawal">Retirada</option><option value="transfer">Transferência</option><option value="adjustment">Ajuste</option></select></label>' +
    '<label>Categoria principal (opcional)<select name="parent_category_id"><option value="">Criar como principal</option>' + parentOptions + '</select></label>' +
    '<label>Essencialidade<select name="is_essential"><option value="">Não definir</option><option value="true">Essencial</option><option value="false">Pode ser reduzida</option></select></label>' +
    '<div class="form-actions"><button class="button primary" type="submit">Adicionar ao catálogo</button></div></form></section>' +
    '<div class="category-views">' + groups + '</div>';
  pageShell(content);
}
async function createCategory(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = String(form.get('name')).trim();
  const view = String(form.get('reporting_view'));
  const nature = String(form.get('nature'));
  const parentId = String(form.get('parent_category_id') || '');
  const parent = parentId ? state.categories.find(c => c.id===parentId) : null;
  if (parent && (parent.reporting_view!==view || parent.nature!==nature)) {
    showMessage('A categoria principal precisa ser do mesmo módulo e da mesma natureza.', 'error');
    return;
  }
  const essential = String(form.get('is_essential') || '');
  const bytes = crypto.randomUUID ? crypto.randomUUID().replaceAll('-','') : Date.now().toString(16)+Math.random().toString(16).slice(2);
  const { error } = await supabase.from('financial_categories').insert({
    workspace_id: state.workspace.id,
    parent_category_id: parentId || null,
    code: 'custom_' + bytes,
    name,
    reporting_view: view,
    nature,
    is_essential: essential==='' ? null : essential==='true',
    is_active: true
  });
  if (error) { showMessage('Não foi possível adicionar a categoria. Confira se já existe e se você tem acesso de edição.', 'error'); return; }
  await loadData(); state.page='categories'; render(); showMessage('Categoria adicionada.', 'success');
}
async function saveCategory(event) {
  event.preventDefault();
  const form=event.currentTarget;
  const id=form.dataset.editCategoryForm;
  const name=String(new FormData(form).get('name')).trim();
  const {error}=await supabase.from('financial_categories').update({name}).eq('workspace_id',state.workspace.id).eq('id',id);
  if(error){showMessage('Não foi possível renomear esta categoria.','error');return;}
  state.editingCategory=null; await loadData(); state.page='categories'; render(); showMessage('Nome da categoria atualizado.','success');
}
async function toggleCategory(id) {
  const category=state.categories.find(c=>c.id===id);
  if(!category)return;
  const {error}=await supabase.from('financial_categories').update({is_active:!category.is_active}).eq('workspace_id',state.workspace.id).eq('id',id);
  if(error){showMessage('Não foi possível alterar a situação desta categoria.','error');return;}
  await loadData(); state.page='categories'; render(); showMessage(category.is_active?'Categoria desativada.':'Categoria reativada.','success');
}
function renderNewTransaction() {
  const units = state.units.filter(u => u.reporting_view === state.view);
  const unitOptions = units.map(u => '<option value="' + escapeHtml(u.id) + '">' + escapeHtml(u.name) + '</option>').join('');
  const categoryOptions = state.categories.filter(c => c.reporting_view===state.view && !c.parent_category_id && c.is_active).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(root => '<optgroup label="' + escapeHtml(root.name) + '"><option value="' + escapeHtml(root.id) + '">▾ ' + escapeHtml(root.name) + '</option>' + state.categories.filter(c => c.parent_category_id===root.id && c.is_active).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(child => '<option value="' + escapeHtml(child.id) + '">　↳ ' + escapeHtml(child.name) + '</option>').join('') + '</optgroup>').join('');
  const kinds = state.view === 'investments'
    ? [['investment_income','Rendimento'],['investment_contribution','Aporte'],['investment_withdrawal','Resgate']]
    : state.view === 'informational'
      ? [['informational','Informativo (contribuição)']]
      : [['income','Receita'],['expense','Despesa'],['reimbursement','Reembolso recebido']];
  const directionField = state.view === 'informational'
    ? '<label>Direção<select name="direction" required><option value="inflow">Entrada (salário dela)</option><option value="outflow">Saída (contribuição para a casa)</option></select></label>'
    : '';
  const kindOptions = kinds.map(([value,label]) => '<option value="' + value + '">' + label + '</option>').join('');
  const content = '<section class="panel form-panel"><div class="panel-heading"><div><h2>Novo lançamento</h2><p>O registro será salvo nesta unidade e categoria.</p></div></div>' +
    '<form id="transaction-form" class="transaction-form">' +
    '<label>Unidade financeira<select name="financial_unit_id" required>' + unitOptions + '</select></label>' +
    '<label>Tipo de movimentação<select name="movement_kind" required>' + kindOptions + '</select></label>' + directionField +
    '<label>Data<input name="occurred_on" type="date" value="' + new Date().toISOString().slice(0,10) + '" required></label>' +
    '<label>Descrição<input name="description" maxlength="240" required placeholder="Ex.: mercado, salário, rendimento"></label>' +
    '<label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0,00"></label>' +
    '<label>Categoria<select name="category_id" required><option value="" selected disabled>Escolha uma categoria</option>' + categoryOptions + '</select></label>' +
    '<label class="full-field">Observação (opcional)<textarea name="note" rows="3" maxlength="1000" placeholder="Detalhes úteis para encontrar este lançamento depois"></textarea></label>' +
    '<div class="form-actions full-field"><button type="button" class="button" data-page="dashboard">Cancelar</button><button type="submit" class="button primary">Salvar lançamento</button></div>' +
    '</form></section>';
  pageShell(content);
}
async function approvePending(id){const category=document.querySelector('[data-review-category="'+id+'"]')?.value,kind=document.querySelector('[data-review-kind="'+id+'"]')?.value;if(!category){showMessage('Escolha uma categoria antes de confirmar.','error');return;}const button=document.querySelector('[data-approve-transaction="'+id+'"]');if(button){button.disabled=true;button.textContent='Confirmando…';}const {error}=await supabase.rpc('approve_transaction_classification',{p_workspace_id:state.workspace.id,p_transaction_id:id,p_category_id:category,p_movement_kind:kind});if(error){if(button){button.disabled=false;button.textContent='Confirmar';}showMessage(error.message||'Não foi possível confirmar.','error');return;}await loadData();render();showMessage('Classificação confirmada.','success');}
function detectDelimiter(line){const cs=[',',';','\t'];let best=',',max=-1;for(const d of cs){let q=false,n=0;for(let i=0;i<line.length;i++){if(line[i]==='"'){if(q&&line[i+1]==='"')i++;else q=!q;}else if(!q&&line[i]===d)n++;}if(n>max){max=n;best=d;}}return best;}
function parseDelimitedText(s,d){const out=[];let row=[],field='',q=false;for(let i=0;i<s.length;i++){const ch=s[i];if(q){if(ch==='"'&&s[i+1]==='"'){field+='"';i++;}else if(ch==='"')q=false;else field+=ch;}else if(ch==='"'&&field==='')q=true;else if(ch===d){row.push(field);field='';}else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&s[i+1]==='\n')i++;row.push(field);field='';if(row.some(x=>String(x).trim()))out.push(row);row=[];}else field+=ch;}if(field!==''||row.length){row.push(field);if(row.some(x=>String(x).trim()))out.push(row);}return out;}
function guessHeader(h,words){const i=h.findIndex(x=>words.some(w=>String(x).toLowerCase().includes(w)));return Math.max(i,0);}
function parseCsvDate(v){const s=String(v||'').trim();let y,m,d,match=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);if(match){y=+match[1];m=+match[2];d=+match[3];}else{match=s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);if(!match)return null;d=+match[1];m=+match[2];y=+match[3];if(y<100)y+=2000;}const date=new Date(Date.UTC(y,m-1,d));if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)return null;return y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');}
function parseCsvAmount(v){let s=String(v??'').trim().replace(/[R$\s]/g,'').replace(/[^\d,.-]/g,'');if(!s)return null;const c=s.lastIndexOf(','),d=s.lastIndexOf('.');if(c>=0&&d>=0){s=c>d?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');}else if(c>=0)s=s.replace(/\./g,'').replace(',','.');else if((s.match(/\./g)||[]).length>1){const p=s.split('.'),x=p.pop();s=p.join('')+'.'+x;}else if(d>=0&&s.slice(d+1).length===3)s=s.replace('.','');const n=Number(s);return Number.isFinite(n)?n:null;}
function renderImport(){
  const d=state.importDraft;
  if(!d){
    const sourceToBatch=new Map(state.importSourceRows.map(r=>[r.id,r.import_batch_id]));
    const counts=new Map();
    for(const tx of state.transactions){const bid=sourceToBatch.get(tx.source_row_id);if(!bid)continue;const value=counts.get(bid)||{pending:0,total:0};value.total++;if(tx.status==='pending')value.pending++;counts.set(bid,value);}
    const statusLabel={received:'Recebido',processing:'Processando',review:'Em revisão',validated:'Validado',rejected:'Rejeitado'};
    const history=state.importBatches.map(batch=>{
      const countsForBatch=counts.get(batch.id)||{pending:0,total:0};
      const rowCount=Number(batch.metadata?.rows||countsForBatch.total);
      const period=batch.period_start&&batch.period_end?formatDate(batch.period_start)+' – '+formatDate(batch.period_end):'Período não informado';
      const download=batch.storage_object_path?'<button class="text-button" data-download-batch="'+escapeHtml(batch.id)+'">Baixar original</button>':'<span class="muted small-note">Arquivo original não arquivado neste fluxo</span>';
      const review=countsForBatch.pending?'<button class="text-button" data-review-batch="'+escapeHtml(batch.id)+'">Revisar '+countsForBatch.pending+' pendentes</button>':'';
      return '<article class="batch-card"><div class="batch-main"><div><strong>'+escapeHtml(batch.original_filename)+'</strong><small>'+escapeHtml(batch.source_name||'Importação')+' · '+period+' · '+rowCount+' lançamentos</small></div><span class="batch-status '+escapeHtml(batch.status)+'">'+escapeHtml(statusLabel[batch.status]||batch.status)+'</span></div><div class="batch-actions">'+download+review+'</div></article>';
    }).join('');
    pageShell('<section class="panel import-panel"><div class="panel-heading"><div><h2>Importar extrato CSV ou TSV</h2><p>O arquivo original será guardado em armazenamento privado no Supabase.</p></div></div><div class="import-tools"><label class="file-picker">Escolher arquivo<input id="import-file" type="file" accept=".csv,.tsv,.txt"></label><a class="button" href="data:text/csv;charset=utf-8,Data%3BDescri%C3%A7%C3%A3o%3BValor%0A" download="modelo_importacao.csv">Baixar arquivo base</a></div><p class="report-note">Use as colunas Data, Descrição e Valor; o sistema pergunta o formato e a unidade na importação. Prévia processada no navegador; só envia após confirmação. PDF, OFX e Excel entram em outra etapa.</p></section><section class="panel import-history"><div class="panel-heading"><div><h2>Histórico de importações</h2><p>'+state.importBatches.length+' lotes registrados</p></div></div><div class="batch-list">'+(history||'<div class="empty">Nenhuma importação registrada.</div>')+'</div></section>');
    return;
  }
  const units=state.units.filter(u=>u.reporting_view===state.view).map(u=>'<option value="'+escapeHtml(u.id)+'" '+(u.id===d.unitId?'selected':'')+'>'+escapeHtml(u.name)+'</option>').join('');
  if(!d.preparedRows){
    const opts=d.headers.map((h,i)=>'<option value="'+i+'">'+escapeHtml(h||('Coluna '+(i+1)))+'</option>').join('');
    const col=(n,l,i)=>'<label>'+l+'<select name="'+n+'">'+opts.replace('value="'+i+'"','value="'+i+'" selected')+'</select></label>';
    pageShell('<section class="panel import-panel"><div class="panel-heading"><div><h2>Mapear colunas</h2><p>'+escapeHtml(d.file.name)+' · '+d.rawRows.length+' linhas</p></div><button class="button" data-action="reset-import">Escolher outro arquivo</button></div><form class="import-config">'+col('date_col','Data',d.guesses.date)+col('description_col','Descrição',d.guesses.description)+col('amount_col','Valor',d.guesses.amount)+'<label>Unidade financeira<select name="unit_id">'+units+'</select></label><label>Formato<select name="sign_mode"><option value="bank">Extrato bancário: positivo é entrada</option><option value="card">Fatura de cartão: positivo é compra</option></select></label><label>Origem (opcional)<input name="source_name" maxlength="120"></label><div class="form-actions full-field"><button id="build-import-preview" class="button primary" type="button">Gerar prévia</button></div></form></section>');
    return;
  }
  const rows=d.preparedRows,bad=rows.filter(r=>r.error).length;
  const preview=rows.slice(0,15).map(r=>'<tr><td>'+r.row_number+'</td><td>'+formatDate(r.occurred_on)+'</td><td>'+escapeHtml(r.description)+'</td><td>'+(r.direction==='inflow'?'Entrada':'Saída')+'</td><td class="amount '+(r.direction==='inflow'?'positive':'')+'>'+money.format(r.amount||0)+'</td></tr>').join('');
  pageShell('<section class="panel import-panel"><div class="panel-heading"><div><h2>Confira a prévia</h2><p>'+escapeHtml(d.file.name)+' · '+rows.length+' linhas · '+escapeHtml(d.unitName)+'</p></div><button class="button" data-action="reset-import">Voltar</button></div>'+(bad?'<div class="import-warning">'+bad+' linhas inválidas; importação bloqueada.</div>':'<div class="import-info">As linhas serão gravadas como pendentes. Depois escolha a categoria e confirme cada lançamento. O arquivo original será preservado.</div>')+'<div class="table-scroll"><table><thead><tr><th>Linha</th><th>Data</th><th>Descrição</th><th>Movimento</th><th class="right">Valor</th></tr></thead><tbody>'+preview+'</tbody></table></div>'+(rows.length>15?'<p class="report-note">Mostrando as primeiras 15 linhas; serão importadas '+rows.length+'.</p>':'')+'<div class="form-actions"><button class="button" data-action="reset-import">Cancelar</button>'+(bad?'<button class="button" disabled>Corrija os dados inválidos</button>':'<button id="save-import" class="button primary">Enviar para revisão</button>')+'</div></section>');
}
async function downloadBatch(batchId){const batch=state.importBatches.find(x=>x.id===batchId);if(!batch?.storage_object_path){showMessage('Este lote não tem arquivo original no armazenamento.','error');return;}const {data,error}=await supabase.storage.from('financial-imports').download(batch.storage_object_path);if(error){showMessage('Não foi possível baixar o arquivo original.','error');return;}const url=URL.createObjectURL(data),anchor=document.createElement('a');anchor.href=url;anchor.download=batch.original_filename;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}
async function openBatchReview(batchId){const rows=new Set(state.importSourceRows.filter(r=>r.import_batch_id===batchId).map(r=>r.id));const tx=state.transactions.find(t=>rows.has(t.source_row_id)&&t.status==='pending');if(!tx){showMessage('Este lote não tem lançamentos pendentes.','info');return;}const batch=state.importBatches.find(b=>b.id===batchId),unit=unitFor(tx);state.view=(unit?.reporting_view==='informational'?'personal':unit?.reporting_view)||state.view;if(state.view==='casinha')state.unitCode=unit?.code||'';state.month=tx.occurred_on.slice(0,7);state.reviewLimit=50;state.page='review';render();}
async function loadImportFile(event){const file=event.target.files?.[0];if(!file)return;if(file.size>5*1024*1024){showMessage('Limite: 5 MB por arquivo CSV.','error');return;}if(!/\.(csv|tsv|txt)$/i.test(file.name)){showMessage('Escolha CSV ou TSV.','error');return;}try{const bytes=await file.arrayBuffer();let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{source=new TextDecoder('windows-1252').decode(bytes);}source=source.replace(/^\uFEFF/,'');const delimiter=detectDelimiter(source.split(/\r?\n/,1)[0]||''),parsed=parseDelimitedText(source,delimiter);if(parsed.length<2){showMessage('O arquivo precisa de cabeçalho e lançamentos.','error');return;}const headers=parsed[0].map(x=>String(x).trim()),rawRows=parsed.slice(1);if(rawRows.length>500){showMessage('Limite: 500 lançamentos por arquivo.','error');return;}const unit=state.units.find(u=>u.reporting_view===state.view);state.importDraft={file,headers,rawRows,delimiter,unitId:unit?.id||'',unitName:unit?.name||'',guesses:{date:guessHeader(headers,['data','date']),description:guessHeader(headers,['descrição','descricao','histórico','historico','description','memo']),amount:guessHeader(headers,['valor','amount','value'])}};renderImport();}catch{showMessage('Não consegui ler o arquivo CSV/TSV.','error');}}
function buildImportPreview(){const data=new FormData(document.querySelector('.import-config')),dateCol=+data.get('date_col'),descCol=+data.get('description_col'),amountCol=+data.get('amount_col'),unit=state.units.find(u=>u.id===data.get('unit_id'));if(!unit){showMessage('Escolha a unidade financeira.','error');return;}const d=state.importDraft,mode=String(data.get('sign_mode'));d.preparedRows=d.rawRows.map((cells,i)=>{const date=parseCsvDate(cells[dateCol]),description=String(cells[descCol]||'').trim(),value=parseCsvAmount(cells[amountCol]),out=value===null?false:(mode==='card'?value>0:value<0),original={};d.headers.forEach((h,j)=>{const key=h||('Coluna '+(j+1));original[Object.hasOwn(original,key)?key+'_'+(j+1):key]=cells[j]??'';});return{row_number:i+2,original_line_text:cells.join(d.delimiter),original_data:original,occurred_on:date,description,amount:value===null?null:Math.round(Math.abs(value)*100)/100,direction:out?'outflow':'inflow',movement_kind:out?'expense':mode==='card'?'reimbursement':'income',error:!date||!description||value===null||value===0};});d.unitId=unit.id;d.unitName=unit.name;d.signMode=mode;d.sourceName=String(data.get('source_name')||'').trim();const dates=d.preparedRows.filter(r=>r.occurred_on).map(r=>r.occurred_on).sort();d.periodStart=dates[0];d.periodEnd=dates.at(-1);renderImport();}
async function saveImport(){const d=state.importDraft;if(!d?.preparedRows||d.preparedRows.some(r=>r.error)){showMessage('Corrija as linhas inválidas.','error');return;}const button=document.querySelector('#save-import');if(button){button.disabled=true;button.textContent='Salvando…';}try{const digest=await crypto.subtle.digest('SHA-256',await d.file.arrayBuffer()),hash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');const {data:existing,error:check}=await supabase.from('import_batches').select('id,original_filename').eq('workspace_id',state.workspace.id).eq('file_sha256',hash).limit(1).maybeSingle();if(check)throw check;if(existing)throw new Error('Este arquivo já foi importado: '+existing.original_filename);d.fileSha=hash;d.batchId||=crypto.randomUUID();const name=d.file.name.replace(/[^\p{L}\p{N}._-]+/gu,'_').slice(-140)||'extrato.csv';d.storagePath=state.workspace.id+'/'+d.batchId+'/'+name;if(!d.uploaded){const {error}=await supabase.storage.from('financial-imports').upload(d.storagePath,d.file,{contentType:d.file.type||'text/csv',upsert:false});if(error)throw error;d.uploaded=true;}const unit=state.units.find(u=>u.id===d.unitId);const {error}=await supabase.rpc('import_financial_csv',{p_workspace_id:state.workspace.id,p_batch_id:d.batchId,p_original_filename:d.file.name,p_source_name:d.sourceName||null,p_storage_object_path:d.storagePath,p_file_sha256:d.fileSha,p_financial_unit_id:d.unitId,p_period_start:d.periodStart,p_period_end:d.periodEnd,p_metadata:{delimiter:d.delimiter,sign_mode:d.signMode,unit_code:unit?.code,headers:d.headers},p_rows:d.preparedRows.map(({error,...row})=>row)});if(error)throw error;state.view=(unit?.reporting_view==='informational'?'personal':unit?.reporting_view)||state.view;if(state.view==='casinha')state.unitCode=unit?.code||'';state.month=d.periodEnd?.slice(0,7)||state.month;state.reviewLimit=50;state.importDraft=null;state.page='review';await loadData();render();showMessage('Importação concluída. Lançamentos aguardam revisão.','success');}catch(error){if(button){button.disabled=false;button.textContent='Tentar novamente';}showMessage(error.message||'Falha ao importar.','error');}}
function reviewMovementOptions(view,selected){
  const base=view==='investments'?[['investment_contribution','Aporte'],['investment_withdrawal','Resgate'],['investment_income','Rendimento']]:view==='casinha'?[['income','Receita'],['expense','Despesa'],['reimbursement','Reembolso']]:[['income','Receita'],['expense','Despesa'],['reimbursement','Reembolso']];
  const options=[...base,['transfer','Transferência'],['adjustment','Ajuste']];
  const nature={income:'income',expense:'expense',reimbursement:'reimbursement',business_withdrawal:'withdrawal',investment_contribution:'investment',investment_withdrawal:'investment',investment_income:'investment',transfer:'transfer',adjustment:'adjustment',informational:'informational'};
  return options.filter(([kind])=>state.categories.some(c=>c.reporting_view===view&&c.nature===nature[kind]&&c.is_active)).map(([v,l])=>'<option value="'+v+'" '+(v===selected?'selected':'')+'>'+l+'</option>').join('');
}
function pendingEssentialityRows(){
  const categories=new Map(state.categories.map(c=>[c.id,c]));
  const totals=new Map();
  for (const tx of getPeriodItems(state.month)) {
    if (tx.status!=='confirmed'||!['expense','informational'].includes(tx.movement_kind)||tx.direction!=='outflow') continue;
    for (const split of state.splits.filter(x=>x.transaction_id===tx.id)) {
      const category=categories.get(split.financial_category_id);
      if (!category) continue;
      const root=category.parent_category_id?categories.get(category.parent_category_id):category;
      if (essentialityFor(category, root) !== null) continue;
      const current=totals.get(category.id)||{category,total:0}; current.total+=Number(split.amount||0); totals.set(category.id,current);
    }
  }
  return [...totals.values()].sort((a,b)=>b.total-a.total);
}
async function setCategoryEssentiality(id,value){
  const {error}=await supabase.from('financial_categories').update({is_essential:value}).eq('workspace_id',state.workspace.id).eq('id',id);
  if(error){showMessage('Não foi possível atualizar a classificação da categoria.','error');return;}
  await loadData();render();showMessage(value?'Categoria marcada como essencial.':'Categoria marcada como redutível.','success');
}
function renderReview(){
  const all=state.transactions.filter(t=>t.status==='pending'&&(()=>{const v=unitFor(t)?.reporting_view;return v===state.view||(state.view==='personal'&&v==='informational');})()),items=all.slice(0,state.reviewLimit);
  const essentiality=pendingEssentialityRows();
  const categoryById=new Map(state.categories.map(c=>[c.id,c]));
  const essentialityItems=essentiality.map(({category,total})=>{const root=category.parent_category_id?categoryById.get(category.parent_category_id):null;const name=root?root.name+' › '+category.name:category.name;return '<article class="review-item essentiality-review"><div class="review-entry"><div><strong>'+escapeHtml(name)+'</strong><p>Gastos do mês sem definição de essencialidade · '+money.format(total)+'</p></div><span class="status pending">A classificar</span></div><div class="review-controls essentiality-controls"><button class="button" data-essential-category="'+escapeHtml(category.id)+'" data-essential-value="true">Essencial</button><button class="button" data-essential-category="'+escapeHtml(category.id)+'" data-essential-value="false">Redutível</button></div></article>';}).join('');
  const rows=items.map(t=>{const unit=unitFor(t),cats=unit?activeCategories(unit.reporting_view):[],opts=cats.map(x=>{const parent=x.parent_category_id?state.categories.find(p=>p.id===x.parent_category_id):null;return '<option value="'+escapeHtml(x.id)+'">'+escapeHtml(parent?parent.name+' › '+x.name:x.name)+'</option>';}).join('');return '<article class="review-item"><div class="review-entry"><div><strong>'+escapeHtml(t.description)+'</strong><p>'+formatDate(t.occurred_on)+' · '+escapeHtml(unit?.name||'—')+' · '+money.format(Number(t.amount))+'</p></div><span class="status pending">Pendente</span></div><div class="review-controls"><label>Tipo<select data-review-kind="'+escapeHtml(t.id)+'">'+reviewMovementOptions(unit?.reporting_view,t.movement_kind)+'</select></label><label>Categoria<select data-review-category="'+escapeHtml(t.id)+'"><option value="">Escolha uma categoria</option>'+opts+'</select></label><button class="button primary" data-approve-transaction="'+escapeHtml(t.id)+'">Confirmar</button></div></article>';}).join('');
  const more=all.length>items.length?'<div class="form-actions"><button id="more-review" class="button">Mostrar mais</button></div>':'';
  pageShell('<section class="panel"><div class="panel-heading"><div><h2>Classificação de categorias</h2><p>Defina se os gastos são essenciais ou podem ser reduzidos. A escolha vale para todos os lançamentos dessa categoria.</p></div></div><div class="review-list">'+(essentialityItems||'<div class="empty">Nenhuma categoria precisa dessa definição neste mês.</div>')+'</div></section><section class="panel"><div class="panel-heading"><div><h2>'+all.length+' lançamentos precisam de revisão</h2><p>Escolha tipo e categoria antes de confirmar. Reembolsos ficam fora de receitas e despesas.</p></div></div><div class="review-list">'+(rows||'<div class="empty">Nenhum lançamento pendente.</div>')+more+'</div></section>');
}

function render() {
  if (!state.session) return renderLogin();
  if (!state.workspace) return;
  if (state.page === 'transactions') return renderTransactions();
  if (state.page === 'new-transaction') return renderNewTransaction();
  if (state.page === 'categories') return renderCategories();
  if (state.page === 'import') return renderImport();
  if (state.page === 'review') return renderReview();
  return renderDashboard();
}
async function startSession(session) {
  state.session = session;
  if (!session) { state.workspace=null; return renderLogin(); }
  app.innerHTML = '<main class="center-screen"><div class="loading-card">Carregando seus dados…</div></main>';
  try { await loadData(); render(); }
  catch (error) { app.innerHTML='<main class="center-screen"><section class="login-card"><div class="brand-mark">F</div><h1>Não consegui carregar os dados</h1><p>' + escapeHtml(error.message || 'Confira a conexão e as permissões do Supabase.') + '</p><button id="retry" class="button primary">Tentar novamente</button><button id="sign-out" class="text-button">Sair</button></section></main>'; }
}
async function saveTransaction(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const kind = String(form.get('movement_kind'));
  const direction = form.get('direction') || (['expense','investment_contribution','business_withdrawal'].includes(kind) ? 'outflow' : 'inflow');
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Salvando…';
  const { error } = await supabase.rpc('create_financial_transaction', {
    p_workspace_id: state.workspace.id,
    p_financial_unit_id: form.get('financial_unit_id'),
    p_occurred_on: form.get('occurred_on'),
    p_description: String(form.get('description')).trim(),
    p_amount: Number(form.get('amount')),
    p_direction: direction,
    p_movement_kind: kind,
    p_category_id: form.get('category_id'),
    p_note: String(form.get('note') || '').trim()
  });
  if (error) {
    button.disabled = false; button.textContent = 'Salvar lançamento';
    const message = error.code === 'PGRST202'
      ? 'A função de gravação ainda não está instalada. Execute a migração SQL do repositório no Supabase.'
      : 'Não foi possível salvar. Confira os dados e as permissões do Supabase.';
    showMessage(message, 'error');
    return;
  }
  state.month = String(form.get('occurred_on')).slice(0,7);
  state.page = 'dashboard';
  try { await loadData(); render(); showMessage('Lançamento salvo.', 'success'); }
  catch { showMessage('Foi salvo, mas não consegui atualizar o painel. Atualize a página.', 'error'); }
}
document.addEventListener('submit', event => {
  if (event.target.id==='password-recovery-form') saveRecoveredPassword(event);
  if (event.target.id==='transaction-form') saveTransaction(event);
  if (event.target.id==='category-form') createCategory(event);
  if (event.target.matches('[data-edit-category-form]')) saveCategory(event);
});
document.addEventListener('click', async event => {
  if (event.target.closest('#menu-toggle')) { state.menuOpen=!state.menuOpen; render(); return; }
  if (event.target.closest('[data-action="close-menu"]')) { state.menuOpen=false; render(); return; }
  const viewButton=event.target.closest('[data-view]');
  if (viewButton) { state.view=viewButton.dataset.view; state.page='dashboard'; state.menuOpen=false; state.importDraft=null; if(state.view==='casinha'&&!state.unitCode) state.unitCode=state.units.find(u=>u.reporting_view==='casinha')?.code||''; render(); return; }
  const pageButton=event.target.closest('[data-page]');
  if (pageButton) { event.preventDefault(); state.page=pageButton.dataset.page; state.menuOpen=false; render(); return; }
  if (event.target.closest('#sign-out')) { await supabase.auth.signOut(); state.session=null; state.workspace=null; renderLogin(); return; }
  if (event.target.closest('#retry')) { await startSession(state.session); return; }
  if (event.target.closest('#build-import-preview')) { buildImportPreview(); return; }
  if (event.target.closest('#save-import')) { await saveImport(); return; }
  if (event.target.closest('[data-action="reset-import"]')) { state.importDraft=null; renderImport(); return; }
  const download=event.target.closest('[data-download-batch]'); if(download){await downloadBatch(download.dataset.downloadBatch);return;}
  const reviewBatch=event.target.closest('[data-review-batch]'); if(reviewBatch){await openBatchReview(reviewBatch.dataset.reviewBatch);return;}
  if (event.target.closest('#more-review')) { state.reviewLimit+=50; render(); return; }
  const essentiality=event.target.closest('[data-essential-category]'); if(essentiality){await setCategoryEssentiality(essentiality.dataset.essentialCategory,essentiality.dataset.essentialValue==='true');return;}
  const approve=event.target.closest('[data-approve-transaction]'); if(approve){await approvePending(approve.dataset.approveTransaction);return;}
  const cancelEdit=event.target.closest('[data-cancel-edit]');
  if(cancelEdit){state.editingCategory=null;render();return;}
  const editCategory=event.target.closest('[data-edit-category]');
  if(editCategory){state.editingCategory=editCategory.dataset.editCategory;render();return;}
  const toggle=event.target.closest('[data-toggle-category]');
  if(toggle){await toggleCategory(toggle.dataset.toggleCategory);return;}
  if (event.target.closest('#reset-password')) {
    const email=document.querySelector('input[name=email]')?.value;
    if(!email) return showMessage('Informe seu e-mail primeiro.','error');
    const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).toString();
    const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo});
    if(error){
      const limited=String(error.message||'').toLowerCase().includes('rate limit');
      showMessage(limited?'O Supabase atingiu o limite de e-mails. Aguarde o período de liberação antes de pedir outro link.':'Não foi possível enviar o link. Confira a URL permitida no Supabase.', 'error');
    }else showMessage('Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.', 'success');
  }
});
document.addEventListener('change', event => {
  if (event.target.id==='month') { state.month=event.target.value; render(); }
  if (event.target.id==='unit-filter') { state.unitCode=event.target.value; render(); }
  if (event.target.id==='import-file') loadImportFile(event);
});
if (!configReady) renderConfigError();
else {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { state.passwordRecovery = true; state.session = session; renderPasswordRecovery(); return; }
    if (state.passwordRecovery) { state.session = session; return; }
    if(session?.user?.id !== state.session?.user?.id) void startSession(session);
  });
  supabase.auth.getSession().then(({data}) => { if (!state.passwordRecovery) void startSession(data.session); });
}