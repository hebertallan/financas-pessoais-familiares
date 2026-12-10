# Finanças pessoais e familiares

Aplicação web pessoal para acompanhar finanças, negócios e investimentos, usando Supabase Auth e PostgreSQL.

## O que já está disponível

- Acesso com usuário e senha do Supabase Auth.
- Painéis mensais separados em Pessoal, Negócios e Investimentos.
- Receitas, despesas e resultado mensal com confirmação manual.
- Gastos pessoais por categoria e essencialidade.
- Cadastro e edição de categorias, preservando classificações históricas.
- Lançamento manual e importação de arquivos CSV/TSV com prévia, detecção de arquivos repetidos e fila de revisão.
- Histórico de importações e download dos arquivos originais arquivados.
- Transferências, reembolsos, ajustes e retiradas fora dos totais operacionais, conforme o modelo aprovado.

## Banco de dados

O Supabase deste projeto já tem o modelo inicial, espaço financeiro, categorias e histórico aprovado. As migrações adicionais que habilitam gravação manual e importação são:

- `supabase/migrations/202612100001_create_financial_transaction.sql`
- `supabase/migrations/202612100003_csv_import_and_review.sql`

A segunda substitui a migração antiga `202612100002_csv_import_and_review.sql`.

## Executar localmente

1. Instale Node.js LTS.
2. Copie `.env.example` para `.env.local`.
3. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` com a URL e a chave pública do projeto.
4. Execute `npm install` e `npm run dev`.
5. Abra o endereço local informado pelo Vite e entre com seu usuário do Supabase.

Nunca use a senha do banco, uma chave `service_role` ou outra chave secreta no navegador ou neste repositório. A chave publicável/anon do Supabase é feita para uso no cliente; o acesso aos dados deve permanecer protegido pelas políticas RLS.

## Publicar no GitHub Pages

O repositório inclui uma publicação automática a cada atualização de `main`.

1. Em **Settings → Secrets and variables → Actions → Variables**, crie:
   - `VITE_SUPABASE_URL`: URL do projeto Supabase.
   - `VITE_SUPABASE_ANON_KEY`: chave publicável/anon do Supabase.
2. Em **Settings → Pages**, escolha **GitHub Actions** como fonte. No plano gratuito atual, o repositório precisa ser público para habilitar Pages.
3. Depois da publicação, a aplicação ficará em `https://hebertallan.github.io/financas-pessoais-familiares/`.
4. No Supabase, inclua esse endereço em **Authentication → URL Configuration → Redirect URLs** e ajuste **Site URL** para o mesmo endereço, para que os links de redefinição de senha retornem ao aplicativo.

O site publicado é acessível publicamente, mas as telas de dados exigem autenticação. As consultas usam a sessão do Supabase e dependem das políticas RLS do banco. Não coloque dados reais ou credenciais secretas no código do site.

## Dados e segurança

Nenhum extrato ou lançamento do Minhas Economias foi adicionado ao repositório. O histórico validado fica no banco do Supabase. Antes de usar a aplicação em produção, confirme que as políticas RLS restringem cada consulta e gravação aos membros autorizados do espaço financeiro.
