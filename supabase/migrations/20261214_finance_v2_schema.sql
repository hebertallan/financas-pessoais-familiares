-- PROPOSTA DE ESQUEMA NOVO — NÃO EXECUTAR NO PROJETO ATUAL AINDA.
-- Destinado a uma base limpa após revisão e backup do estado atual.
-- Não há tabela nem coluna de contas ou saldos de contas.

begin;

create table public.finance_v2_spaces (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  name text not null default 'Minhas finanças',
  created_at timestamptz not null default now(),
  unique (owner_user_id, name)
);

create table public.finance_v2_areas (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  code text not null check (code in ('personal','casinha','investments','company')),
  name text not null,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (space_id, code),
  unique (space_id, id)
);

create table public.finance_v2_categories (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  area_id uuid not null,
  parent_id uuid,
  name text not null,
  nature text not null check (nature in ('income','expense','neutral')),
  is_essential boolean,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (space_id, id),
  unique (space_id, area_id, parent_id, name),
  foreign key (space_id, area_id) references public.finance_v2_areas(space_id, id) on delete cascade,
  foreign key (space_id, parent_id) references public.finance_v2_categories(space_id, id) on delete restrict
);

create table public.finance_v2_import_batches (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  filename text not null,
  period_start date,
  period_end date,
  status text not null default 'draft'
    check (status in ('draft','reviewing','approved','imported','cancelled')),
  source_totals jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  imported_at timestamptz,
  check (period_end is null or period_start is null or period_end >= period_start),
  unique (space_id, id)
);

-- Only approved source fields are stored. Account names and account IDs are excluded.
create table public.finance_v2_import_rows (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  batch_id uuid not null,
  row_number integer not null check (row_number > 0),
  source_date date not null,
  source_description text not null,
  source_amount numeric(14,2) not null check (source_amount <> 0),
  source_category text,
  proposed_area_id uuid,
  proposed_category_id uuid,
  proposed_nature text check (proposed_nature in ('income','expense','reimbursement','investment_income','investment_contribution','investment_withdrawal','adjustment','informational')),
  proposed_direction text check (proposed_direction in ('inflow','outflow')),
  proposed_payment_type text check (proposed_payment_type in ('pix_debito','cartao_credito','credito_em_conta','dinheiro')),
  review_status text not null default 'pending' check (review_status in ('pending','approved','rejected','imported')),
  transaction_id uuid,
  review_note text,
  created_at timestamptz not null default now(),
  unique (space_id, batch_id, row_number),
  foreign key (space_id, batch_id) references public.finance_v2_import_batches(space_id, id) on delete cascade,
  foreign key (space_id, proposed_area_id) references public.finance_v2_areas(space_id, id) on delete restrict,
  foreign key (space_id, proposed_category_id) references public.finance_v2_categories(space_id, id) on delete restrict
);

create table public.finance_v2_transactions (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  area_id uuid not null,
  import_batch_id uuid,
  import_row_id uuid,
  occurred_on date not null,
  description text not null check (length(btrim(description)) > 0),
  amount numeric(14,2) not null check (amount > 0),
  direction text not null check (direction in ('inflow','outflow')),
  nature text not null check (nature in ('income','expense','reimbursement','investment_income','investment_contribution','investment_withdrawal','adjustment','informational')),
  category_id uuid,
  payment_type text not null check (payment_type in ('pix_debito','cartao_credito','credito_em_conta','dinheiro')),
  status text not null default 'pending' check (status in ('pending','confirmed','excluded')),
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (space_id, area_id) references public.finance_v2_areas(space_id, id) on delete restrict,
  foreign key (space_id, category_id) references public.finance_v2_categories(space_id, id) on delete restrict,
  foreign key (space_id, import_batch_id) references public.finance_v2_import_batches(space_id, id) on delete restrict,
  foreign key (space_id, import_row_id) references public.finance_v2_import_rows(space_id, id) on delete restrict,
  unique (space_id, import_row_id)
);

create table public.finance_v2_classification_rules (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  name text not null,
  conditions jsonb not null,
  area_id uuid,
  category_id uuid,
  payment_type text check (payment_type in ('pix_debito','cartao_credito','credito_em_conta','dinheiro')),
  priority integer not null default 100,
  is_active boolean not null default true,
  confirmed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (space_id, area_id) references public.finance_v2_areas(space_id, id) on delete restrict,
  foreign key (space_id, category_id) references public.finance_v2_categories(space_id, id) on delete restrict
);

