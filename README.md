# Barbearia Souza — Agendamento Online

Sistema completo de agendamento online para barbearia premium — Fullstack (Node.js + Express + TypeScript + Prisma + SQLite) com frontend HTML5/CSS3/Vanilla JS ES6+. Clube VIP com assinaturas recorrentes (Mercado Pago Preapproval), pagamento Pix com proteção anti-overbook, painel admin em tempo real (SSE), busca global com debounce, paginação, exportação CSV, notificações por e-mail/SMS e efeitos sonoros de UI.

> Sistema de design **Dark / Luxe Barber** (preto, grafite, acentos dourado/âmbar, tipografia moderna).

---

## 1. Sumário

- Wizard de 4 etapas para o cliente (Serviço → Profissional → Data/Hora → Confirmação)
- Painel administrativo `/admin` com filtros, badges de status, busca, paginação, exportação CSV e atualização em tempo real via SSE
- API REST versionada (`/api/v1/*`)
- Validação com **Zod**, tratamento centralizado de erros e códigos HTTP corretos (200/201/400/401/403/404/409/429/500)
- Regra crítica: **impede conflito de horário (overbook)** para o mesmo barbeiro (transação atômica + UPDATE condicional)
- Cálculo dinâmico de horários livres respeitando expediente (Seg-Sex 17h-23h, Sáb-Dom 09h-22h)
- **Segurança anti-spam / anti-força-bruta**: rate limiting por IP no cadastro (3/24h) e no login (5/15min), blindagem de mass assignment (campo `role` jamais exposto ao cliente), senhas com hash bcrypt
- **Clube VIP**: assinaturas recorrentes Mercado Pago (Preapproval) com montagem dinâmica de plano ( Mensal / Trimestral + serviços selecionados, preço calculado no backend), cota de 1 corte/semana, downgrade automático em inadimplência
- **Pagamento Pix**: draft → confirmação → pending + PAID (proteção anti-overbook pós-pagamento via UPDATE condicional `WHERE NOT EXISTS`)
- **Tempo Real (SSE)** no painel admin e na área "Meus Agendamentos" do cliente (EventSource nativo com fallback para polling e refresh preemptivo de token)
- **Efeitos sonoros de UI** (clique sutil, tesoura ao confirmar, chime no sucesso, grave ao voltar)
- **UI Premium**: glassmorphism, animações de hover/escala, transições fade-in entre etapas, spinners, canvas de feixes dourados em background, menu dropdown minimalista no admin

---

## 2. Stack

| Camada       | Tecnologia                                                  |
|--------------|------------------------------------------------------------|
| Backend      | Node.js + Express + TypeScript                             |
| ORM          | Prisma (SQLite via `prisma/dev.db` — fácil troca para Postgres via `DATABASE_URL`) |
| Validação    | Zod                                                        |
| Pagamento    | **Mercado Pago** (SDK oficial `mercadopago`) — Pix + Preapproval (assinaturas) |
| Frontend     | HTML5 semântico + Tailwind CSS (CDN) + Vanilla JS ES6+ fetch |
| Segurança    | helmet, cors, bcryptjs, **express-rate-limit** por IP, JSON body limits, escape HTML no admin, `trust proxy` |
| Tempo Real   | **SSE** (Server-Sent Events) nativo do Express — sem libs, fallback para polling |

> **Sem frameworks pesados (React/Vue) e sem libs de tabelas.** Apenas Node/Express/Prisma no backend e Vanilla JS + Tailwind no frontend.

---

## 3. Estrutura de pastas

```
barberbooking/
├── prisma/
│   ├── schema.prisma              # modelo de dados
│   ├── seed.ts                    # 5 serviços + 1 barbeira + admin + 2 planos VIP
│   ├── dev.db                     # banco SQLite (gerado)
│   └── migrations/                # migrations automáticas do Prisma
├── src/
│   ├── config/
│   │   ├── dotenv.ts              # preload oficial do dotenv (primeiro import)
│   │   ├── env.ts                 # getters reativos p/ MERCADOPAGO_* + snapshot das demais
│   │   └── prisma.ts              # singleton do PrismaClient
│   ├── controllers/               # lógica HTTP (cada handler envolto por `wrap`)
│   │   ├── serviceController.ts
│   │   ├── barberController.ts
│   │   ├── availabilityController.ts
│   │   ├── appointmentController.ts        # + SSE admin + export CSV
│   │   ├── paymentController.ts            # Pix + verify + webhook
│   │   ├── subscriptionController.ts       # Clube VIP + webhook
│   │   ├── authController.ts               # admin login/refresh/logout
│   │   └── clientAuthController.ts         # client register/login/me/phone/password + SSE
│   ├── middleware/
│   │   ├── auth.ts                # requireAuth / requireClient / optionalClient (token via header OU ?token= p/ SSE)
│   │   ├── errorHandler.ts        # AppError → status / ZodError → 400 / 500 fallback
│   │   ├── notFound.ts
│   │   └── rateLimiter.ts         # 3/24h cadastro + 5/15min login
│   ├── services/                  # regras de negócio (testáveis isoladamente)
│   │   ├── serviceService.ts
│   │   ├── barberService.ts
│   │   ├── availabilityService.ts
│   │   ├── appointmentService.ts          # create + promoteDraft + update + list paginada + CSV
│   │   ├── paymentService.ts              # MP Pix + verifyCredentials (diagnóstico estruturado)
│   │   ├── subscriptionService.ts         # MP Preapproval + cota + webhook seguro
│   │   ├── planService.ts                 # cálculo de preço (combo + ciclo)
│   │   ├── authService.ts
│   │   ├── clientService.ts
│   │   ├── tokenService.ts                # JWT + refresh rotacionado (uno-use, hash bcrypt)
│   │   ├── realtime.ts                    # Set<listener> + broadcast + attachSSEStream + heartbeat
│   │   └── notificationService.ts         # SMTP (nodemailer) + SMS (Twilio) opcionais
│   ├── routes/
│   │   └── index.ts                       # roteador da API v1
│   ├── utils/
│   │   ├── AppError.ts                    # erro com statusCode HTTP
│   │   ├── time.ts                        # expediente por dia da semana + overlaps
│   │   └── validators.ts                  # schemas Zod (criar appt, login, etc.)
│   ├── public/                            # frontend estático servido pelo Express
│   │   ├── css/app.css
│   │   ├── js/
│   │   │   ├── shared.js                  # $ / $$ / escapeHtml / maskPhone / toast / createAuth
│   │   │   ├── audio.js                   # AudioService (efeitos de UI)
│   │   │   ├── background.js              # canvas tribal dourado
│   │   │   ├── login.js                   # login admin
│   │   │   ├── auth.js                    # login/cadastro/área cliente + SSE cliente
│   │   │   ├── admin.js                   # painel admin (busca, paginação, SSE, dropdown)
│   │   │   └── app.js                     # wizard de agendamento + Clube VIP + Pix
│   │   ├── index.html
│   │   ├── admin.html
│   │   └── login.html
│   └── server.ts                  # app Express + listen + preload dotenv
├── tests/                         # Vitest (services isolados com mocks do Prisma)
├── package.json
├── tsconfig.json
├── .env / .env.example
└── README.md
```

