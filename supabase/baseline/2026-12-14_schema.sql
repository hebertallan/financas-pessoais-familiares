-- Baseline do schema do sistema financeiro pessoal/familiar
-- Snapshot extraído do banco Supabase em produção em 2026-12-14,
-- depois da correção de grants (anon sem acesso, authenticated sem
-- TRUNCATE/REFERENCES/TRIGGER/DELETE, exceto DELETE em workspace_members).
--
-- Uso: reconstruir um banco novo do zero (projeto Supabase novo ou local).
-- NÃO aplicar sobre o banco atual: os objetos já existem lá.
-- Mudanças futuras devem nascer como migrations em supabase/migrations/,
-- e este baseline deve ser atualizado quando o schema mudar de forma ampla.
--
-- Não contém dados financeiros, usuários, chaves ou senhas.
-- Pré-requisitos num projeto Supabase: schemas auth/storage e roles
-- anon/authenticated/service_role já existem por padrão.


-- Extensões

create extension if not exists "pgcrypto";
create extension if not exists "uuid-ossp";
-- pg_stat_statements e supabase_vault são gerenciadas pelo Supabase; não recriar aqui.

-- Schema privado das funções de RLS

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Tabelas

create table public."audit_events" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "actor_user_id" uuid,
  "actor_kind" text default 'user'::text not null,
  "action" text not null,
  "entity_table" text not null,
  "entity_id" uuid,
  "before_data" jsonb,
  "after_data" jsonb,
  "reason" text,
  "created_at" timestamp with time zone default now() not null,
  constraint "audit_events_pkey" PRIMARY KEY (id),
  constraint "audit_events_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "audit_events_actor_kind_check" CHECK ((actor_kind = ANY (ARRAY['user'::text, 'agent'::text, 'system'::text])))
);
create table public."classification_history" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "transaction_id" uuid not null,
  "old_classification" jsonb,
  "new_classification" jsonb not null,
  "change_reason" text,
  "changed_by" uuid,
  "changed_at" timestamp with time zone default now() not null,
  constraint "classification_history_pkey" PRIMARY KEY (id),
  constraint "classification_history_workspace_id_id_key" UNIQUE (workspace_id, id)
);
create table public."classification_rules" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "name" text not null,
  "conditions" jsonb not null,
  "target_financial_unit_id" uuid,
  "target_category_id" uuid,
  "target_movement_kind" text,
  "priority" integer default 100 not null,
  "approval_status" text default 'pending'::text not null,
  "is_active" boolean default true not null,
  "version" integer default 1 not null,
  "created_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  constraint "classification_rules_pkey" PRIMARY KEY (id),
  constraint "classification_rules_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "classification_rules_approval_status_check" CHECK ((approval_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
  constraint "classification_rules_version_check" CHECK ((version > 0))
);
create table public."classification_suggestions" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "transaction_id" uuid not null,
  "rule_id" uuid,
  "suggested_financial_unit_id" uuid,
  "suggested_category_id" uuid,
  "suggested_movement_kind" text,
  "explanation" text not null,
  "confidence" numeric(5,4),
  "status" text default 'pending'::text not null,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  constraint "classification_suggestions_pkey" PRIMARY KEY (id),
  constraint "classification_suggestions_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "classification_suggestions_confidence_check" CHECK (((confidence >= (0)::numeric) AND (confidence <= (1)::numeric))),
  constraint "classification_suggestions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'corrected'::text, 'rejected'::text])))
);
create table public."duplicate_alerts" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "transaction_id" uuid not null,
  "possible_match_transaction_id" uuid not null,
  "status" text default 'open'::text not null,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  constraint "duplicate_alerts_pkey" PRIMARY KEY (id),
  constraint "duplicate_alerts_workspace_id_transaction_id_possible_match_key" UNIQUE (workspace_id, transaction_id, possible_match_transaction_id),
  constraint "duplicate_alerts_check" CHECK ((transaction_id <> possible_match_transaction_id)),
  constraint "duplicate_alerts_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'confirmed_duplicate'::text, 'not_duplicate'::text, 'dismissed'::text])))
);
create table public."financial_accounts" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "financial_unit_id" uuid not null,
  "name" text not null,
  "account_type" text not null,
  "institution" text,
  "last_four" text,
  "is_active" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  constraint "financial_accounts_pkey" PRIMARY KEY (id),
  constraint "financial_accounts_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "financial_accounts_account_type_check" CHECK ((account_type = ANY (ARRAY['checking'::text, 'savings'::text, 'cash'::text, 'credit_card'::text, 'investment'::text, 'other'::text])))
);
create table public."financial_cards" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "account_id" uuid not null,
  "name" text not null,
  "closing_day" smallint,
  "due_day" smallint,
  "is_active" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  constraint "financial_cards_pkey" PRIMARY KEY (id),
  constraint "financial_cards_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "financial_cards_closing_day_check" CHECK (((closing_day >= 1) AND (closing_day <= 31))),
  constraint "financial_cards_due_day_check" CHECK (((due_day >= 1) AND (due_day <= 31)))
);
create table public."financial_categories" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "parent_category_id" uuid,
  "code" text not null,
  "name" text not null,
  "reporting_view" text not null,
  "nature" text not null,
  "is_essential" boolean,
  "is_active" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  constraint "financial_categories_pkey" PRIMARY KEY (id),
  constraint "financial_categories_workspace_id_code_key" UNIQUE (workspace_id, code),
  constraint "financial_categories_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "financial_categories_nature_check" CHECK ((nature = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text, 'investment'::text, 'reimbursement'::text, 'withdrawal'::text, 'adjustment'::text, 'informational'::text]))),
  constraint "financial_categories_reporting_view_check" CHECK ((reporting_view = ANY (ARRAY['personal'::text, 'business'::text, 'investments'::text, 'informational'::text])))
);
create table public."financial_transactions" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "financial_unit_id" uuid not null,
  "account_id" uuid,
  "source_row_id" uuid,
  "occurred_on" date not null,
  "description" text not null,
  "amount" numeric(14,2) not null,
  "direction" text not null,
  "movement_kind" text not null,
  "status" text default 'pending'::text not null,
  "created_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  constraint "financial_transactions_pkey" PRIMARY KEY (id),
  constraint "financial_transactions_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "financial_transactions_workspace_id_source_row_id_key" UNIQUE (workspace_id, source_row_id),
  constraint "financial_transactions_amount_check" CHECK ((amount >= (0)::numeric)),
  constraint "financial_transactions_direction_check" CHECK ((direction = ANY (ARRAY['inflow'::text, 'outflow'::text, 'neutral'::text]))),
  constraint "financial_transactions_movement_kind_check" CHECK ((movement_kind = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text, 'investment_contribution'::text, 'investment_withdrawal'::text, 'investment_income'::text, 'reimbursement'::text, 'business_withdrawal'::text, 'adjustment'::text, 'informational'::text]))),
  constraint "financial_transactions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'excluded'::text])))
);
create table public."financial_units" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "code" text not null,
  "name" text not null,
  "reporting_view" text not null,
  "is_active" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  constraint "financial_units_pkey" PRIMARY KEY (id),
  constraint "financial_units_workspace_id_code_key" UNIQUE (workspace_id, code),
  constraint "financial_units_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "financial_units_reporting_view_check" CHECK ((reporting_view = ANY (ARRAY['personal'::text, 'business'::text, 'investments'::text, 'informational'::text])))
);
create table public."financial_workspaces" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "created_at" timestamp with time zone default now() not null,
  constraint "financial_workspaces_pkey" PRIMARY KEY (id)
);
create table public."import_batches" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "original_filename" text not null,
  "source_name" text,
  "storage_object_path" text,
  "file_sha256" text,
  "period_start" date,
  "period_end" date,
  "status" text default 'received'::text not null,
  "imported_by" uuid,
  "imported_at" timestamp with time zone default now() not null,
  "metadata" jsonb default '{}'::jsonb not null,
  constraint "import_batches_pkey" PRIMARY KEY (id),
  constraint "import_batches_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "import_batches_status_check" CHECK ((status = ANY (ARRAY['received'::text, 'processing'::text, 'review'::text, 'validated'::text, 'rejected'::text])))
);
create table public."import_source_rows" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "import_batch_id" uuid not null,
  "row_number" integer not null,
  "original_line_text" text,
  "original_data" jsonb not null,
  "row_sha256" text,
  "created_at" timestamp with time zone default now() not null,
  constraint "import_source_rows_pkey" PRIMARY KEY (id),
  constraint "import_source_rows_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "import_source_rows_workspace_id_import_batch_id_row_number_key" UNIQUE (workspace_id, import_batch_id, row_number),
  constraint "import_source_rows_row_number_check" CHECK ((row_number > 0))
);
create table public."reimbursement_links" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "expense_transaction_id" uuid not null,
  "reimbursement_transaction_id" uuid not null,
  "linked_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  constraint "reimbursement_links_pkey" PRIMARY KEY (id),
  constraint "reimbursement_links_check" CHECK ((expense_transaction_id <> reimbursement_transaction_id))
);
create table public."transaction_splits" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "transaction_id" uuid not null,
  "financial_category_id" uuid,
  "amount" numeric(14,2) not null,
  "note" text,
  "created_at" timestamp with time zone default now() not null,
  constraint "transaction_splits_pkey" PRIMARY KEY (id),
  constraint "transaction_splits_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "transaction_splits_amount_check" CHECK ((amount >= (0)::numeric))
);
create table public."transfer_links" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "outgoing_transaction_id" uuid not null,
  "incoming_transaction_id" uuid not null,
  "linked_by" uuid,
  "created_at" timestamp with time zone default now() not null,
  constraint "transfer_links_pkey" PRIMARY KEY (id),
  constraint "transfer_links_workspace_id_incoming_transaction_id_key" UNIQUE (workspace_id, incoming_transaction_id),
  constraint "transfer_links_workspace_id_outgoing_transaction_id_key" UNIQUE (workspace_id, outgoing_transaction_id),
  constraint "transfer_links_check" CHECK ((outgoing_transaction_id <> incoming_transaction_id))
);
create table public."workspace_members" (
  "id" uuid default gen_random_uuid() not null,
  "workspace_id" uuid not null,
  "user_id" uuid not null,
  "access_role" text not null,
  "is_active" boolean default true not null,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  constraint "workspace_members_pkey" PRIMARY KEY (id),
  constraint "workspace_members_workspace_id_id_key" UNIQUE (workspace_id, id),
  constraint "workspace_members_workspace_id_user_id_key" UNIQUE (workspace_id, user_id),
  constraint "workspace_members_access_role_check" CHECK ((access_role = ANY (ARRAY['owner'::text, 'editor'::text, 'reviewer'::text, 'reader'::text])))
);

