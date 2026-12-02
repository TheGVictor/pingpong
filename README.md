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

O servidor inicia na porta `3000` e exibe o link local e o link da sua rede Wi-Fi para abrir no celular. Dados ficam salvos em `data/pingpong.db`.

## Hospedar na Vercel

O projeto já inclui [vercel.json](vercel.json) e a função serverless [api/index.js](api/index.js):

1. Suba o repositório no GitHub (ou use `npx vercel` na pasta do projeto).
2. Importe na Vercel com **Framework Preset: Other** (não precisa comando de build).
3. **Dois modos de funcionamento na Vercel:**
   - **Sem configurar banco:** funciona imediatamente usando o armazenamento local do navegador (`localStorage`), com backup **Exportar / Importar JSON**.
   - **Sincronizado entre todos os celulares (recomendado):** no painel do projeto na Vercel, vá em **Storage / Marketplace → Upstash for Redis** (plano gratuito), conecte ao projeto (define `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` ou `KV_REST_API_URL` / `KV_REST_API_TOKEN`) e faça **Redeploy**.

## Testes automatizados

```bash
npm test
```