---

## 4. Modelo de dados (Prisma)

### `Service` — serviços avulsos
| Campo | Tipo | Descrição |
|-------|------|-----------|
| `id` | UUID | PK |
| `title` | String | nome (ex: "Cabelo") |
| `price` | Float | preço unitário em BRL |
| `duration_minutes` | Int | duração base para cálculo de slots |
| `description` | String | descrição exibida no card |
| `is_combo` | Boolean | `true` = pacote (ex: "Cabelo + Barba") — não aparece no Clube VIP |
| `created_at` | DateTime | |

### `Barber` — profissionais
| Campo | Tipo |
|-------|------|
| `id` | UUID |
| `name` | String |
| `specialty` | String |
| `avatar_url` | String? |
| `is_active` | Boolean |

### `AdminUser` — login do painel admin
| Campo | Tipo |
|-------|------|
| `id` | UUID |
| `username` | String @unique |
| `password` | String (hash bcrypt) |
| `name` | String |
| `role` | String (`admin` \| `manager`) |
| `is_active` | Boolean |

### `Client` — clientes do site
| Campo | Tipo |
|-------|------|
| `id` | UUID |
| `name` | String |
| `email` | String @unique |
| `password` | String (hash bcrypt) |
| `phone` | String? |
| `role` | String (`Membro` \| `VIP`) — upgrade automático via webhook MP |
| `created_at` | DateTime |

### `Appointment` — agendamentos
| Campo | Tipo | Descrição |
|-------|------|-----------|
| `id` | UUID | PK |
| `client_name` | String | snapshot do nome do cliente no momento do booking |
| `client_phone` | String | snapshot do telefone |
| `client_id` | String? | FK opcional (anônimo se null) |
| `service_id` | String | FK → Service (onDelete: Restrict) |
| `barber_id` | String | FK → Barber (onDelete: Cascade) |
| `start_time` | DateTime | |
| `end_time` | DateTime | calculado: start + service.duration_minutes |
| `status` | String | `draft` \| `pending` \| `confirmed` \| `completed` \| `cancelled` |
| `payment_method` | String | `ONLINE` \| `IN_PERSON` \| `SUBSCRIPTION` |
| `payment_status` | String | `PENDING` \| `PAID` \| `REFUNDED` |
| `quota_week_key` | String? | `"2026-W34"` ISO week — controle de cota VIP |
| `created_at` | DateTime | |

Índices: `[barber_id, start_time, end_time]`, `[start_time]`, `[client_id]`, `[payment_status]`, `[quota_week_key]`.

### `RefreshToken` — sessões admin/cliente
| Campo | Tipo |
|-------|------|
| `id` | UUID |
| `token` | String @unique (hash bcrypt do refresh bruto) |
| `kind` | String (`admin` \| `client`) |
| `subject_id` | String |
| `expires_at` | DateTime |
| `revoked` | Boolean |
| `created_at` | DateTime |

### `SubscriptionPlan` — templates do Clube VIP
| Campo | Tipo | Descrição |
|-------|------|-----------|
| `id` | UUID | PK |
| `name` | String | "VIP Mensal" / "VIP Trimestral" |
| `plan_cycle` | String | `MENSAL` \| `TRIMESTRAL` |
| `description` | String? | |
| `duration_days` | Int | 30 (mensal) ou 90 (trimestral) |
| `discount_pct` | Float | desconto aplicado no ciclo (0.10 = 10% OFF no trimestral) |
| `is_active` | Boolean | soft-delete |
| `sort_order` | Int | ordem de exibição |
| `created_at` | DateTime | |

### `ClientSubscription` — assinatura ativa de um cliente
| Campo | Tipo | Descrição |
|-------|------|-----------|
| `id` | UUID | PK |
| `client_id` | String | FK → Client |
| `plan_id` | String | FK → SubscriptionPlan |
| `service_ids` | String (JSON array) | serviços selecionados na montagem |
| `service_names` | String (JSON array) | nomes (auditoria / display) |
| `calculated_price` | Float | preço final validado no backend |
| `mp_preapproval_id` | String? @unique | ID da preapproval no MP |
| `mp_init_point` | String? | URL de checkout no MP |
| `status` | String | `pending` \| `authorized` \| `cancelled` \| `expired` |
| `started_at` / `expires_at` / `cancelled_at` | DateTime? | ciclo de vida |
| `created_at` | DateTime | |

Índices: `[client_id]`, `[plan_id]`, `[status]`.

---

## 5. Autenticação (JWT access + refresh)

O sistema usa **access token JWT curto** (15 min, default `JWT_ACCESS_EXPIRES_IN`) e **refresh token longo** (7 dias, `JWT_REFRESH_EXPIRES_IN`) persistido em banco (tabela `refresh_tokens`, hash bcrypt). No login o cliente recebe ambos:

```json
{
  "success": true,
  "data": {
    "access_token": "...",
    "refresh_token": "...",
    "expires_at": 1699999999000,
    "user": { "id": "...", "username": "admin", "name": "Administrador", "role": "admin" }
  }
}
```

- Rotas `/api/v1/admin/*` (exceto `/auth/login` e `/auth/refresh`) exigem `Authorization: Bearer <access_token>` (claim `kind=admin`).
- Rotas `/api/v1/client/*` exigem access token (claim `kind=client`).
- Quando o access expira, o front chama `/auth/refresh` (admin) ou `/client/refresh` (cliente) enviando `{ "refresh_token": "..." }` e recebe novo par — **rotação uno-use**: refresh antigo é revogado.
- **SSE (Server-Sent Events)**: a API `EventSource` do navegador não suporta headers custom. O middleware `requireAuth`/`requireClient` aceita token em `Authorization` (REST) **ou** em `?token=` (exclusivo para SSE em `/admin/stream` e `/client/stream`).

```bash
# Login admin
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Souzagomes211!"}'

# Refresh de um access expirado
curl -X POST http://localhost:3000/api/v1/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refresh_token":"<refresh recebido no login>"}'

# Rota protegida
curl http://localhost:3000/api/v1/admin/appointments \
  -H "Authorization: Bearer <access_token>"
```

> Usuário admin criado pelo seed: **`admin` / `Souzagomes211!`** (troque em produção).
> Cliente demo: **`joao@exemplo.com` / `Cliente@123`** (troque em produção).

