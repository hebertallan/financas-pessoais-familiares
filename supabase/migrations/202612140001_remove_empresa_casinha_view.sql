-- Remove a unidade Empresa (Segura) do sistema pessoal/familiar e
-- transforma a visão Negócios em visão Casinha.
-- Decisão de Hebert em 2026-12-14. Os 90 lançamentos da Empresa foram
-- exportados antes desta migration e não ficam neste repositório.

begin;

-- Nova visão casinha nas unidades e categorias.
alter table public.financial_units drop constraint financial_units_reporting_view_check;
alter table public.financial_units add constraint financial_units_reporting_view_check
  check (reporting_view = any (array['personal','casinha','investments','informational','business']));

alter table public.financial_categories drop constraint financial_categories_reporting_view_check;
alter table public.financial_categories add constraint financial_categories_reporting_view_check
  check (reporting_view = any (array['personal','casinha','investments','informational','business']));

-- Categorias de Negócios usadas pela Casinha viram categorias da Casinha.
update public.financial_categories c
set reporting_view = 'casinha'
where c.reporting_view = 'business'
  and exists (
    select 1
    from public.transaction_splits s
    join public.financial_transactions t on t.id = s.transaction_id
    join public.financial_units u on u.id = t.financial_unit_id
    where s.financial_category_id = c.id and u.code = 'casinha'
  );

-- Apaga os dados da Empresa, na ordem das dependências.
delete from public.classification_suggestions
where suggested_financial_unit_id = (select id from public.financial_units where code = 'empresa')
   or transaction_id in (
     select t.id from public.financial_transactions t
     join public.financial_units u on u.id = t.financial_unit_id
     where u.code = 'empresa');

delete from public.classification_history
where transaction_id in (
  select t.id from public.financial_transactions t
  join public.financial_units u on u.id = t.financial_unit_id
  where u.code = 'empresa');

delete from public.transaction_splits
where transaction_id in (
  select t.id from public.financial_transactions t
  join public.financial_units u on u.id = t.financial_unit_id
  where u.code = 'empresa');

delete from public.financial_transactions
where financial_unit_id = (select id from public.financial_units where code = 'empresa');

-- Categorias da Casinha não podem continuar filhas de categorias de Negócios.
update public.financial_categories
set reporting_view = 'casinha'
where reporting_view = 'business' and name = 'Despesas do imóvel';

update public.financial_categories c
set parent_category_id = null
where c.reporting_view = 'casinha'
  and c.parent_category_id in (
    select id from public.financial_categories where reporting_view = 'business');

-- Categorias de Negócios restantes eram só da Empresa, filhas antes dos pais.
delete from public.financial_categories
where reporting_view = 'business'
  and id not in (select parent_category_id from public.financial_categories where parent_category_id is not null);
delete from public.financial_categories
where reporting_view = 'business'
  and id not in (select parent_category_id from public.financial_categories where parent_category_id is not null);
delete from public.financial_categories where reporting_view = 'business';

alter table public.financial_categories drop constraint financial_categories_reporting_view_check;
alter table public.financial_categories add constraint financial_categories_reporting_view_check
  check (reporting_view = any (array['personal','casinha','investments','informational']));

update public.financial_units set reporting_view = 'casinha' where code = 'casinha';
delete from public.financial_units where code = 'empresa';

alter table public.financial_units drop constraint financial_units_reporting_view_check;
alter table public.financial_units add constraint financial_units_reporting_view_check
  check (reporting_view = any (array['personal','casinha','investments','informational']));

commit;
