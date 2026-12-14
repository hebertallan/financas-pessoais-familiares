-- Origem do pagamento, provisões recorrentes e limpeza da unidade da Daiane.
-- Decisões de Hebert em 2026-12-14: origem vem da fonte do arquivo
-- (conta corrente = débito/Pix, cartão = cartão de crédito), recorrência
-- padrão ajustável, sem módulo de orçamento, Daiane sem acesso ao sistema.

begin;

alter table public.financial_transactions
  add column if not exists payment_origin text
  check (payment_origin in ('debit_pix', 'credit_card', 'other'));

create table if not exists public.recurring_provisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.financial_workspaces(id),
  financial_unit_id uuid not null,
  financial_category_id uuid,
  description text not null,
  expected_amount numeric not null check (expected_amount >= 0),
  direction text not null default 'outflow' check (direction in ('inflow', 'outflow')),
  due_day integer check (due_day between 1 and 31),
  payment_origin text check (payment_origin in ('debit_pix', 'credit_card', 'other')),
  is_active boolean not null default true,
  starts_on date,
  ends_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, financial_unit_id)
    references public.financial_units (workspace_id, id),
  foreign key (workspace_id, financial_category_id)
    references public.financial_categories (workspace_id, id)
);

alter table public.recurring_provisions enable row level security;

create policy "recurring_provisions members read"
  on public.recurring_provisions for select to authenticated
  using (private.has_workspace_access(workspace_id));
create policy "recurring_provisions editors insert"
  on public.recurring_provisions for insert to authenticated
  with check (private.has_workspace_role(workspace_id, array['owner','editor']));
create policy "recurring_provisions editors update"
  on public.recurring_provisions for update to authenticated
  using (private.has_workspace_role(workspace_id, array['owner','editor']))
  with check (private.has_workspace_role(workspace_id, array['owner','editor']));

revoke all on public.recurring_provisions from public, anon;
grant select, insert, update on public.recurring_provisions to authenticated;

-- Unidade da Daiane: enxergar a contribuição, sem despesa inventada.
update public.financial_units
set name = 'Daiane - contribuição'
where code = 'familia_informativo';

update public.financial_transactions t
set status = 'confirmed'
from public.financial_units u
where u.id = t.financial_unit_id
  and u.code = 'familia_informativo'
  and t.direction = 'inflow'
  and t.status = 'excluded';

delete from public.transaction_splits
where transaction_id in (
  select t.id from public.financial_transactions t
  join public.financial_units u on u.id = t.financial_unit_id
  where u.code = 'familia_informativo' and t.status = 'excluded');

delete from public.classification_history
where transaction_id in (
  select t.id from public.financial_transactions t
  join public.financial_units u on u.id = t.financial_unit_id
  where u.code = 'familia_informativo' and t.status = 'excluded');

delete from public.financial_transactions t
using public.financial_units u
where u.id = t.financial_unit_id
  and u.code = 'familia_informativo'
  and t.status = 'excluded';

commit;