### Política de senha forte (cliente)

O cadastro do cliente exige senha forte:
- Mínimo 8 caracteres
- 1 letra minúscula
- 1 letra maiúscula
- 1 número
- 1 caractere especial (`!@#$%&*`)

O frontend mostra medidor de força em tempo real durante o cadastro (em `auth.js`).

---

## 6. API REST — Rotas

### 6.1 Serviços, Barbeiros, Disponibilidade (públicas)

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/api/v1/services` | Lista serviços cadastrados (preço ascendente) |
| GET | `/api/v1/barbers` | Lista barbeiros ativos |
| GET | `/api/v1/availability?barber_id=&service_id=&date=YYYY-MM-DD` | Retorna slots livres dinamicamente |

### 6.2 Agendamentos (cliente)

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/v1/appointments` | opcional (vincula `client_id` se logado) | Cria agendamento. `payment_method=ONLINE` cria como `draft` (não consome agenda); `IN_PERSON` cria como `pending`; `SUBSCRIPTION` cria como `pending` + `PAID` (cota VIP validada) |

### 6.3 Pagamentos (Pix)

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| GET | `/api/v1/payments/verify` | pública | Diagnóstico isolado das credenciais MP (`OK`/`INVALID_TOKEN`/`POLICY_UNAUTHORIZED`/`PENDING_PRODUCTION_ACTIVATION`/`NO_TOKEN`/`UNKNOWN_ERROR`) — sem criar cobrança |
| POST | `/api/v1/payments/pix` | pública | Gera cobrança Pix para um draft. Body: `{ appointment_id, transaction_amount, description, payer_*? }`. Retorna `{ payment_id, qr_code, qr_code_base64, status, expires_at? }` |
| POST | `/api/v1/payments/confirm` | pública | Confirma pagamento Pix. Body: `{ appointment_id, payment_id }`. Consulta o status real no MP; se `approved`, promove draft→pending (UPDATE atômico com `WHERE NOT EXISTS conflito`). 409 se outro pagamento já tomou o horário |
| POST | `/api/v1/payments/webhook` | pública (assinada pelo MP) | Webhook do MP — placeholder pronto: chama `promoteDraftToPending()` que dispara broadcast SSE automaticamente |

### 6.4 Clube VIP (assinaturas)

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| GET | `/api/v1/plans` | pública | Lista planos ativos (`Mensal`/`Trimestral`) |
| POST | `/api/v1/subscriptions/preapproval` | client | Cria assinatura no MP. Body: `{ plan_id, service_ids[], payer_email? }`. Backend calcula preço (combo 5% + ciclo trimestral 10% OFF) e retorna `{ subscription_id, mp_preapproval_id, init_point, status }` |
| GET | `/api/v1/subscriptions/me` | client | Assinaturas do cliente logado |
| POST | `/api/v1/subscriptions/quota` | client | Verifica cota (1 corte/semana). Body opcional: `{ appointment_date: ISO }`. Retorna `{ allowed, reason?, plan_name?, week_key? }` |
| POST | `/api/v1/subscriptions/webhook` | pública (assinada pelo MP) | Webhook do MP para assinaturas — ativa/cancela/renova. **Localiza a assinatura correta via `external_reference`** (`sub_<clientId>_<planId>`) — nunca faz downgrade em massa |

### 6.5 Admin (painel administrativo)

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/v1/auth/login` | pública (rate-limited 5/15min IP) | Login admin |
| POST | `/api/v1/auth/refresh` | pública | Renova access token (rotaciona refresh) |
| POST | `/api/v1/auth/logout` | admin | Revoga refresh tokens |
| GET | `/api/v1/admin/barbers` | admin | Lista TODOS os barbeiros (helper do painel) |
| GET | `/api/v1/admin/appointments` | admin | Listagem paginada + busca global. Query: `date` \| `range=upcoming` \| `barber_id` \| `status` \| `search` \| `page` \| `limit`. Retorna `{ data, pagination: { page, limit, totalRecords, totalPages } }` |
| PATCH | `/api/v1/admin/appointments/:id` | admin | Atualiza status (`pending`/`confirmed`/`completed`/`cancelled`). Concluir (`completed`) implica `payment_status=PAID` se era `PENDING` |
| GET | `/api/v1/admin/export` | admin | Exporta CSV (Excel-compatível UTF-8 BOM) de TODOS os registros match dos filtros (ignora paginação) |
| GET | `/api/v1/admin/stream` | admin (`?token=`) | SSE — eventos de mudança (criação, pagamento, status) em tempo real |

### 6.6 Cliente (área do site)

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/v1/client/register` | pública (rate-limited 3/24h IP) | Cadastro (allowlist estrita — `role` jamais aceito do body) |
| POST | `/api/v1/client/login` | pública (rate-limited 5/15min IP) | Login |
| POST | `/api/v1/client/refresh` | pública | Renova access (rotaciona refresh) |
| POST | `/api/v1/client/logout` | client | Revoga refresh tokens |
| GET | `/api/v1/client/me` | client | Dados do cliente logado (`select` sem password) |
| GET | `/api/v1/client/appointments` | client | Agendamentos do cliente logado |
| PUT | `/api/v1/client/phone` | client | Atualiza telefone |
| PUT | `/api/v1/client/password` | client | Redefine senha (exige senha atual) |
| GET | `/api/v1/client/stream` | client (`?token=`) | SSE — eventos dos próprios agendamentos (filtro multi-tenant por `clientIdFilter`) |

### 6.7 Exemplo de body (POST `/appointments`)

```json
{
  "client_name": "João Silva",
  "client_phone": "(11) 99999-9999",
  "service_id": "UUID",
  "barber_id": "UUID",
  "start_time": "2026-08-25T20:00:00.000Z",
  "payment_method": "IN_PERSON"
}
```

`payment_method` é opcional (default `IN_PERSON`). Valores: `"ONLINE"` (Pix — cria draft), `"IN_PERSON"` (paga no salão — cria pending), `"SUBSCRIPTION"` (Clube VIP — valida cota e cria pending + PAID).

### 6.8 Códigos de status HTTP

| Código | Quando |
|--------|--------|
| 200 | GET/PATCH OK |
| 201 | POST (criação) |
| 400 | Validação Zod / horário fora expediente / data passada / payload inválido |
| 401 | Token ausente/expirado/inválido (admin e cliente) |
| 403 | Cota do Clube VIP excedida / `POLICY_UNAUTHORIZED` do MP |
| 404 | Recurso não encontrado (serviço/barbeiro/agendamento) |
| 409 | Conflito de horário (overbook) — checagem atômica ou UPDATE condicional |
| 429 | Limite de taxa excedido (rate limit de cadastro/login por IP) |
| 500 | Erro interno não tratado / credencial de pagamento ausente |
| 502 | Falha ao consultar Mercado Pago |

