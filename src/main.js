import './styles.css';
import { configReady, supabase } from './lib/supabase.js';

const app = document.querySelector('#app');
const state = { session: null, workspace: null, units: [], transactions: [], splits: [], categories: [], page: 'dashboard', view: 'personal', unitCode: '', month: '', editingCategory: null };
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateFmt = new Intl.DateTimeFormat('pt-BR');
const escapeHtml = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formatDate = value => value ? dateFmt.format(new Date(value + 'T12:00:00')) : '—';
const labelView = { personal: 'Pessoal', business: 'Negócios', investments: 'Investimentos' };
const viewIcons = { personal: '◉', business: '▦', investments: '⌁' };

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
}
async function signIn(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Entrando…';
  const { error } = await supabase.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
  if (error) { renderLogin('Não foi possível entrar. Confira o e-mail e a senha.'); showMessage(error.message, 'error'); }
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
async function loadData() {
  const { data: workspace, error: workspaceError } = await supabase.from('financial_workspaces').select('id,name').limit(1).maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) throw new Error('Sua conta ainda não tem acesso a um espaço financeiro.');
  state.workspace = workspace;
  const [units, transactions, splits, categories] = await Promise.all([
    supabase.from('financial_units').select('id,code,name,reporting_view').eq('workspace_id', workspace.id).order('name'),
    loadAll(() => supabase.from('financial_transactions').select('id,financial_unit_id,occurred_on,description,amount,direction,movement_kind,status').eq('workspace_id', workspace.id).order('occurred_on', { ascending: false })),
    loadAll(() => supabase.from('transaction_splits').select('transaction_id,financial_category_id,amount').eq('workspace_id', workspace.id)),
    supabase.from('financial_categories').select('id,name,parent_category_id,reporting_view,nature,is_essential,is_active').eq('workspace_id', workspace.id).order('name')
  ]);
  for (const result of [units, categories]) if (result.error) throw result.error;
  state.units = units.data || [];
  state.transactions = transactions;
  state.splits = splits;
  state.categories = categories.data || [];
  const latest = state.transactions[0]?.occurred_on;
  state.month ||= latest ? latest.slice(0,7) : new Date().toISOString().slice(0,7);
  if (!state.unitCode && state.view === 'business') state.unitCode = state.units.find(u => u.code === 'empresa')?.code || '';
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
  if (!unit || unit.reporting_view !== state.view) return false;
  return state.view !== 'business' || !state.unitCode || unit.code === state.unitCode;
}
function isOperational(t) {
  return t.status === 'confirmed' && !['reimbursement','transfer','informational','adjustment','business_withdrawal','investment_contribution','investment_withdrawal','investment_income'].includes(t.movement_kind);
}
function totalsFor(items) {
  if (state.view === 'investments') {
    return items.reduce((a,t) => {
      if (t.status !== 'confirmed') return a;
      if (t.movement_kind === 'investment_income') a.income += Number(t.amount);
      if (t.movement_kind === 'investment_contribution') a.expense += Number(t.amount);
      if (t.movement_kind === 'investment_withdrawal') a.withdrawals += Number(t.amount);
      return a;
    }, { income:0, expense:0, withdrawals:0 });
  }
  return items.reduce((a,t) => {
    if (!isOperational(t)) return a;
    if (t.direction === 'inflow' && t.movement_kind === 'income') a.income += Number(t.amount);
    if (t.direction === 'outflow' && t.movement_kind === 'expense') a.expense += Number(t.amount);
    return a;
  }, { income:0, expense:0, withdrawals:0 });
}
function getPeriodItems(month) { return state.transactions.filter(t => t.occurred_on?.startsWith(month) && inSelectedView(t)); }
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
    [state.view === 'business' ? 'Faturamento' : 'Receitas', totals.income, 'income'],
    ['Despesas', totals.expense, 'expense'],
    [state.view === 'business' ? 'Resultado' : 'Saldo do mês', totals.income - totals.expense, 'result']
  ];
}
function renderBars() {
  const start = new Date(state.month + '-01T12:00:00');
  const months = [];
  for (let i=5;i>=0;i--) {
    const d = new Date(start.getFullYear(), start.getMonth()-i, 1);
    const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
    const total = totalsFor(getPeriodItems(key));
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
    return '<tr><td>' + formatDate(t.occurred_on) + '</td><td><strong>' + escapeHtml(t.description) + '</strong><small>' + escapeHtml(categoryNames(t.id)) + '</small></td><td>' + escapeHtml(unit?.name || '—') + '</td><td><span class="status ' + escapeHtml(t.status) + '">' + (t.status === 'confirmed' ? 'Confirmado' : t.status === 'pending' ? 'Pendente' : 'Fora do relatório') + '</span></td><td class="amount ' + (isIn ? 'positive' : '') + '">' + signed + '</td></tr>';
  }).join('');
  return rows || '<tr><td colspan="5" class="empty">Nenhum lançamento neste período.</td></tr>';
}
function pageShell(content) {
  const pending = state.transactions.filter(t => t.status === 'pending').length;
  const title = state.page === 'dashboard' ? labelView[state.view] : ({ transactions:'Lançamentos', review:'Revisão pendente', categories:'Categorias', 'new-transaction':'Novo lançamento' }[state.page] || 'Painel');
  app.innerHTML = '<div class="app-shell"><aside class="sidebar"><a class="logo" href="#" data-page="dashboard"><span class="brand-mark small">F</span><span>Finanças<small>Pessoal e familiar</small></span></a><nav><button data-page="dashboard" class="' + (state.page==='dashboard'?'active':'') + '"><span>▦</span>Painel</button><button data-page="transactions" class="' + (state.page==='transactions'?'active':'') + '"><span>⇄</span>Lançamentos</button><button data-page="categories" class="' + (state.page==='categories'?'active':'') + '"><span>◫</span>Categorias</button><div class="nav-label">VISÕES</div><button data-view="personal" class="' + (state.view==='personal'?'active':'') + '">' + viewIcons.personal + ' Pessoal</button><button data-view="business" class="' + (state.view==='business'?'active':'') + '">' + viewIcons.business + ' Negócios</button><button data-view="investments" class="' + (state.view==='investments'?'active':'') + '">' + viewIcons.investments + ' Investimentos</button><button data-page="review" class="review-link ' + (state.page==='review'?'active':'') + '"><span>◷</span>Revisão' + (pending ? '<b>'+pending+'</b>' : '') + '</button></nav><div class="sidebar-bottom"><div class="user-chip"><span class="avatar">' + escapeHtml(state.session.user.email?.slice(0,1).toUpperCase() || 'H') + '</span><span>' + escapeHtml(state.session.user.email || '') + '</span></div><button id="sign-out" class="sign-out">Sair</button></div></aside><main class="main"><header class="topbar"><div><p class="eyebrow">SEU ESPAÇO FINANCEIRO</p><h1>' + escapeHtml(title) + '</h1></div><div class="topbar-actions"><label class="month-control">Período<input id="month" type="month" value="' + escapeHtml(state.month) + '"></label><button data-page="new-transaction" class="button primary">+ Novo lançamento</button></div></header><div id="notice" class="notice"></div>' + content + '</main></div>';
}
function renderDashboard() {
  const period = getPeriodItems(state.month);
  const totals = totalsFor(period);
  const pending = period.filter(t => t.status === 'pending').length;
  const unitOptions = state.units.filter(u => u.reporting_view === 'business').map(u => '<option value="' + escapeHtml(u.code) + '" ' + (u.code===state.unitCode?'selected':'') + '>' + escapeHtml(u.name) + '</option>').join('');
  const cardList = metricCards(totals).map(([title,value,kind]) => '<article class="metric"><span>' + escapeHtml(title) + '</span><strong class="' + kind + '">' + money.format(value) + '</strong><small>' + escapeHtml(periodLabel(state.month)) + '</small></article>').join('');
  const rows = period.filter(t => t.status === 'confirmed').slice(0,8);
  const content = (state.view==='business' ? '<div class="unit-filter"><span>Negócio</span><select id="unit-filter">' + unitOptions + '</select></div>' : '') +
    '<section class="metric-grid">' + cardList + '<article class="metric pending-card"><span>Aguardando revisão</span><strong>' + pending + '</strong><small>lançamentos pendentes neste mês</small></article></section>' +
    '<section class="panel chart-panel"><div class="panel-heading"><div><h2>Movimento ao longo do tempo</h2><p>Últimos seis meses • valores confirmados</p></div><div class="legend"><span><i class="dot blue"></i>Receitas</span><span><i class="dot coral"></i>Despesas</span></div></div>' + renderBars() + '</section>' +
    '<section class="panel table-panel"><div class="panel-heading"><div><h2>Últimos lançamentos</h2><p>' + escapeHtml(periodLabel(state.month)) + '</p></div><button data-page="transactions" class="link-button">Ver todos →</button></div><div class="table-scroll"><table><thead><tr><th>Data</th><th>Descrição e categoria</th><th>Unidade</th><th>Situação</th><th class="right">Valor</th></tr></thead><tbody>' + renderRows(rows) + '</tbody></table></div></section>' +
    '<p class="report-note">Reembolsos, transferências, retiradas e ajustes não entram nas receitas ou despesas operacionais.</p>';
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
  const viewNames = { personal:'Pessoal', business:'Negócios', investments:'Investimentos', informational:'Informativo familiar' };
  const natureNames = { income:'Receita', expense:'Despesa', transfer:'Transferência', investment:'Investimento', reimbursement:'Reembolso', withdrawal:'Retirada', adjustment:'Ajuste', informational:'Informativo' };
  const categoryById = new Map(state.categories.map(c => [c.id,c]));
  const groups = Object.entries(viewNames).map(([view,label]) => {
    const roots = state.categories.filter(c => c.reporting_view===view && !c.parent_category_id);
    if (!roots.length) return '';
    const rows = roots.map(parent => {
      const children = state.categories.filter(c => c.parent_category_id===parent.id);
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
  const parentOptions = state.categories.filter(c => !c.parent_category_id).map(c =>
    '<option value="' + escapeHtml(c.id) + '">' + escapeHtml((viewNames[c.reporting_view] || c.reporting_view) + ' · ' + c.name) + '</option>'
  ).join('');
  const content = '<section class="panel category-create"><div class="panel-heading"><div><h2>Adicionar categoria</h2><p>As categorias são salvas no catálogo e mantêm os vínculos históricos.</p></div></div>' +
    '<form id="category-form" class="category-form">' +
    '<label>Nome<input name="name" required maxlength="120" placeholder="Ex.: Mercado"></label>' +
    '<label>Visão<select name="reporting_view" required><option value="personal">Pessoal</option><option value="business">Negócios</option><option value="investments">Investimentos</option><option value="informational">Informativo familiar</option></select></label>' +
    '<label>Natureza<select name="nature" required><option value="expense">Despesa</option><option value="income">Receita</option><option value="reimbursement">Reembolso</option><option value="investment">Investimento</option><option value="withdrawal">Retirada</option><option value="transfer">Transferência</option><option value="adjustment">Ajuste</option><option value="informational">Informativo</option></select></label>' +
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
    showMessage('A categoria principal precisa ter a mesma visão e natureza.', 'error');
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
  const categoryMap = new Map(state.categories.map(c => [c.id,c]));
  const unitOptions = units.map(u => '<option value="' + escapeHtml(u.id) + '">' + escapeHtml(u.name) + '</option>').join('');
  const categoryOptions = activeCategories(state.view).map(c => {
    const parent = c.parent_category_id ? categoryMap.get(c.parent_category_id) : null;
    return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(parent ? parent.name + ' › ' + c.name : c.name) + '</option>';
  }).join('');
  const kinds = state.view === 'investments'
    ? [['investment_income','Rendimento'],['investment_contribution','Aporte'],['investment_withdrawal','Resgate']]
    : state.view === 'business'
      ? [['income','Receita'],['expense','Despesa'],['business_withdrawal','Retirada do proprietário'],['reimbursement','Reembolso recebido']]
      : [['income','Receita'],['expense','Despesa'],['reimbursement','Reembolso recebido']];
  const kindOptions = kinds.map(([value,label]) => '<option value="' + value + '">' + label + '</option>').join('');
  const content = '<section class="panel form-panel"><div class="panel-heading"><div><h2>Novo lançamento</h2><p>O registro será salvo nesta unidade e categoria.</p></div></div>' +
    '<form id="transaction-form" class="transaction-form">' +
    '<label>Unidade financeira<select name="financial_unit_id" required>' + unitOptions + '</select></label>' +
    '<label>Tipo de movimentação<select name="movement_kind" required>' + kindOptions + '</select></label>' +
    '<label>Data<input name="occurred_on" type="date" value="' + new Date().toISOString().slice(0,10) + '" required></label>' +
    '<label>Descrição<input name="description" maxlength="240" required placeholder="Ex.: mercado, salário, rendimento"></label>' +
    '<label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0,00"></label>' +
    '<label>Categoria<select name="category_id" required><option value="" selected disabled>Escolha uma categoria</option>' + categoryOptions + '</select></label>' +
    '<label class="full-field">Observação (opcional)<textarea name="note" rows="3" maxlength="1000" placeholder="Detalhes úteis para encontrar este lançamento depois"></textarea></label>' +
    '<div class="form-actions full-field"><button type="button" class="button" data-page="dashboard">Cancelar</button><button type="submit" class="button primary">Salvar lançamento</button></div>' +
    '</form></section>';
  pageShell(content);
}
function renderReview() {
  const items = state.transactions.filter(t => t.status==='pending' && inSelectedView(t));
  const rows = items.map(t => {
    const u = unitFor(t);
    return '<article class="review-item"><div><div><strong>' + escapeHtml(t.description) + '</strong><p>' + formatDate(t.occurred_on) + ' · ' + escapeHtml(u?.name || '—') + ' · ' + escapeHtml(categoryNames(t.id)) + '</p></div><strong>' + money.format(Number(t.amount)) + '</strong></div><small>O lançamento permanece preservado até a classificação ser confirmada.</small></article>';
  }).join('');
  pageShell('<section class="panel"><div class="panel-heading"><div><h2>' + items.length + ' lançamentos precisam de revisão</h2><p>Reembolsos e registros sem classificação ficam fora dos totais operacionais.</p></div></div><div class="review-list">' + (rows || '<div class="empty">Nenhum item pendente nesta visão e período.</div>') + '</div></section>');
}
function render() {
  if (!state.session) return renderLogin();
  if (!state.workspace) return;
  if (state.page === 'transactions') return renderTransactions();
  if (state.page === 'new-transaction') return renderNewTransaction();
  if (state.page === 'categories') return renderCategories();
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
  const direction = ['expense','investment_contribution','business_withdrawal'].includes(kind) ? 'outflow' : 'inflow';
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
  if (event.target.id==='login-form') signIn(event);
  if (event.target.id==='transaction-form') saveTransaction(event);
  if (event.target.id==='category-form') createCategory(event);
  if (event.target.matches('[data-edit-category-form]')) saveCategory(event);
});
document.addEventListener('click', async event => {
  const viewButton=event.target.closest('[data-view]');
  if (viewButton) { state.view=viewButton.dataset.view; state.page='dashboard'; if(state.view==='business'&&!state.unitCode) state.unitCode=state.units.find(u=>u.reporting_view==='business')?.code||''; render(); return; }
  const pageButton=event.target.closest('[data-page]');
  if (pageButton) { event.preventDefault(); state.page=pageButton.dataset.page; render(); return; }
  if (event.target.closest('#sign-out')) { await supabase.auth.signOut(); state.session=null; state.workspace=null; renderLogin(); return; }
  if (event.target.closest('#retry')) { await startSession(state.session); return; }
  const cancelEdit=event.target.closest('[data-cancel-edit]');
  if(cancelEdit){state.editingCategory=null;render();return;}
  const editCategory=event.target.closest('[data-edit-category]');
  if(editCategory){state.editingCategory=editCategory.dataset.editCategory;render();return;}
  const toggle=event.target.closest('[data-toggle-category]');
  if(toggle){await toggleCategory(toggle.dataset.toggleCategory);return;}
  if (event.target.closest('#reset-password')) {
    const email=document.querySelector('input[name=email]')?.value;
    if(!email) return showMessage('Informe seu e-mail primeiro.','error');
    const {error}=await supabase.auth.resetPasswordForEmail(email);
    showMessage(error ? 'Não foi possível enviar o link.' : 'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.',error?'error':'success');
  }
});
document.addEventListener('change', event => {
  if (event.target.id==='month') { state.month=event.target.value; render(); }
  if (event.target.id==='unit-filter') { state.unitCode=event.target.value; render(); }
});
if (!configReady) renderConfigError();
else {
  supabase.auth.onAuthStateChange((_event, session) => { if(session?.user?.id !== state.session?.user?.id) void startSession(session); });
  supabase.auth.getSession().then(({data}) => startSession(data.session));
}