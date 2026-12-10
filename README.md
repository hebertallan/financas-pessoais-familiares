# Finanças pessoais e familiares

Aplicação web privada para acompanhar finanças pessoais, negócios e investimentos, usando Supabase Auth e PostgreSQL.

## Primeira versão

- Login com Supabase Auth.
- Painel mensal por visão e unidade financeira.
- Lançamentos recentes e fila de itens pendentes.
- Reembolsos, transferências e ajustes ficam fora dos totais de receita e despesa operacional.
- O catálogo de categorias e as regras vêm do banco; não são fixos no código.

## Configuração local

1. Instale Node.js LTS.
2. Copie `.env.example` para `.env.local`.
3. No Supabase SQL Editor, execute `supabase/migrations/202612100001_create_financial_transaction.sql` (já executada) e depois `supabase/migrations/202612100003_csv_import_and_review.sql` para habilitar importação e revisão.
4. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com os valores públicos do projeto Supabase.
5. Execute `npm install` e depois `npm run dev`.
6. Acesse o endereço local exibido pelo Vite e entre com o usuário autorizado no Supabase.

Nunca coloque senha de banco, `service_role` ou chave secreta em `.env.local` versionado, no navegador ou neste repositório. O `.env.local` fica ignorado pelo Git.

## Dados e segurança

A aplicação usa a sessão do Supabase Auth e as políticas de segurança por linha (RLS) existentes. Ela não inclui dados reais do Minhas Economias. Os dados financeiros só são consultados depois do login e dependem das políticas de acesso do Supabase.

## Hospedagem

A hospedagem ainda será escolhida. Este repositório guarda o código-fonte; não publica o aplicativo automaticamente.