---

## 7. Instalação e execução

Pré-requisitos: **Node.js >= 18**.

```bash
# 1. Instalar dependências
npm install

# 2. Criar o banco e aplicar migrations
npx prisma migrate dev --name init

# 3. Popular com dados iniciais (5 serviços + 1 barbeira + admin + 2 planos VIP)
npm run seed

# 4. Rodar em desenvolvimento (hot reload)
npm run dev
```

Acesse:
- Cliente:  http://localhost:3000
- Admin:    http://localhost:3000/admin
- Login:    http://localhost:3000/login
- API:      http://localhost:3000/api/v1/services

### Scripts disponíveis

| Script            | Ação                                                      |
|-------------------|-----------------------------------------------------------|
| `npm run dev`     | Servidor em modo desenvolvimento com reload (ts-node-dev) |
| `npm run build`   | Compila TypeScript para `dist/` + copia `src/public/**/*` |
| `npm start`       | Executa o build de produção (`dist/server.js`)             |
| `npm run seed`    | Popula o banco (serviços, barbeira, admin, planos VIP)    |
| `npm run migrate` | Cria/aplica migration inicial                             |
| `npm run generate`| Regenera o Prisma Client após mudanças no schema          |
| `npm run studio`  | Abre o Prisma Studio (UI do banco)                        |
| `npm test`        | Roda a suite Vitest uma vez                                |
| `npm run test:watch` | Vitest em modo watch                                    |

### Testes automatizados (Vitest)

```bash
npm test
```

Cobre lógica de `availabilityService`, `appointmentService` (criação, overbook, expediente, paginação, CSV), `validators` (Zod), `utils/time`, `rateLimiter` e `notificationService`. Os services são testados isoladamente com mocks do PrismaClient (sem banco real).

---

## 8. Variáveis de ambiente (.env)

Copie `.env.example` para `.env` e ajuste conforme necessário. As variáveis `MERCADOPAGO_*` são lidas via **getters reativos** em `src/config/env.ts` — sempre refletem o `process.env` em runtime, mas o `dotenv.config()` só roda no startup, então **reinicie o servidor após editar o `.env`**.

```env
# === Ambiente ===
NODE_ENV=development
PORT=3000

# === Banco de dados ===
# SQLite (dev local): "file:./dev.db"
# Postgres (prod):    "postgresql://user:pass@host:5432/db?schema=public"
DATABASE_URL="file:./dev.db"

# === Expediente (legado, mantido por compat — a lógica real está em src/utils/time.ts) ===
# Seg-Sex: 17h-23h | Sáb-Dom: 09h-22h (horas em UTC)
BUSINESS_HOUR_START=08:00
BUSINESS_HOUR_END=19:00

# === JWT (autenticação admin + cliente) ===
# Gere chaves fortes em produção: `openssl rand -hex 32`
JWT_SECRET=altere-esta-chave-em-producao-min-32-caracteres
JWT_REFRESH_SECRET=altere-esta-refresh-chave-em-producao-min-32-chars
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
# Legado (acesso longo) — mantido p/ compat de imports
JWT_EXPIRES_IN=8h

# === Mercado Pago (Pix + Assinaturas) ===
# Obtenha em: https://www.mercadopago.com/developers/panel/app
# Access Token de PRODUÇÃO (APP_USR-...) cobra de verdade; TEST-... é sandbox.
# Se vazio, o backend opera em modo MOCK (QR Code placeholder p/ dev).
MERCADOPAGO_ACCESS_TOKEN=APP_USR-...
# Public Key (usada em frontend para checkout transparente — NÃO usada pelo backend atual)
MERCADOPAGO_PUBLIC_KEY=APP_USR-...
# Client ID / Client Secret (úteis p/ futuro OAuth/HMAC webhook — não usados atualmente)
MERCADOPAGO_CLIENT_ID=
MERCADOPAGO_CLIENT_SECRET=
# URL do webhook que recebe notificações de pagamento (de preferência HTTPS em prod)
# MERCADOPAGO_NOTIFICATION_URL=https://seudominio.com/api/v1/payments/webhook

# === URL pública do frontend ===
# MP EXIGE URL absoluta válida com http:// ou https://.
# Dev:  http://localhost:3000
# Prod: https://seudominio.com (obrigatoriamente https://)
# Se localhost, o backend usa placeholder público válido para o MP aceitar (e loga warning).
CLIENT_BACK_URL=http://localhost:3000

# === Notificações (opcionais — sem credenciais, apenas log informativo) ===
# SMTP_HOST=smtp.gmail.com
# SMTP_PORT=587
# SMTP_USER=
# SMTP_PASS=
# SMTP_FROM="Barbearia Souza <no-reply@barbearia.com>"
# TWILIO_ACCOUNT_SID=
# TWILIO_AUTH_TOKEN=
# TWILIO_FROM=+1555123456
```

> **Diagnóstico de credenciais MP**: após editar `.env` e reiniciar, rode `curl http://localhost:3000/api/v1/payments/verify` para obter classificação estruturada (`OK`, `INVALID_TOKEN`, `POLICY_UNAUTHORIZED`, `PENDING_PRODUCTION_ACTIVATION`, `NO_TOKEN`, `UNKNOWN_ERROR`) com recomendação de ação.

---

## 9. Regras de negócio críticas

1. **Disponibilidade**: percorre a grade de 15 min dentro do expediente (Seg-Sex 17h-23h, Sáb-Dom 09h-22h), descartando horários onde o serviço (com sua duração) sobrescreve um agendamento pendente/confirmado. Cancelados liberam o horário.
2. **Anti-overbook na criação**: checagem de conflito (`findMany` status in `[pending, confirmed]`) + inserção rodam **dentro da mesma transação Prisma** (`prisma.$transaction(async (tx) => { ... })`). SQLite single-writer = garantia total. Para Postgres em produção, elevar `isolationLevel: "Serializable"`.
3. **Anti-overbook no pagamento Pix (promote draft)**: como `draft`s não entram na checagem de conflito, dois Pix codes podem existir para o mesmo slot. Ao confirmar pagamento, `promoteDraftToPending` executa UPDATE condicional atômico em SQL cru:
   ```sql
   UPDATE "appointments" SET status='pending', payment_status='PAID'
   WHERE id = :id AND status='draft'
     AND NOT EXISTS (
       SELECT 1 FROM "appointments" AS a2
       WHERE a2.barber_id = "appointments".barber_id
         AND a2.id <> "appointments".id
         AND a2.status IN ('pending','confirmed')
         AND a2.start_time < "appointments".end_time
         AND a2.end_time   > "appointments".start_time
     )
   ```
   Se afetar 0 linhas → outro pagamento venceu a corrida → 409 (cliente deve ser reembolsado manualmente).
