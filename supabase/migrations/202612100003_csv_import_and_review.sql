create or replace function public.import_financial_csv(
  p_workspace_id uuid,
  p_batch_id uuid,
  p_original_filename text,
  p_source_name text,
  p_storage_object_path text,
  p_file_sha256 text,
  p_financial_unit_id uuid,
  p_period_start date,
  p_period_end date,
  p_metadata jsonb,
  p_rows jsonb
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  source_id uuid;
  transaction_id uuid;
  row_no integer;
  row_date date;
  row_description text;
  row_amount numeric(14,2);
  row_direction text;
  row_kind text;
  unit_view text;
  row_count integer;
begin
  if auth.uid() is null then
    raise exception 'Faça login antes de importar.';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'As linhas do arquivo não estão em formato válido.';
  end if;

  row_count := jsonb_array_length(p_rows);
  if row_count < 1 or row_count > 500 then
    raise exception 'A importação aceita de 1 a 500 linhas por arquivo.';
  end if;

  if p_original_filename is null or btrim(p_original_filename) = '' then
    raise exception 'Nome do arquivo ausente.';
  end if;

  if p_file_sha256 is null or length(p_file_sha256) <> 64 then
    raise exception 'Hash do arquivo inválido.';
  end if;

  if p_storage_object_path is null
     or p_storage_object_path not like p_workspace_id::text || '/' || p_batch_id::text || '/%' then
    raise exception 'Caminho do arquivo fora do espaço financeiro.';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_workspace_id::text || ':' || p_file_sha256, 0)
  );

  if exists (
    select 1 from public.import_batches
    where workspace_id = p_workspace_id
      and file_sha256 = p_file_sha256
  ) then
    raise exception 'Este arquivo já foi importado neste espaço.';
  end if;

  select reporting_view into unit_view
  from public.financial_units
  where workspace_id = p_workspace_id
    and id = p_financial_unit_id;

  if unit_view is null then
    raise exception 'Unidade financeira não encontrada.';
  end if;

  insert into public.import_batches (
    id, workspace_id, original_filename, source_name, storage_object_path,
    file_sha256, period_start, period_end, status, imported_by, metadata
  )
  values (
    p_batch_id, p_workspace_id, p_original_filename, nullif(btrim(p_source_name), ''),
    p_storage_object_path, p_file_sha256, p_period_start, p_period_end,
    'review', auth.uid(),
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('rows', row_count)
  );

  for item in select value from jsonb_array_elements(p_rows)
  loop
    row_no := nullif(item->>'row_number', '')::integer;
    row_date := nullif(item->>'occurred_on', '')::date;
    row_description := nullif(btrim(item->>'description'), '');
    row_amount := nullif(item->>'amount', '')::numeric;
    row_direction := item->>'direction';
    row_kind := item->>'movement_kind';

    if row_no is null or row_no < 1
       or row_date is null
       or row_description is null
       or row_amount is null or row_amount <= 0
       or jsonb_typeof(item->'original_data') <> 'object' then
      raise exception 'Linha inválida na importação (linha %).', coalesce(row_no, 0);
    end if;

    if row_direction not in ('inflow', 'outflow') then
      raise exception 'Direção inválida na linha %.', row_no;
    end if;

    if (row_direction = 'outflow' and row_kind <> 'expense')
       or (row_direction = 'inflow' and row_kind not in ('income', 'reimbursement')) then
      raise exception 'Tipo de movimentação inválido na linha %.', row_no;
    end if;

    insert into public.import_source_rows (
      workspace_id, import_batch_id, row_number, original_line_text, original_data
    )
    values (
      p_workspace_id, p_batch_id, row_no,
      item->>'original_line_text',
      item->'original_data'
    )
    returning id into source_id;

    insert into public.financial_transactions (
      workspace_id, financial_unit_id, account_id, source_row_id,
      occurred_on, description, amount, direction, movement_kind, status, created_by
    )
    values (
      p_workspace_id, p_financial_unit_id, null, source_id,
      row_date, row_description, row_amount, row_direction, row_kind, 'pending', auth.uid()
    )
    returning id into transaction_id;

    insert into public.classification_suggestions (
      workspace_id, transaction_id, suggested_financial_unit_id,
      suggested_movement_kind, explanation, status
    )
    values (
      p_workspace_id, transaction_id, p_financial_unit_id, row_kind,
      'Importado de CSV; escolha categoria e tipo, depois confirme manualmente.',
      'pending'
    );

    insert into public.classification_history (
      workspace_id, transaction_id, old_classification, new_classification,
      change_reason, changed_by
    )
    values (
      p_workspace_id, transaction_id, null,
      jsonb_build_object(
        'financial_unit_id', p_financial_unit_id,
        'occurred_on', row_date,
        'description', row_description,
        'amount', row_amount,
        'direction', row_direction,
        'movement_kind', row_kind,
        'status', 'pending',
        'source', 'csv_import',
        'source_row_number', row_no
      ),
      'Linha original importada e preservada; aguarda revisão manual.',
      auth.uid()
    );
  end loop;

  return row_count;
end;
$$;

revoke all on function public.import_financial_csv(
  uuid, uuid, text, text, text, text, uuid, date, date, jsonb, jsonb
) from public, anon;

grant execute on function public.import_financial_csv(
  uuid, uuid, text, text, text, text, uuid, date, date, jsonb, jsonb
) to authenticated;