create table public.finance_v2_budgets (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  area_id uuid not null,
  category_id uuid,
  period_start date not null,
  period_end date not null,
  planned_amount numeric(14,2) not null check (planned_amount >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  foreign key (space_id, area_id) references public.finance_v2_areas(space_id, id) on delete restrict,
  foreign key (space_id, category_id) references public.finance_v2_categories(space_id, id) on delete restrict
);

create table public.finance_v2_recurring_plans (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  area_id uuid not null,
  category_id uuid,
  description text not null,
  expected_amount numeric(14,2) not null check (expected_amount >= 0),
  payment_type text not null check (payment_type in ('pix_debito','cartao_credito','credito_em_conta','dinheiro')),
  frequency text not null check (frequency in ('weekly','monthly','yearly')),
  starts_on date not null,
  ends_on date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on),
  foreign key (space_id, area_id) references public.finance_v2_areas(space_id, id) on delete restrict,
  foreign key (space_id, category_id) references public.finance_v2_categories(space_id, id) on delete restrict
);

create table public.finance_v2_change_history (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.finance_v2_spaces(id) on delete cascade,
  record_type text not null,
  record_id uuid not null,
  before_data jsonb,
  after_data jsonb not null,
  reason text,
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index finance_v2_transactions_space_date_idx on public.finance_v2_transactions(space_id, occurred_on desc);
create index finance_v2_transactions_area_date_idx on public.finance_v2_transactions(space_id, area_id, occurred_on desc);
create index finance_v2_transactions_category_date_idx on public.finance_v2_transactions(space_id, category_id, occurred_on desc);
create index finance_v2_import_rows_batch_status_idx on public.finance_v2_import_rows(space_id, batch_id, review_status);

create or replace function public.finance_v2_is_owner(p_space_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.finance_v2_spaces s
    where s.id = p_space_id and s.owner_user_id = auth.uid()
  );
$$;

revoke all on function public.finance_v2_is_owner(uuid) from public;
grant execute on function public.finance_v2_is_owner(uuid) to authenticated;

alter table public.finance_v2_spaces enable row level security;
create policy finance_v2_spaces_owner on public.finance_v2_spaces
  for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid());

alter table public.finance_v2_areas enable row level security;
create policy finance_v2_areas_owner on public.finance_v2_areas
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_categories enable row level security;
create policy finance_v2_categories_owner on public.finance_v2_categories
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_import_batches enable row level security;
create policy finance_v2_import_batches_owner on public.finance_v2_import_batches
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_import_rows enable row level security;
create policy finance_v2_import_rows_owner on public.finance_v2_import_rows
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_transactions enable row level security;
create policy finance_v2_transactions_owner on public.finance_v2_transactions
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_classification_rules enable row level security;
create policy finance_v2_rules_owner on public.finance_v2_classification_rules
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_budgets enable row level security;
create policy finance_v2_budgets_owner on public.finance_v2_budgets
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_recurring_plans enable row level security;
create policy finance_v2_recurring_plans_owner on public.finance_v2_recurring_plans
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));
alter table public.finance_v2_change_history enable row level security;
create policy finance_v2_history_owner on public.finance_v2_change_history
  for all to authenticated using (public.finance_v2_is_owner(space_id)) with check (public.finance_v2_is_owner(space_id));

grant select, insert, update, delete on public.finance_v2_spaces to authenticated;
grant select, insert, update, delete on public.finance_v2_areas to authenticated;
grant select, insert, update, delete on public.finance_v2_categories to authenticated;
grant select, insert, update, delete on public.finance_v2_import_batches to authenticated;
grant select, insert, update, delete on public.finance_v2_import_rows to authenticated;
grant select, insert, update, delete on public.finance_v2_transactions to authenticated;
grant select, insert, update, delete on public.finance_v2_classification_rules to authenticated;
grant select, insert, update, delete on public.finance_v2_budgets to authenticated;
grant select, insert, update, delete on public.finance_v2_recurring_plans to authenticated;
grant select, insert, update, delete on public.finance_v2_change_history to authenticated;