4. **Draft = "Aguardando Pix"**: cliente gera QR → `status=draft` (não consome agenda). Confirma pagamento → `pending` + `PAID` (consome agenda).
5. **Cota VIP (1 corte/semana)**: `checkQuotaAvailability` consulta assinatura `status="authorized"` + conta `appointments` com `payment_method="SUBSCRIPTION"` + `quota_week_key` (ISO week `"2026-W34"`). Se ≥1, bloqueia com 403.
6. **Webhook assinaturas seguro (B2)**: ao receber `"payment" status="rejected"` do MP, **localiza a assinatura específica via `external_reference`** (`sub_<clientId>_<planId>`) — só faz downgrade do cliente pagador, nunca em massa.
7. **Renovação automática (B3)**: ao receber `"payment" status="approved"`, renova `expires_at` (+30/+90 dias) da assinatura correta e mantém `role=VIP`.

---

## 10. Segurança

- `helmet` ativo (CSP desativado apenas para permitir Tailwind CDN no frontend).
- `cors` configurável (liberar por env em produção se necessário).
- **Escape HTML no painel admin** via `escapeHtml(s)` (processa `&`, `<`, `>`, `"`, `'`).
- Senhas (admin e cliente) com hash **bcrypt** (10 rounds).
- Rotas admin protegidas por **JWT** — access curto (15min) + refresh rotacionado (uno-use, persistido com hash bcrypt em `refresh_tokens`).
- **Rate limiting por IP** no cadastro (3/24h) e login admin+cliente (5/15min) via `express-rate-limit`.
- **Blindagem de Mass Assignment**: cadastro de cliente rejeita implicitamente campos não previstos (Zod allowlist + payload manual). O modelo `Client` não aceita `role` do body — só o webhook do MP promove para `VIP`.
- Refresh tokens com hash bcrypt — vazamento do banco não é imediatamente usável.
- **Selects Prisma explícitos** (`CLIENT_PUBLIC_SELECT`) garantem que o hash bcrypt nunca transita em memória fora dos fluxos controlados de login/senha.
- `app.set("trust proxy", 1)` ativo: atrás de nginx/Render o Express enxerga o IP real em `req.ip` (cabeçalho `X-Forwarded-For`).
- Em produção, troque `JWT_SECRET`, `JWT_REFRESH_SECRET` e a senha do admin padrão.
- **SSE multi-tenant**: clientes só recebem eventos dos próprios agendamentos via `clientIdFilter` no `realtime.ts`.

### 10.1 Rate Limiting

| Limiter | Rota | Limite | Mensagem 429 |
|---------|------|--------|--------------|
| `registerLimiter` | `POST /api/v1/client/register` | 3 cadastros/IP/24h | "Limite de contas excedido para esta rede. Tente novamente amanhã." |
| `loginLimiter` | `POST /api/v1/auth/login` + `POST /api/v1/client/login` | 5 tentativas/IP/15min | "IP bloqueado temporariamente por excesso de tentativas. Tente novamente em 15 minutos." |

Store em memória — perfeito para single-instance. Para deploy multi-instância (PM2 cluster, k8s), troque por `rate-limit-redis` (`REDIS_URL`).

---

## 11. Tempo Real — SSE (Server-Sent Events)

### 11.1 Estratégia

SSE foi escolhido em vez de WebSocket: nativo do Express (sem libs), unidirecional (server→client, perfeito para o painel que só recebe), `EventSource` nativo do navegador reconecta sozinho, passa por proxies/firewalls HTTP sem upgrade.

### 11.2 Rotas SSE

| Rota | Auth | Filtro |
|------|------|--------|
| `GET /api/v1/admin/stream` | JWT admin via `?token=` | Sem filtro (ouve TODOS os eventos) |
| `GET /api/v1/client/stream` | JWT client via `?token=` | `clientIdFilter` (só eventos dos próprios agendamentos) |

Headers obrigatórios: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no` (essencial atrás de nginx).

Heartbeat a cada 30s (`:heartbeat <ts>\n\n`) mantém a conexão viva e detecta clientes sumidos.

### 11.3 Pontos de `broadcast()` no backend

| Service | Evento `type` | Quando dispara |
|---------|---------------|----------------|
| `appointmentService.createAppointment` | `appointment:created` | Cliente cria agendamento ou draft Pix |
| `appointmentService.promoteDraftToPending` | `appointment:payment` | Cliente paga Pix (`POST /payments/confirm`) — badge muda de "Aguardando Pix" para "Pago no Site" |
| `appointmentService.updateAppointmentStatus` | `appointment:status` | Admin muda status — propaga para outros paineis admin |
| (futuro webhook MP plugado) | `appointment:payment` | Webhook MP confirma pagamento → `promoteDraftToPending` → broadcast automático |

### 11.4 UX crítica (anti-flicker)

No `admin.js` e `auth.js`:
- `cacheSignature()` — diff do cache: só re-renderiza se algo realmente mudou (evita flicker).
- `renderSoft()` — preserva scroll/modal/scrollX após re-render.
- `isInteractingWithOverlay()` — se admin está em ação (botão com spinner / diálogo aberto), eventName é shelvado e reprocessado quando o overlay fecha (via MutationObserver).
- Lock anti-reentrada `_loadInFlight` + `_silentLoading` (declarados ambos) impede que `load()` e `silentRefresh()` rodem simultaneamente.
- **Anti-travamento**: se `_loadInFlight` estiver true há mais de 10s (request pendurou), força o silentRefresh.

### 11.5 Fallback para polling

Após 5 falhas SSE consecutivas não relacionadas a auth (proxy antigo), cai para polling de 30s. Indicador "LIVE" fica âmbar em modo fallback.

### 11.6 Refresh token no `onerror` do EventSource

Access tokens são curtos (15min). Quando expiram, o servidor responde 401 e o EventSource fica em loop de reconexão. Interceptamos no `onerror`: detectamos, chamamos `refreshAdminAccess()` / `refreshClientAccess()` e recriamos o `EventSource` com novo token. Só caímos para polling após refresh falhar (sessão realmente expirada). Refresh preemptivo também roda no `startSSEWithFreshToken()` antes de abrir a conexão (se faltar <60s para expirar).

### 11.7 Deploy multi-instância

O `realtime.ts` é em memória — perfeito para single-instance. Para multi-instância (PM2 cluster / k8s), troque por Redis Pub/Sub:

```ts
import { createClient } from "redis";
const subscriber = createClient({ url: process.env.REDIS_URL });
await subscriber.connect();
await subscriber.subscribe("appointments:events", (msg) => {
  const event = JSON.parse(msg);
  listeners.forEach(l => l(event));
});
export async function broadcast(event: AppointmentEvent) {
  await publisher.publish("appointments:events", JSON.stringify(event));
}
```

---

## 12. Pagamento Pix — Fluxo end-to-end

### 12.1 Fluxo "pagamento antes de criar o agendamento definitivo"

```
[Cliente] seleciona "Pagar agora no site" (ONLINE)
   → Front mostra #pixBox (estado idle), troca botão p/ "Gerar Pix e Confirmar"