-- Chaves estrangeiras

alter table public."audit_events" add constraint "audit_events_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."audit_events" add constraint "audit_events_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."classification_history" add constraint "classification_history_changed_by_fkey" FOREIGN KEY (changed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."classification_history" add constraint "classification_history_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."classification_history" add constraint "classification_history_workspace_id_transaction_id_fkey" FOREIGN KEY (workspace_id, transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."classification_rules" add constraint "classification_rules_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."classification_rules" add constraint "classification_rules_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."classification_rules" add constraint "classification_rules_workspace_id_target_category_id_fkey" FOREIGN KEY (workspace_id, target_category_id) REFERENCES financial_categories(workspace_id, id);
alter table public."classification_rules" add constraint "classification_rules_workspace_id_target_financial_unit_id_fkey" FOREIGN KEY (workspace_id, target_financial_unit_id) REFERENCES financial_units(workspace_id, id);
alter table public."classification_suggestions" add constraint "classification_suggestions_decided_by_fkey" FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."classification_suggestions" add constraint "classification_suggestions_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."classification_suggestions" add constraint "classification_suggestions_workspace_id_rule_id_fkey" FOREIGN KEY (workspace_id, rule_id) REFERENCES classification_rules(workspace_id, id);
alter table public."classification_suggestions" add constraint "classification_suggestions_workspace_id_suggested_category_fkey" FOREIGN KEY (workspace_id, suggested_category_id) REFERENCES financial_categories(workspace_id, id);
alter table public."classification_suggestions" add constraint "classification_suggestions_workspace_id_suggested_financia_fkey" FOREIGN KEY (workspace_id, suggested_financial_unit_id) REFERENCES financial_units(workspace_id, id);
alter table public."classification_suggestions" add constraint "classification_suggestions_workspace_id_transaction_id_fkey" FOREIGN KEY (workspace_id, transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."duplicate_alerts" add constraint "duplicate_alerts_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."duplicate_alerts" add constraint "duplicate_alerts_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."duplicate_alerts" add constraint "duplicate_alerts_workspace_id_possible_match_transaction_i_fkey" FOREIGN KEY (workspace_id, possible_match_transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."duplicate_alerts" add constraint "duplicate_alerts_workspace_id_transaction_id_fkey" FOREIGN KEY (workspace_id, transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."financial_accounts" add constraint "financial_accounts_workspace_id_financial_unit_id_fkey" FOREIGN KEY (workspace_id, financial_unit_id) REFERENCES financial_units(workspace_id, id);
alter table public."financial_accounts" add constraint "financial_accounts_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."financial_cards" add constraint "financial_cards_workspace_id_account_id_fkey" FOREIGN KEY (workspace_id, account_id) REFERENCES financial_accounts(workspace_id, id);
alter table public."financial_cards" add constraint "financial_cards_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."financial_categories" add constraint "financial_categories_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."financial_categories" add constraint "financial_categories_workspace_id_parent_category_id_fkey" FOREIGN KEY (workspace_id, parent_category_id) REFERENCES financial_categories(workspace_id, id);
alter table public."financial_transactions" add constraint "financial_transactions_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."financial_transactions" add constraint "financial_transactions_workspace_id_account_id_fkey" FOREIGN KEY (workspace_id, account_id) REFERENCES financial_accounts(workspace_id, id);
alter table public."financial_transactions" add constraint "financial_transactions_workspace_id_financial_unit_id_fkey" FOREIGN KEY (workspace_id, financial_unit_id) REFERENCES financial_units(workspace_id, id);
alter table public."financial_transactions" add constraint "financial_transactions_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."financial_transactions" add constraint "financial_transactions_workspace_id_source_row_id_fkey" FOREIGN KEY (workspace_id, source_row_id) REFERENCES import_source_rows(workspace_id, id);
alter table public."financial_units" add constraint "financial_units_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."import_batches" add constraint "import_batches_imported_by_fkey" FOREIGN KEY (imported_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."import_batches" add constraint "import_batches_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."import_source_rows" add constraint "import_source_rows_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."import_source_rows" add constraint "import_source_rows_workspace_id_import_batch_id_fkey" FOREIGN KEY (workspace_id, import_batch_id) REFERENCES import_batches(workspace_id, id);
alter table public."reimbursement_links" add constraint "reimbursement_links_linked_by_fkey" FOREIGN KEY (linked_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."reimbursement_links" add constraint "reimbursement_links_workspace_id_expense_transaction_id_fkey" FOREIGN KEY (workspace_id, expense_transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."reimbursement_links" add constraint "reimbursement_links_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."reimbursement_links" add constraint "reimbursement_links_workspace_id_reimbursement_transaction_fkey" FOREIGN KEY (workspace_id, reimbursement_transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."transaction_splits" add constraint "transaction_splits_workspace_id_financial_category_id_fkey" FOREIGN KEY (workspace_id, financial_category_id) REFERENCES financial_categories(workspace_id, id);
alter table public."transaction_splits" add constraint "transaction_splits_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."transaction_splits" add constraint "transaction_splits_workspace_id_transaction_id_fkey" FOREIGN KEY (workspace_id, transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."transfer_links" add constraint "transfer_links_linked_by_fkey" FOREIGN KEY (linked_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public."transfer_links" add constraint "transfer_links_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);
alter table public."transfer_links" add constraint "transfer_links_workspace_id_incoming_transaction_id_fkey" FOREIGN KEY (workspace_id, incoming_transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."transfer_links" add constraint "transfer_links_workspace_id_outgoing_transaction_id_fkey" FOREIGN KEY (workspace_id, outgoing_transaction_id) REFERENCES financial_transactions(workspace_id, id);
alter table public."workspace_members" add constraint "workspace_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
alter table public."workspace_members" add constraint "workspace_members_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES financial_workspaces(id);

-- Índices

CREATE INDEX audit_events_workspace_time_idx ON public.audit_events USING btree (workspace_id, created_at DESC);
CREATE INDEX classification_rules_active_priority_idx ON public.classification_rules USING btree (workspace_id, is_active, approval_status, priority);
CREATE INDEX classification_suggestions_queue_idx ON public.classification_suggestions USING btree (workspace_id, status, created_at DESC);
CREATE INDEX financial_transactions_account_date_idx ON public.financial_transactions USING btree (workspace_id, account_id, occurred_on DESC);
CREATE INDEX financial_transactions_unit_date_idx ON public.financial_transactions USING btree (workspace_id, financial_unit_id, occurred_on DESC);
CREATE INDEX financial_transactions_workspace_date_idx ON public.financial_transactions USING btree (workspace_id, occurred_on DESC);
CREATE INDEX import_source_rows_batch_idx ON public.import_source_rows USING btree (workspace_id, import_batch_id, row_number);

-- Funções

CREATE OR REPLACE FUNCTION private.has_workspace_access(target_workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = target_workspace_id
      and wm.user_id = (select auth.uid())
      and wm.is_active
  );
$function$;
revoke execute on function private.has_workspace_access(target_workspace_id uuid) from public, anon;
grant execute on function private.has_workspace_access(target_workspace_id uuid) to authenticated;
CREATE OR REPLACE FUNCTION private.has_workspace_role(target_workspace_id uuid, allowed_roles text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = target_workspace_id
      and wm.user_id = (select auth.uid())
      and wm.is_active
      and wm.access_role = any (allowed_roles)
  );
$function$;
revoke execute on function private.has_workspace_role(target_workspace_id uuid, allowed_roles text[]) from public, anon;
grant execute on function private.has_workspace_role(target_workspace_id uuid, allowed_roles text[]) to authenticated;
CREATE OR REPLACE FUNCTION private.record_audit_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  row_data jsonb;
  event_workspace_id uuid;
  event_entity_id uuid;
  old_row jsonb;
  new_row jsonb;
begin
  if tg_op = 'INSERT' then
    new_row := to_jsonb(new);
    row_data := new_row;
  elsif tg_op = 'DELETE' then
    old_row := to_jsonb(old);
    row_data := old_row;
  else
    old_row := to_jsonb(old);
    new_row := to_jsonb(new);
    row_data := new_row;
  end if;

  event_workspace_id := private.try_uuid(row_data ->> 'workspace_id');
  event_entity_id := private.try_uuid(row_data ->> 'id');

  if event_workspace_id is not null then
    insert into public.audit_events (
      workspace_id, actor_user_id, actor_kind, action, entity_table,
      entity_id, before_data, after_data
    ) values (
      event_workspace_id,
      (select auth.uid()),
      case when (select auth.uid()) is null then 'system' else 'user' end,
      lower(tg_op),
      tg_table_name,
      event_entity_id,
      old_row,
      new_row
    );
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;
revoke execute on function private.record_audit_event() from public, anon;
grant execute on function private.record_audit_event() to authenticated;
CREATE OR REPLACE FUNCTION private.try_uuid(value text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return value::uuid;
exception when others then
  if sqlstate = '22P02' then
    return null;
  end if;
  raise;
end;
$function$;
revoke execute on function private.try_uuid(value text) from public, anon;
grant execute on function private.try_uuid(value text) to authenticated;
CREATE OR REPLACE FUNCTION public.approve_transaction_classification(p_workspace_id uuid, p_transaction_id uuid, p_category_id uuid, p_movement_kind text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;
revoke execute on function public.approve_transaction_classification(p_workspace_id uuid, p_transaction_id uuid, p_category_id uuid, p_movement_kind text) from public, anon;
grant execute on function public.approve_transaction_classification(p_workspace_id uuid, p_transaction_id uuid, p_category_id uuid, p_movement_kind text) to authenticated;
grant execute on function public.approve_transaction_classification(p_workspace_id uuid, p_transaction_id uuid, p_category_id uuid, p_movement_kind text) to service_role;
CREATE OR REPLACE FUNCTION public.create_financial_transaction(p_workspace_id uuid, p_financial_unit_id uuid, p_occurred_on date, p_description text, p_amount numeric, p_direction text, p_movement_kind text, p_category_id uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;
revoke execute on function public.create_financial_transaction(p_workspace_id uuid, p_financial_unit_id uuid, p_occurred_on date, p_description text, p_amount numeric, p_direction text, p_movement_kind text, p_category_id uuid, p_note text DEFAULT NULL::text) from public, anon;
grant execute on function public.create_financial_transaction(p_workspace_id uuid, p_financial_unit_id uuid, p_occurred_on date, p_description text, p_amount numeric, p_direction text, p_movement_kind text, p_category_id uuid, p_note text DEFAULT NULL::text) to authenticated;
grant execute on function public.create_financial_transaction(p_workspace_id uuid, p_financial_unit_id uuid, p_occurred_on date, p_description text, p_amount numeric, p_direction text, p_movement_kind text, p_category_id uuid, p_note text DEFAULT NULL::text) to service_role;
CREATE OR REPLACE FUNCTION public.import_financial_csv(p_workspace_id uuid, p_batch_id uuid, p_original_filename text, p_source_name text, p_storage_object_path text, p_file_sha256 text, p_financial_unit_id uuid, p_period_start date, p_period_end date, p_metadata jsonb, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;
revoke execute on function public.import_financial_csv(p_workspace_id uuid, p_batch_id uuid, p_original_filename text, p_source_name text, p_storage_object_path text, p_file_sha256 text, p_financial_unit_id uuid, p_period_start date, p_period_end date, p_metadata jsonb, p_rows jsonb) from public, anon;
grant execute on function public.import_financial_csv(p_workspace_id uuid, p_batch_id uuid, p_original_filename text, p_source_name text, p_storage_object_path text, p_file_sha256 text, p_financial_unit_id uuid, p_period_start date, p_period_end date, p_metadata jsonb, p_rows jsonb) to authenticated;
grant execute on function public.import_financial_csv(p_workspace_id uuid, p_batch_id uuid, p_original_filename text, p_source_name text, p_storage_object_path text, p_file_sha256 text, p_financial_unit_id uuid, p_period_start date, p_period_end date, p_metadata jsonb, p_rows jsonb) to service_role;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
revoke execute on function public.rls_auto_enable() from public, anon;
grant execute on function public.rls_auto_enable() to service_role;

-- Triggers de auditoria

CREATE TRIGGER classification_history_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.classification_history FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER classification_rules_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.classification_rules FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER classification_suggestions_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.classification_suggestions FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER duplicate_alerts_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.duplicate_alerts FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER financial_accounts_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.financial_accounts FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER financial_cards_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.financial_cards FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER financial_categories_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.financial_categories FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER financial_transactions_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.financial_transactions FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER financial_units_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.financial_units FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER import_batches_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.import_batches FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER reimbursement_links_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.reimbursement_links FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER transaction_splits_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.transaction_splits FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER transfer_links_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.transfer_links FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();
CREATE TRIGGER workspace_members_audit_event AFTER INSERT OR DELETE OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION private.record_audit_event();

-- Row Level Security

alter table public."audit_events" enable row level security;
alter table public."classification_history" enable row level security;
alter table public."classification_rules" enable row level security;
alter table public."classification_suggestions" enable row level security;
alter table public."duplicate_alerts" enable row level security;
alter table public."financial_accounts" enable row level security;
alter table public."financial_cards" enable row level security;
alter table public."financial_categories" enable row level security;
alter table public."financial_transactions" enable row level security;
alter table public."financial_units" enable row level security;
alter table public."financial_workspaces" enable row level security;
alter table public."import_batches" enable row level security;
alter table public."import_source_rows" enable row level security;
alter table public."reimbursement_links" enable row level security;
alter table public."transaction_splits" enable row level security;
alter table public."transfer_links" enable row level security;
alter table public."workspace_members" enable row level security;

create policy "members can read audit events" on public."audit_events" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "editors can append classification history" on public."classification_history" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "members can read classification history" on public."classification_history" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "classification_rules editors insert" on public."classification_rules" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "classification_rules editors update" on public."classification_rules" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "classification_rules members read" on public."classification_rules" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "classification_suggestions editors insert" on public."classification_suggestions" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "classification_suggestions editors update" on public."classification_suggestions" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "classification_suggestions members read" on public."classification_suggestions" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "duplicate_alerts editors insert" on public."duplicate_alerts" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "duplicate_alerts editors update" on public."duplicate_alerts" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "duplicate_alerts members read" on public."duplicate_alerts" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "financial_accounts editors insert" on public."financial_accounts" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_accounts editors update" on public."financial_accounts" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_accounts members read" on public."financial_accounts" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "financial_cards editors insert" on public."financial_cards" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_cards editors update" on public."financial_cards" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_cards members read" on public."financial_cards" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "financial_categories editors insert" on public."financial_categories" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_categories editors update" on public."financial_categories" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_categories members read" on public."financial_categories" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "financial_transactions editors insert" on public."financial_transactions" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_transactions editors update" on public."financial_transactions" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_transactions members read" on public."financial_transactions" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "financial_units editors insert" on public."financial_units" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_units editors update" on public."financial_units" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "financial_units members read" on public."financial_units" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "workspace members can read workspace" on public."financial_workspaces" for select to authenticated using (private.has_workspace_access(id));
create policy "workspace owner can update workspace" on public."financial_workspaces" for update to authenticated using (private.has_workspace_role(id, ARRAY['owner'::text])) with check (private.has_workspace_role(id, ARRAY['owner'::text]));
create policy "import_batches editors insert" on public."import_batches" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "import_batches editors update" on public."import_batches" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "import_batches members read" on public."import_batches" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "editors can append original import rows" on public."import_source_rows" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "members can read original import rows" on public."import_source_rows" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "reimbursement_links editors insert" on public."reimbursement_links" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "reimbursement_links editors update" on public."reimbursement_links" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "reimbursement_links members read" on public."reimbursement_links" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "transaction_splits editors insert" on public."transaction_splits" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "transaction_splits editors update" on public."transaction_splits" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "transaction_splits members read" on public."transaction_splits" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "transfer_links editors insert" on public."transfer_links" for insert to authenticated with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "transfer_links editors update" on public."transfer_links" for update to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text, 'editor'::text]));
create policy "transfer_links members read" on public."transfer_links" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "members can read memberships" on public."workspace_members" for select to authenticated using (private.has_workspace_access(workspace_id));
create policy "owner can manage memberships" on public."workspace_members" for all to authenticated using (private.has_workspace_role(workspace_id, ARRAY['owner'::text])) with check (private.has_workspace_role(workspace_id, ARRAY['owner'::text]));
create policy "workspace editors can add private imports" on storage."objects" for insert to authenticated with check (((bucket_id = 'financial-imports'::text) AND private.has_workspace_role(private.try_uuid((storage.foldername(name))[1]), ARRAY['owner'::text, 'editor'::text])));
create policy "workspace members can read private imports" on storage."objects" for select to authenticated using (((bucket_id = 'financial-imports'::text) AND private.has_workspace_access(private.try_uuid((storage.foldername(name))[1]))));

-- Grants de tabela (estado corrigido em 2026-12-14)

revoke all on all tables in schema public from public, anon;
grant select, insert, update on all tables in schema public to authenticated;
grant delete on public.workspace_members to authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger, delete on tables from authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public;

-- Storage: bucket privado de importações

insert into storage.buckets (id, name, public) values ('financial-imports', 'financial-imports', false) on conflict (id) do nothing;
-- As políticas de storage.objects estão na seção de RLS acima.