-- First sign-in setup: creates the Personal area and its editable category tree.
create or replace function public.finance_v2_bootstrap_space(p_name text default 'Minhas finanças')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_space uuid;
  v_personal uuid;
  v_parent uuid;
  v_child record;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select id into v_space from public.finance_v2_spaces where owner_user_id = v_user limit 1;
  if v_space is not null then return v_space; end if;

  insert into public.finance_v2_spaces(owner_user_id, name)
  values (v_user, coalesce(nullif(btrim(p_name), ''), 'Minhas finanças')) returning id into v_space;
  insert into public.finance_v2_areas(space_id, code, name, is_active, sort_order)
  values
    (v_space, 'personal', 'Pessoal', true, 1),
    (v_space, 'casinha', 'Casinha', false, 2),
    (v_space, 'investments', 'Investimentos', false, 3),
    (v_space, 'company', 'Empresa', false, 4);

  select id into v_personal from public.finance_v2_areas where space_id = v_space and code = 'personal';
  insert into public.finance_v2_categories(space_id, area_id, name, nature, is_essential, sort_order)
  values
    (v_space,v_personal,'Receitas','income',null,1),
    (v_space,v_personal,'Moradia','expense',true,2),
    (v_space,v_personal,'Alimentação','expense',true,3),
    (v_space,v_personal,'Transporte','expense',true,4),
    (v_space,v_personal,'Saúde','expense',true,5),
    (v_space,v_personal,'Educação','expense',true,6),
    (v_space,v_personal,'Lazer e viagens','expense',false,7),
    (v_space,v_personal,'Compras pessoais','expense',false,8),
    (v_space,v_personal,'Assinaturas e serviços','expense',false,9),
    (v_space,v_personal,'Casa e itens pessoais','expense',false,10),
    (v_space,v_personal,'Outros gastos pessoais','expense',false,11);

  select id into v_parent from public.finance_v2_categories where space_id=v_space and area_id=v_personal and name='Receitas';
  insert into public.finance_v2_categories(space_id,area_id,parent_id,name,nature,sort_order)
  values
    (v_space,v_personal,v_parent,'Salário e retirada da empresa','income',1),
    (v_space,v_personal,v_parent,'Comissões e benefícios','income',2),
    (v_space,v_personal,v_parent,'Outras receitas','income',3),
    (v_space,v_personal,v_parent,'Rendimentos de investimentos','income',4);
  select id into v_parent from public.finance_v2_categories where space_id=v_space and area_id=v_personal and name='Outras receitas';
  insert into public.finance_v2_categories(space_id,area_id,parent_id,name,nature,sort_order)
  values (v_space,v_personal,v_parent,'Receita indireta','income',1),
         (v_space,v_personal,v_parent,'Venda de itens','income',2);

  for v_child in select * from (values
    ('Alimentação','Mercado','expense',1), ('Alimentação','Refeições fora','expense',2),
    ('Transporte','Combustível','expense',1), ('Transporte','Transporte público e aplicativos','expense',2),
    ('Transporte','Manutenção do carro','expense',3),
    ('Compras pessoais','Roupas e calçados','expense',1),
    ('Compras pessoais','Beleza e cuidados pessoais','expense',2)
  ) as v(parent_name,child_name,kind,sort_order)
  loop
    select id into v_parent from public.finance_v2_categories
      where space_id=v_space and area_id=v_personal and name=v_child.parent_name and parent_id is null;
    insert into public.finance_v2_categories(space_id,area_id,parent_id,name,nature,sort_order)
      values(v_space,v_personal,v_parent,v_child.child_name,v_child.kind,v_child.sort_order);
  end loop;
  return v_space;
end;
$$;

revoke all on function public.finance_v2_bootstrap_space(text) from public;
grant execute on function public.finance_v2_bootstrap_space(text) to authenticated;

-- Atomic import: only reviewed batches with no pending rows can be finalized.
create or replace function public.finance_v2_finalize_batch(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_space uuid;
  v_status text;
  v_count integer;
begin
  select space_id, status into v_space, v_status
    from public.finance_v2_import_batches where id=p_batch_id for update;
  if v_space is null or not public.finance_v2_is_owner(v_space) then raise exception 'Batch not found'; end if;
  if v_status not in ('approved','reviewing') then raise exception 'Batch is not ready to import'; end if;
  if exists (select 1 from public.finance_v2_import_rows where batch_id=p_batch_id and review_status not in ('approved','imported'))
    then raise exception 'Every import row must be reviewed before finalization'; end if;
  if exists (select 1 from public.finance_v2_import_rows where batch_id=p_batch_id and (proposed_area_id is null or proposed_category_id is null or proposed_nature is null or proposed_direction is null or proposed_payment_type is null))
    then raise exception 'Area, category, nature, direction, and payment type are required'; end if;

  insert into public.finance_v2_transactions(
    space_id, area_id, import_batch_id, import_row_id, occurred_on,
    description, amount, direction, nature, category_id, payment_type, status
  )
  select r.space_id, r.proposed_area_id, r.batch_id, r.id, r.source_date,
    r.source_description, abs(r.source_amount), r.proposed_direction, r.proposed_nature,
    r.proposed_category_id, r.proposed_payment_type, 'confirmed'
  from public.finance_v2_import_rows r
  where r.batch_id=p_batch_id and r.review_status='approved'
  on conflict (space_id, import_row_id) do nothing;
  get diagnostics v_count = row_count;

  update public.finance_v2_import_rows r set review_status='imported', transaction_id=t.id
    from public.finance_v2_transactions t
    where r.batch_id=p_batch_id and t.import_row_id=r.id and r.review_status in ('approved','imported');
  update public.finance_v2_import_batches set status='imported', imported_at=now() where id=p_batch_id;
  return v_count;
end;
$$;

revoke all on function public.finance_v2_finalize_batch(uuid) from public;
grant execute on function public.finance_v2_finalize_batch(uuid) to authenticated;

commit;

-- Este arquivo não contém DROP ou TRUNCATE. O único seed é criado pelo usuário
-- autenticado no primeiro acesso via finance_v2_bootstrap_space().