[Cliente] clica "Gerar Pix e Confirmar"
   1) POST /api/v1/appointments          → cria DRAFT (status="draft", payment_status="PENDING", NÃO bloqueia agenda)
   2) POST /api/v1/payments/pix          → gera cobrança no MP; devolve { qr_code, qr_code_base64, payment_id }
   3) Front: skeleton/spinner → QR Code (img base64) + string "Copia e Cola" (estado ready)
   4) Botão principal fica travado ("Aguardando pagamento...") — NÃO abre o modal de sucesso

[Cliente] escaneia o QR / cola a string
   → Front: aguarda o cliente clicar em "Já fiz o pagamento" (#pixPaidBtn)

[Cliente] clica "Já fiz o pagamento"
   5) POST /api/v1/payments/confirm { appointment_id, payment_id }
      Backend:
        - Consulta status real do pagamento no MP (via Payment.get(payment_id))
        - Se MP falhar/indisponível: fallback assume "approved" (defense — cliente pagou)
        - Se approved: promoteDraftToPending() → UPDATE atômico draft→pending + payment_status→PAID
        - Retorna 200 OK com appointment promovido
        - Retorna 409 se outro pagamento confirmou o mesmo slot antes
   6) Front: em 200 → abre modal "Agendamento Confirmado!" e reseta o wizard
              em 409 → toast de erro (contate a barbearia para reembolso); NÃO abre o modal

(Futuro, com webhook ativo:)
   7) Mercado Pago dispara POST /api/v1/payments/webhook → promoteDraftToPending() automático
      (após verificar status real "approved" no MP) → broadcast SSE → badge do admin muda em tempo real
```

### 12.2 Recuperação de falhas

Se o `POST /payments/pix` falhar (rede oscilou / token MP inválido / etc.), o frontend:
- Exibe estado `error` dentro de `#pixBox` com a mensagem.
- Mostra botão **"Tentar gerar o Pix novamente"** (`#pixRetryBtn`) que **reusa o agendamento já criado** (não cria um novo — evita overbook por retry).
- Mostra toast vermelho.
- **Nunca** deixa o botão principal em loading infinito (`finally` restaura).

### 12.3 Modo dev sem token (mock)

Sem `MERCADOPAGO_ACCESS_TOKEN` no `.env`, o `paymentService` retorna um QR Code mock determinístico — útil para desenvolver o layout do frontend sem credenciais. O `POST /payments/confirm` então assume `approved` automaticamente.

### 12.4 Diagnóstico de credenciais — `GET /payments/verify`

Endpoint público que faz chamada leve ao MP (`Payment.get({ id: 1 })` — ID fictício) e classifica:

| `diagnosis` | Causa | Ação |
|-------------|-------|------|
| `OK` | Token válido + aplicação autorizada (MP retorna 404 "id 1 não existe") | Tudo certo |
| `INVALID_TOKEN` | 401 com `authorization value not present` / `invalid token` | Verificar formato do `MERCADOPAGO_ACCESS_TOKEN` no `.env` (deve ser Access Token, não Public Key) |
| `POLICY_UNAUTHORIZED` | 403 com `At least one policy returned UNAUTHORIZED` | Habilitar escopo `payments`/`pix` na aplicação no painel do MP |
| `PENDING_PRODUCTION_ACTIVATION` | 403 + `causes: []` vazio | MP exige receber um "pagamento real" primeiro (catch-22) — gerar link manualmente no painel merchant, aguardar até 24h |
| `NO_TOKEN` | `.env` sem `MERCADOPAGO_ACCESS_TOKEN` | Adicionar token e reiniciar |
| `UNKNOWN_ERROR` | Outro erro | Ler `mp_message` para detalhe |

```bash
curl http://localhost:3000/api/v1/payments/verify
```

---

## 13. Clube VIP — Assinaturas Mensais + Preços Dinâmicos

### 13.1 Montagem dinâmica

O cliente escolhe o **ciclo** (Mensal / Trimestral) e marca os **serviços** que quer incluir na visita semanal. O backend **calcula o preço** (cliente nunca envia preço) em `planService.calculatePlanPrice`:

1. Soma dos preços base dos serviços selecionados (do DB `services.price`).
2. Multiplicação pelo número de semanas do ciclo:
   - Mensal: ×4 semanas
   - Trimestral: ×13 semanas
3. Desconto **Combo**: 5% OFF sobre o subtotal se 2+ serviços.
4. Desconto **Ciclo** (Trimestral): `plan.discount_pct` (default 10% OFF) — já está embutido no multiplicador/estrutura.
5. Resultado = `final_price` enviado ao MP como `transaction_amount`.

Exemplo (Cabelo R$25 + Barba R$15, Mensal):
- Base: 25 + 15 = 40
- × 4 semanas = 160 (subtotal)
- 5% OFF (combo 2+ serviços) = 8
- **Final: R$ 152,00**

### 13.2 Rotas do Clube VIP

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| GET | `/api/v1/plans` | pública | Lista planos ativos (`Mensal` / `Trimestral`) |
| POST | `/api/v1/subscriptions/preapproval` | client | Cria assinatura no MP. Body: `{ plan_id, service_ids[], payer_email? }`. Backend calcula preço e cria preapproval. Retorna `{ init_point, subscription_id }` |
| GET | `/api/v1/subscriptions/me` | client | Assinaturas do cliente logado |
| POST | `/api/v1/subscriptions/quota` | client | Verifica cota (1 corte/semana) |
| POST | `/api/v1/subscriptions/webhook` | pública (assinada pelo MP) | Webhook do MP — ativa/cancela/renova assinatura |

### 13.3 Upsell premium no frontend

A seção "Clube VIP" em `index.html` foi inserida **acima do wizard de agendamento**. Cards dinâmicos (via `loadPlans()` em `app.js` → `GET /api/v1/plans`) com borda dourada dupla para o plano trimestral (badge "Mais Economia").

Botão "Montar meu Plano" abre modal com checkboxes de serviços + totalizador ao vivo (recalcula a cada marcação).

### 13.4 Cota de 1 corte por semana

`subscriptionService.checkQuotaAvailability(clientId, appointmentDate)`:
1. Busca assinatura `status="authorized"` mais recente.
2. Calcula ISO week key `"2026-W34"` da data do agendamento.
3. Conta appointments do cliente com `payment_method="SUBSCRIPTION"` + `quota_week_key` + status `[pending, confirmed, completed]`.
4. Se ≥ 1, bloqueia com 403.

