create or replace function public.create_financial_transaction(
  p_workspace_id uuid,
  p_financial_unit_id uuid,
  p_occurred_on date,
  p_description text,
  p_amount numeric,
  p_direction text,
  p_movement_kind text,
  p_category_id uuid,
  p_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_transaction_id uuid;
  cleaned_description text;
begin
  cleaned_description := nullif(btrim(p_description), '');

  if cleaned_description is null then
    raise exception 'Informe a descrição do lançamento.';
  end if;

  if p_occurred_on is null then
    raise exception 'Informe a data do lançamento.';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'O valor deve ser maior que zero.';
  end if;

  if p_category_id is null then
    raise exception 'Selecione uma categoria.';
  end if;

  if p_movement_kind in ('expense', 'investment_contribution', 'business_withdrawal')
     and p_direction <> 'outflow' then
    raise exception 'Este tipo de movimentação precisa ser uma saída.';
  end if;

  if p_movement_kind in ('income', 'reimbursement', 'investment_income', 'investment_withdrawal')
     and p_direction <> 'inflow' then
    raise exception 'Este tipo de movimentação precisa ser uma entrada.';
  end if;

  insert into public.financial_transactions (
    workspace_id,
    financial_unit_id,
    account_id,
    source_row_id,
    occurred_on,
    description,
    amount,
    direction,
    movement_kind,
    status,
    created_by
  )
  values (
    p_workspace_id,
    p_financial_unit_id,
    null,
    null,
    p_occurred_on,
    cleaned_description,
    p_amount,
    p_direction,
    p_movement_kind,
    'confirmed',
    auth.uid()
  )
  returning id into new_transaction_id;

  insert into public.transaction_splits (
    workspace_id,
    transaction_id,
    financial_category_id,
    amount,
    note
  )
  values (
    p_workspace_id,
    new_transaction_id,
    p_category_id,
    p_amount,
    nullif(btrim(p_note), '')
  );

  insert into public.classification_history (
    workspace_id,
    transaction_id,
    old_classification,
    new_classification,
    change_reason,
    changed_by
  )
  values (
    p_workspace_id,
    new_transaction_id,
    null,
    jsonb_build_object(
      'financial_unit_id', p_financial_unit_id,
      'financial_category_id', p_category_id,
      'occurred_on', p_occurred_on,
      'description', cleaned_description,
      'amount', p_amount,
      'direction', p_direction,
      'movement_kind', p_movement_kind,
      'status', 'confirmed',
      'source', 'manual'
    ),
    'Lançamento criado manualmente pelo usuário.',
    auth.uid()
  );

  return new_transaction_id;
end;
$$;

revoke all on function public.create_financial_transaction(
  uuid, uuid, date, text, numeric, text, text, uuid, text
) from public, anon;

grant execute on function public.create_financial_transaction(
  uuid, uuid, date, text, numeric, text, text, uuid, text
) to authenticated;