create or replace function public.approve_transaction_classification(
  p_workspace_id uuid,
  p_transaction_id uuid,
  p_category_id uuid,
  p_movement_kind text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  transaction_row public.financial_transactions%rowtype;
  unit_view text;
  category_view text;
  category_nature text;
  expected_nature text;
  split_count integer;
  suggestion_row public.classification_suggestions%rowtype;
  prior_classification jsonb;
  source_batch_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Faça login antes de aprovar.';
  end if;

  select * into transaction_row
  from public.financial_transactions
  where workspace_id = p_workspace_id
    and id = p_transaction_id
    and status = 'pending'
  for update;

  if not found then
    raise exception 'Lançamento pendente não encontrado.';
  end if;

  select reporting_view into unit_view
  from public.financial_units
  where workspace_id = p_workspace_id
    and id = transaction_row.financial_unit_id;

  select reporting_view, nature into category_view, category_nature
  from public.financial_categories
  where workspace_id = p_workspace_id
    and id = p_category_id
    and is_active;

  if category_view is null then
    raise exception 'Categoria ativa não encontrada.';
  end if;

  if category_view <> unit_view then
    raise exception 'A categoria precisa pertencer à mesma visão da unidade.';
  end if;

  expected_nature := case
    when p_movement_kind = 'income' then 'income'
    when p_movement_kind = 'expense' then 'expense'
    when p_movement_kind = 'reimbursement' then 'reimbursement'
    when p_movement_kind = 'business_withdrawal' then 'withdrawal'
    when p_movement_kind in ('investment_contribution', 'investment_withdrawal', 'investment_income') then 'investment'
    when p_movement_kind = 'transfer' then 'transfer'
    when p_movement_kind = 'adjustment' then 'adjustment'
    when p_movement_kind = 'informational' then 'informational'
    else null
  end;

  if expected_nature is null or category_nature <> expected_nature then
    raise exception 'A categoria não corresponde ao tipo de movimentação.';
  end if;

  if (p_movement_kind in ('expense', 'investment_contribution', 'business_withdrawal')
      and transaction_row.direction <> 'outflow')
     or (p_movement_kind in ('income', 'reimbursement', 'investment_income', 'investment_withdrawal')
      and transaction_row.direction <> 'inflow') then
    raise exception 'O tipo de movimentação não corresponde à entrada ou saída.';
  end if;

  select count(*) into split_count
  from public.transaction_splits
  where workspace_id = p_workspace_id
    and transaction_id = p_transaction_id;

  if split_count > 1 then
    raise exception 'Este lançamento tem rateio; a revisão de rateios será adicionada depois.';
  end if;

  select * into suggestion_row
  from public.classification_suggestions
  where workspace_id = p_workspace_id
    and transaction_id = p_transaction_id
    and status = 'pending'
  order by created_at desc
  limit 1
  for update;

  select new_classification into prior_classification
  from public.classification_history
  where workspace_id = p_workspace_id
    and transaction_id = p_transaction_id
  order by changed_at desc
  limit 1;

  update public.financial_transactions
  set movement_kind = p_movement_kind,
      status = 'confirmed',
      updated_at = now()
  where workspace_id = p_workspace_id
    and id = p_transaction_id;

  if split_count = 0 then
    insert into public.transaction_splits (
      workspace_id, transaction_id, financial_category_id, amount, note
    )
    values (
      p_workspace_id, p_transaction_id, p_category_id,
      transaction_row.amount, 'Categoria confirmada pelo usuário.'
    );
  else
    update public.transaction_splits
    set financial_category_id = p_category_id,
        amount = transaction_row.amount,
        note = 'Categoria confirmada pelo usuário.'
    where workspace_id = p_workspace_id
      and transaction_id = p_transaction_id;
  end if;

  if suggestion_row.id is not null then
    update public.classification_suggestions
    set status = case
          when suggestion_row.suggested_category_id is not distinct from p_category_id
           and suggestion_row.suggested_movement_kind = p_movement_kind
          then 'approved' else 'corrected' end,
        decided_by = auth.uid(),
        decided_at = now()
    where id = suggestion_row.id;
  end if;

  insert into public.classification_history (
    workspace_id, transaction_id, old_classification, new_classification,
    change_reason, changed_by
  )
  values (
    p_workspace_id, p_transaction_id, prior_classification,
    jsonb_build_object(
      'financial_unit_id', transaction_row.financial_unit_id,
      'financial_category_id', p_category_id,
      'occurred_on', transaction_row.occurred_on,
      'description', transaction_row.description,
      'amount', transaction_row.amount,
      'direction', transaction_row.direction,
      'movement_kind', p_movement_kind,
      'status', 'confirmed'
    ),
    'Classificação confirmada pelo usuário.',
    auth.uid()
  );

  if transaction_row.source_row_id is not null then
    select import_batch_id into source_batch_id
    from public.import_source_rows
    where workspace_id = p_workspace_id
      and id = transaction_row.source_row_id;

    if source_batch_id is not null and not exists (
      select 1
      from public.financial_transactions t
      join public.import_source_rows r
        on r.workspace_id = t.workspace_id
       and r.id = t.source_row_id
      where r.workspace_id = p_workspace_id
        and r.import_batch_id = source_batch_id
        and t.status = 'pending'
    ) then
      update public.import_batches
      set status = 'validated'
      where workspace_id = p_workspace_id
        and id = source_batch_id
        and status = 'review';
    end if;
  end if;

  return p_transaction_id;
end;
$$;

revoke all on function public.approve_transaction_classification(
  uuid, uuid, uuid, text
) from public, anon;

grant execute on function public.approve_transaction_classification(
  uuid, uuid, uuid, text
) to authenticated;