Ao criar um appointment com `payment_method="SUBSCRIPTION"`: status nasce `pending`, `payment_status` nasce `PAID` (a assinatura cobre), e `quota_week_key` é salvo para rastreio.

### 13.5 Webhook seguro (corrigido nesta auditoria)

O webhook `POST /api/v1/subscriptions/webhook` recebe notificações do MP sobre assinaturas e pagamentos recorrentes. Após correção do bug B2 (vide Seção 16), ele:

- **Para evento `"preapproval"` status=`authorized`**: ativa a assinatura + upgrade `role` do cliente → `VIP` + define `expires_at` (+30/+90 dias).
- **Para evento `"preapproval"` status=`cancelled`/`expired`**: suspende a assinatura + downgrade `role` → `Membro`.
- **Para evento `"payment"` status=`rejected`/`cancelled`**: localiza a assinatura **específica** via `external_reference` (`sub_<clientId>_<planId>`) retornado pelo MP e faz downgrade **somente do cliente pagador** — nunca em massa.
- **Para evento `"payment"` status=`approved`**: renova `expires_at` da assinatura correta e mantém `role=VIP`.

Validação defensiva com **Zod** (`subscriptionWebhookSchema`) descarta payloads malformados sem derrubar o handler — sempre responde 200 para o MP não reenviar.

---

## 14. UI/UX Premium — Detalhes visuais

### 14.1 Animations (Tailwind + CSS)

| Classe / Padrão | Onde aplica | Efeito |
|----------------|-------------|--------|
| `.glass-card` | Form do wizard, modais | Glassmorphism: `backdrop-filter: blur(14px)` + bg translúcido + sombra interna |
| hover em `.option-card` | Seleção de serviço/barbeiro | `translateY(-3px) scale(1.015)` + brilho dourado na borda |
| hover em `.slot-btn` | Seleção de horário | `translateY(-1px) scale(1.04)` + cor dourada |
| `.step-panel.fade-in` | Transição entre etapas do wizard | `@keyframes fadeIn` (0.35s) — re-disparado via reflow forçado no `showPanel(n)` |
| `.btn-spinner` | Botões durante fetch | SVG circular girando `@keyframes spin 0.7s linear infinite` |
| `.skeleton` | Tabela do admin durante fetch | `@keyframes skeleton-pulse 1.4s` — 5 linhas pulsantes |
| `.vip-plan-card--highlighted` | Plano trimestral VIP | Borda dourada 2px + shadow glow dourado inward |

### 14.2 Canvas de feixes dourados (`background.js`)

Canvas `<canvas id="bgCanvas">` em `index.html` com `position: fixed; z-index: 0; pointer-events: none; background: #0a0a0b;`. Conteúdo fica em wrapper acima com `z-index: 1` — nunca cobre elementos clicáveis.

Efeitos: curvas tribais douradas que nascem das bordas, fluem organicamente via Bézier quadrática, deixam rastro suave e desaparecem com fade. Configurado para sutil (`opacity: 0.50`, `glow: 18`, `maxStrands: 6`). Cap de `devicePixelRatio` em 2, pausa em aba ociosa (`visibilitychange`), respeita `prefers-reduced-motion`.

Desativar (4 formas): comentar `<script src="/js/background.js">` no HTML, `<body data-bg-canvas="off">`, `localStorage.setItem("bg_canvas_off", "1")`, ou ativar `prefers-reduced-motion` no SO.

### 14.3 Painel Admin — Layout limpo + Dropdown

- **Header**: indicador "🟢 LIVE" (SSE ativo) pulsante; sem botão "Atualizar" (ocioso — tudo em tempo real).
- **Filtros**: grid `sm:grid-cols-4 gap-3 items-end` (botão "Limpar filtros" alinhado à base dos inputs).
- **Stats**: grid assimétrico `lg:grid-cols-4` com **Faturamento** em `lg:col-span-2` (bg gradient dourado, borda `luxe-gold/40`, texto `text-3xl text-luxe-gold`) — âncora visual.
- **Tabela**: 7 colunas (Cliente, Contato, Serviço, Barbeiro, Horário, **Status Geral** unificada, Ações). Coluna "Status Geral" tem badge principal + subtítulo financeiro em `text-xs text-luxe-muted/70` (ex: "Pago no site", "Pix pendente", "Pagar no salão").
- **Ações**: dropdown minimalista de 3 pontinhos (`<svg>` com 3 `<circle>`) — menu flutuante com **Confirmar / Concluir / Reabrir / Cancelar**. Click fora fecha, ESC fecha, só um aberto por vez. Itens `disabled` ganham `opacity-30 cursor-not-allowed` (ex: não confirmar um `draft` ainda não pago).
- **Busca global**: input com ícone lupa + spinner SVG durante debounce (300ms) + fetch.
- **Paginação**: `Anterior / Numeração / Próxima` com janela de 5 + elipses, aria-labels em todos os botões.
- **Empty State**: card centralizado com ícone lupa + mensagem + botão "Limpar todos os filtros".
- **Export CSV**: botão "Exportar Relatório" — Banco de Blob + `<a download>` com nome `agendamentos_YYYY-MM-DD.csv`.

### 14.4 Área do Cliente — "Meus Agendamentos"

Lista renderizada via `auth.js`, com tradução visual de status (cliente nunca lê `DRAFT/PENDING/PAID` em inglês — vê "Aguardando Pagamento", "Confirmado (Pago)", "Agendamento Confirmado", "Pendente (Pagar no Salão)", "Concluído", "Cancelado", "Reembolsado"). Indicador `🟢 LIVE` no canto direito da lista (SSE cliente). Drafts são filtrados (cliente não vê "rascunhos fantasmas" de QRs abandonados).

### 14.5 Efeitos sonoros

