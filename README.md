# Campeonato de Ping Pong

Sistema web **mobile-first** para registrar resultados de confrontos de ping pong, gerenciar jogadores (CRUD completo) e acompanhar a tabela do campeonato em tempo real.

## Regras padrão
- **Partida:** 1 set de **7 pontos** (configurável entre direto `7×6` ou *Vai a 2* no empate `6×6`).
- **Pontuação na tabela:** **3 pontos por vitória** (0 por derrota).
- **Critérios de desempate:**
  1. Pontos no campeonato (`PTS`)
  2. Vitórias (`V`)
  3. Confronto direto entre empatados
  4. Saldo de pontos (`SP`)
  5. Pontos marcados (`PF`)

## Jogadores iniciais cadastrados
- Gabriel Sancinetti
- Harlen Mendes
- Leonardo Magalhães
- Iuri Hidalgo
- Aneska Karina
- Bruno Grun
- João Victor

## Executar localmente
Requer **Node.js >= 22** (sem dependências externas para instalar):

```bash
npm start
```

O servidor inicia na porta `3000` e exibe o link local e o link da sua rede Wi-Fi para abrir no celular. Dados locais ficam salvos em `data/pingpong.db`.

## Hospedar na Vercel com Supabase (Postgres)

O projeto inclui [vercel.json](vercel.json), a função serverless [api/index.js](api/index.js) e o adaptador [src/supabaseStore.js](src/supabaseStore.js):

1. No painel da Vercel (**Project → Settings → Environment Variables**), adicione:
   - `SUPABASE_URL`: URL do projeto Supabase (ex.: `https://pcmzsqoritvjuiymzkjw.supabase.co`)
   - `SUPABASE_SECRET_KEY`: Secret key do projeto Supabase (`sb_secret_...` ou `service_role`, encontrada em **Project Settings → API Keys**)
2. Faça **Redeploy** na Vercel (o schema SQL em [supabase/migrations/20261202000001_init_pingpong.sql](supabase/migrations/20261202000001_init_pingpong.sql) já cria as tabelas `players`, `matches` e `settings` com os 7 jogadores).

*(Opcional: também há suporte a Upstash Redis via `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, e fallback automático em `localStorage` se nenhuma variável de nuvem estiver configurada.)*

## Testes automatizados

```bash
npm test
```