`audio.js` — `AudioService` global (`window.audio`). Sons curtos e sutis (clique de seleção, tesoura ao confirmar, chime no sucesso, grave ao voltar). Anti-overlap (`pause()` + `currentTime=0`). Muto toggle persistido em `localStorage` (`bs_sound_muted`). Fallback silencioso se arquivo MP3 faltar. Arquivos vão em `src/public/assets/sounds/` (não inclusos no repo — baixar de [Mixkit](https://mixkit.co/free-sound-effects/), [Pixabay](https://pixabay.com/sound-effects/) ou [Freesound](https://freesound.org/) CC0).

---

## 15. Notificações (e-mail + SMS)

Disparo automático ao confirmar agendamento (`PATCH /admin/appointments/:id` com `status=confirmed`). Providers **opcionais** — sem credenciais configuradas, apenas log informativo.

- **E-mail** (SMTP via `nodemailer`): template HTML seguindo o design Dark/Luxe com `escapeHtmlText` (corrigido nesta auditoria para entidades HTML reais — vide B4).
- **SMS** (Twilio): telefones convertidos para E.164 (assume Brasil se não houver código país).
- Idempotência por `appointmentId:confirmed` (cache em memória).
- Providers carregados via `require()` dinâmico (try/catch) — ausência de `nodemailer`/`twilio` não derruba o boot.

---

## 16. Auditoria QA Fullstack — Checklist de Bugs Corrigidos

Esta seção consolida todos os bugs identificados e corrigidos pela auditoria completa ponta a ponta.

| ID | Severidade | Arquivo | Problema | Correção |
|----|-----------|---------|----------|----------|
| **B1** | 🔴 Crítica | `src/public/js/admin.js` | **Painel admin em infinite loading**: função `silentRefresh()` referenciava `_silentLoading` em 5 lugares (linhas 1095, 1098, 1102, 1130, 1131) mas a variável **nunca foi declarada**. Em `"use strict"` isto lança `ReferenceError` ao chamar `silentRefresh()`, quebrando todo o handler de SSE e travando a tabela em "Carregando..." | Declarada `let _silentLoading = false;` junto com `_loadInFlight` e `_loadInFlightSince` |
| **B2** | 🔴 Crítica | `src/services/subscriptionService.ts` | **Downgrade em massa**: webhook `payment rejected` fazia `findMany({status:"authorized"})` + loop em TODAS as assinaturas ativas do sistema, fazendo downgrade de **todos os VIPs** quando um único pagamento recorrente falhava | Localiza assinatura específica via `external_reference` (`sub_<clientId>_<planId>`) retornado pelo MP; downgrade só do cliente pagador |
| **B3** | 🟡 Média | `src/services/subscriptionService.ts` | `payment_approved` apenas logava (não renovava `expires_at`) + log duplicado (linha colada 2x) | Renova `expires_at` (+30/+90 dias conforme plano) da assinatura correta + role=`VIP` + remove linha duplicada |
| **B4** | 🔴 Crítica | `src/services/notificationService.ts` | **XSS no template de e-mail**: `escapeHtmlText` tinha entidades HTML malformadas (`'&':'&'`, `'<':'<'`, `'>':'>'`, `'"':'quot;'`, `'\\':'#39;'`) — só a aspa simples era escapada de fato | Mapa corrigido para entidades reais OWASP: `'&':'&amp;'`, `'<':'&lt;'`, `'>':'&gt;'`, `'"':'&quot;'`, `'\\':'&#39;'` |
| **B5** | 🟢 Baixa | `src/middleware/auth.ts` | Comentário com caracteres cirílicos acidentais (`"ате access token"`) — provável colagem mal sucedida | Corrigido para `"o access token JWT"` |
| **B6/B7** | 🟡 Média | `src/controllers/subscriptionController.ts` | Webhook de assinaturas parseava body via cast `as { ... }` sem validar — payload malformado podia gerar 500 | Schema Zod `subscriptionWebhookSchema` (`.passthrough()`) com fallback 200 + log para descartar payloads inválidos sem derrubar o handler |
| **B9** | 🔴 Crítica | `src/public/js/shared.js` + `src/public/js/admin.js` | **XSS grave no painel admin**: `escapeHtml` mapeava `'&':'&'`, `'<':'<'`, `'>':'>'`, `'"':'"'` (valores idênticos às chaves) — escapava **apenas `'`**. Client-malicioso com `client_name = '<script>alert(1)</script>'` caía direto no `innerHTML` da tabela admin sem escape | Mapa corrigido para entidades OWASP (`'&':'&amp;'`, `'<':'&lt;'`, etc.) em ambos os arquivos |
| **UX-1** | 🟡 Média | `src/public/js/app.js` | Botão "Confirmar e Assinar" do Clube VIP não tratava 401 gracioso — se o token expirava entre abrir o modal e clicar em confirmar, exibia o alerta "Token invalido ou expirado" do backend | Checagem prévia de `clientToken` + tratamento de 401: fecha modal do plano → abre authModal suavemente com toast "Sua sessao expirou. Faca login para continuar." |
| **TEST-1** | 🟡 Média | `tests/appointmentService.test.ts` | 4 testes quebrados pré-existentes: `prismaMock` faltava `appointment.count` + `$transaction` em forma de array (Promise.all) + mock de `update` não retornava `start_time` (necessário para `broadcast()`) | Mock de `prisma` corrigido: adicionado `count`, `findFirst`, `client.findUnique`, `$executeRaw`, suporte a `$transaction([arr])`, mock de `update` retorna campos completos |

### Correções herdadas (já aplicadas em revisões anteriores, mantidas)

| Tema | Detalhe |
|------|---------|
| Anti-overbook na criação | Checagem + insert dentro de `prisma.$transaction(async (tx) => { ... })` — elimina race TOCTOU |
| Anti-double-book pós Pix | `promoteDraftToPending` com UPDATE condicional `WHERE NOT EXISTS(conflito)` em SQL cru |
| Vazamento de hash bcrypt | `CLIENT_PUBLIC_SELECT` em todos os fluxos que não precisam do hash para `bcrypt.compare` |
| Mass assignment blindado | Zod allowlist + payload manual no cadastro de cliente; `role` jamais aceito do body |
| Erros 401 do MP classificados | `POLICY_UNAUTHORIZED` (escopo) vs `INVALID_TOKEN` (token) vs `PENDING_PRODUCTION_ACTIVATION` (catch-22 do MP) |
| `.env` reativo | Getters em `env.ts` leem `process.env` em tempo real + preload `dotenv.ts` |
| Refresh preemptivo no SSE | `startSSEWithFreshToken()` valida `exp` antes de abrir o EventSource |

---

## 17. Melhorias futuras (sugestões)

- **Recorrência de horários** (bloqueios de almoço, feriados).
- **Deploy em container Docker + Postgres** (trocar apenas `DATABASE_URL`).
- Templates de e-mail/SMS customizáveis por evento (criado/confirmado/cancelado).
- **Multi-instância SSE**: trocar `Set<listener>` em memória por Redis Pub/Sub para propagar eventos entre instâncias.
- **Coluna `mp_payment_id` no schema**: permitir que o webhook de pagamento promova o draft automaticamente sem depender do `payment_id` recebido do front (atualmente o front envia `payment_id` no body do `/payments/confirm`).
- **Administrador criar/editar serviços e planos** via painel (atualmente via Prisma Studio).
- Painel admin: gestión de clientes VIP, métricas agregadas (faturamento real considerando todos os registros, não só a página atual).
- Renovação automática de token no `onerror` do EventSource cliente (já implementada no admin — replicar idêntico no cliente).
- Logging estruturado (pino/winston) em produção.

---

Projeto de demonstração fullstack. MIT License.
