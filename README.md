# StreamTube

Plataforma de compartilhamento de vídeos. Usuários cadastrados enviam vídeos de até 10 GiB para o próprio canal; qualquer pessoa assiste aos vídeos publicados, sem cadastro.

O repositório é um monorepo com dois subprojetos, cada um com sua própria stack Docker:

| Diretório | O que é |
|-----------|---------|
| [`nestjs-project/`](nestjs-project/) | API REST e worker de vídeos (NestJS 11, TypeORM, PostgreSQL 17) |
| [`next-frontend/`](next-frontend/) | Aplicação web e BFF (Next.js 16, React 19, Tailwind CSS 4) |

## Status

| Área | Backend | Frontend |
|------|---------|----------|
| Cadastro, confirmação de e-mail, login e logout | ✅ | ✅ |
| Recuperação de senha | ✅ | Só o pedido do e-mail; falta a tela de nova senha |
| Upload, processamento, reprodução e download de vídeos | ✅ | ⏳ |
| Gerenciamento de vídeos e canal | ⏳ | ⏳ |
| Página do vídeo, interações sociais, página inicial e busca | ⏳ | ⏳ |

O escopo de cada etapa está em [docs/project-plan.md](docs/project-plan.md).

## Arquitetura

```mermaid
flowchart LR
    browser([Navegador])

    subgraph web [next-frontend]
        next[Next.js<br/>RSC + BFF]
    end

    subgraph backend [nestjs-project]
        api[API NestJS]
        worker[Worker<br/>NestJS + FFmpeg]
        db[(PostgreSQL<br/>dados + fila pg-boss)]
        s3[(MinIO / S3)]
        mail[Mailpit / SMTP]
    end

    browser -->|mesma origem| next
    next -->|REST| api
    browser -.->|URLs assinadas| s3
    api --> db
    api -->|assina URLs, confere uploads| s3
    api --> mail
    db -->|jobs| worker
    worker -->|estado e metadados| db
    worker -->|lê o original, grava a thumbnail| s3
```

A linha tracejada mostra o fluxo previsto para a interface de vídeos, que ainda não existe. Hoje, clientes da API usam essas URLs diretamente.

Decisões que valem para o sistema todo:

- **O navegador não acessa a API.** Todo o tráfego passa por Route Handlers do Next.js, na mesma origem. O endereço da API e os tokens ficam só no servidor.
- **Arquivos de vídeo não passam pela API nem pelo BFF.** O cliente envia e lê direto do storage, por URLs assinadas e temporárias.
- **O processamento é assíncrono e isolado.** O worker é outro processo, em outro container. Com ele parado, a API continua aceitando uploads, que esperam na fila.
- **O contrato vem do OpenAPI.** Os tipos do frontend são gerados a partir da especificação exportada pelo backend.

O diagrama C4 está em [docs/diagrams/software-arch.mermaid](docs/diagrams/software-arch.mermaid), e a justificativa de cada escolha, em [docs/decisions/](docs/decisions/).

## Backend

### Módulos

O mesmo código tem dois pontos de entrada: `src/main.ts` inicia a API HTTP, e `src/worker/main.ts` inicia o worker, sem servidor HTTP.

| Módulo | Responsabilidade | API | Worker |
|--------|------------------|:---:|:------:|
| `auth` | Cadastro, login, tokens e guards globais | ✓ | |
| `mail` | E-mails transacionais (templates Handlebars) | ✓ | |
| `videos/api` | Controllers de vídeo | ✓ | |
| `users`, `channels` | Usuário e seu canal (1:1) | ✓ | ✓ |
| `videos` | Domínio de vídeos: upload, entrega e estado | ✓ | ✓ |
| `storage` | Único acesso ao S3/MinIO | ✓ | ✓ |
| `queue` | Ciclo de vida do pg-boss e definição das filas | ✓ | ✓ |
| `media` | Execução e validação de `ffprobe` e `ffmpeg` | | ✓ |
| `worker` | Consumidores das filas e varredura periódica | | ✓ |

Os controllers de vídeo ficam separados do domínio para que o worker não carregue autenticação nem e-mail.

### Ciclo de uma requisição

1. **`JwtAuthGuard`** (global): exige `Authorization: Bearer`, exceto em rotas `@Public()`. A rota de reprodução usa o `OptionalJwtAuthGuard`, que aceita anônimos mas recusa token inválido.
2. **`ThrottlerGuard`** (global): 10 requisições por minuto por IP. As rotas de vídeo têm limites próprios, e a de reprodução não tem limite.
3. **`ValidationPipe`**: valida os DTOs e recusa campos desconhecidos.
4. **Controller → service**: o controller só trata HTTP; as regras ficam nos services, que lançam subclasses de `DomainException`.
5. **Exception filters**: convertem erros de domínio e de validação em um formato único:

```json
{ "statusCode": 409, "error": "EMAIL_ALREADY_EXISTS", "message": "Email is already registered" }
```

### Dados

```mermaid
erDiagram
    users ||--|| channels : possui
    channels ||--o{ videos : publica
    users ||--o{ refresh_tokens : tem
    users ||--o{ verification_tokens : tem
```

O schema só muda por migrations (`synchronize: false`). O pg-boss usa o mesmo banco, no schema `pgboss`.

### Autenticação

- Senhas com Argon2. Tokens de refresh e de verificação são gravados apenas como hash SHA-256.
- Access token JWT de 15 minutos e refresh token de 7 dias, trocado a cada uso.
- Os refresh tokens de um login formam uma família. Reusar um token já trocado revoga a família inteira, exceto nos primeiros 10 segundos, para tolerar requisições simultâneas.

### Upload e processamento de vídeos

```mermaid
sequenceDiagram
    participant C as Cliente
    participant A as API
    participant S as Storage
    participant P as PostgreSQL
    participant W as Worker

    C->>A: POST /videos
    A->>P: cria o rascunho
    A->>S: abre o upload multipart
    A-->>C: id, tamanho e número de partes
    C->>A: POST /videos/:id/upload/part-urls
    A-->>C: URLs assinadas
    C->>S: PUT de cada parte
    C->>A: POST /videos/:id/upload/complete
    A->>S: monta o arquivo e confere o tamanho
    A->>P: estado uploaded + job, na mesma transação
    W->>P: recebe o job
    W->>S: lê metadados e um frame
    W->>S: grava a thumbnail
    W->>P: estado ready ou failed
```

O campo `processing_status` guarda o estado do vídeo:

```mermaid
stateDiagram-v2
    [*] --> pending_upload
    pending_upload --> uploading
    pending_upload --> abandoned
    uploading --> uploaded
    uploading --> abandoned
    uploading --> failed
    uploaded --> processing
    processing --> ready
    processing --> failed
```

Como o fluxo resiste a falhas:

- **Estado e job são gravados juntos.** Um adaptador faz o pg-boss inserir o job na transação aberta do TypeORM, então um nunca existe sem o outro.
- **Repetir é seguro.** Cada mudança de estado é um `UPDATE` condicionado ao estado anterior, as chaves do storage são determinísticas e cada vídeo tem no máximo um job pendente.
- **Novas tentativas.** Erros transitórios são repetidos até 3 vezes, com espera crescente. Depois disso, o job vai para a fila `video-processing-dlq` e o vídeo fica `failed`. Um arquivo inválido falha de imediato, com o motivo em `failure_code`.
- **Varredura a cada 15 minutos.** Encerra uploads abertos há mais de 24 horas, recupera os que terminaram sem confirmação e reenvia jobs perdidos.

O arquivo original é servido sem transcodificação. Por isso, só entram formatos que os principais navegadores reproduzem: MP4/MOV ou WebM, com vídeo H.264, VP8, VP9 ou AV1 e áudio AAC, MP3, Opus ou Vorbis. HEVC, padrão do iPhone, é recusado.

### Endpoints

| Método e rota | Acesso | Descrição |
|---------------|--------|-----------|
| `POST /auth/register` | Público | Cria o usuário e seu canal |
| `GET /auth/confirm-email?token=` | Público | Confirma a conta |
| `POST /auth/resend-confirmation` | Público | Reenvia o e-mail de confirmação |
| `POST /auth/login` | Público | Retorna access e refresh token |
| `POST /auth/refresh` | Público | Troca o refresh token |
| `POST /auth/forgot-password` | Público | Envia o e-mail de recuperação |
| `POST /auth/reset-password` | Público | Define a nova senha |
| `POST /auth/logout` | Logado | Revoga os refresh tokens do usuário |
| `GET /auth/me` | Logado | Dados do token atual |
| `POST /videos` | Logado | Cria o rascunho e abre o upload |
| `GET /videos/:id` | Dono | Estado e metadados |
| `POST /videos/:id/upload/part-urls` | Dono | URLs para enviar as partes |
| `GET /videos/:id/upload/parts` | Dono | Partes já enviadas, para retomar o upload |
| `POST /videos/:id/upload/complete` | Dono | Conclui o upload e enfileira o processamento |
| `DELETE /videos/:id/upload` | Dono | Cancela o upload |
| `GET /videos/:id/playback` | Público* | URL de reprodução, com suporte a `Range` |
| `GET /videos/:id/download` | Logado* | URL de download, com o nome original |

\* Vídeos publicados e prontos. O rascunho só é acessível ao dono; para os demais, a resposta é `404`, igual à de um vídeo inexistente.

## Frontend

### Camadas

| Caminho | Responsabilidade |
|---------|------------------|
| `app/` | Rotas do App Router. As páginas são React Server Components por padrão |
| `app/api/**/route.ts` | BFF: Route Handlers que repassam as chamadas à API |
| `components/ui` | Primitivos shadcn/ui sobre Radix |
| `components/auth` | Formulários e sessão. Só o que é interativo usa `"use client"` |
| `lib/api` | Cliente HTTP tipado e tipos gerados do OpenAPI |
| `lib/auth` | Sessão, renovação de tokens e tradução de erros |
| `lib/env.ts` | Variáveis de ambiente validadas com Zod |
| `mocks/` | Handlers MSW que simulam a API nos testes |

### BFF e sessão

```mermaid
sequenceDiagram
    participant F as Formulário (cliente)
    participant B as Route Handler (BFF)
    participant A as API NestJS

    F->>F: valida com Zod
    F->>B: POST /api/auth/login
    B->>A: POST /auth/login
    A-->>B: access e refresh token
    B->>B: cifra os tokens no cookie
    B-->>F: 200, sem tokens no corpo
```

- **Sessão:** os tokens ficam em um cookie cifrado pelo `iron-session`, `HttpOnly` e `SameSite=Lax`, que o JavaScript do navegador não lê. O layout raiz lê a sessão no servidor e passa aos componentes só os dados não sensíveis.
- **Isolamento do servidor:** `lib/api/upstream.ts` importa `server-only`, então usá-lo em um Client Component quebra o build. Não existe variável `NEXT_PUBLIC_*` com o endereço da API.
- **Renovação de tokens:** `withRefresh` (`lib/auth/refresh.ts`) renova a sessão após um `401` e repete a chamada, com uma única renovação por vez. Está pronto e testado, mas ainda não há rota autenticada que o use.
- **Erros:** o BFF repassa o formato de erro da API, e `lib/auth/error-mapping.ts` o converte em mensagens nos campos do React Hook Form.

### Tipos a partir do OpenAPI

```
controllers e DTOs (NestJS)
  → npm run openapi:export      gera nestjs-project/openapi.json
  → scripts/sync-openapi.sh     copia para next-frontend/openapi.json (fora do Git)
  → npm run openapi:types       gera lib/api/types.gen.ts
  → lib/api/contracts.ts        nomeia os tipos usados pelo BFF e pelos componentes
```

Os endpoints de vídeo já estão no `openapi.json` do backend, mas ainda não foram sincronizados com o frontend.

### Estilo

Os design tokens (cores, tipografia, espaçamento e raios, com tema escuro) ficam em `app/globals.css`, via `@theme inline` do Tailwind CSS 4; não há `tailwind.config.js`. A referência visual é o arquivo [FC Tube.fig](FC%20Tube.fig), do Figma.

## Como rodar

**Requisitos:** Docker com Docker Compose e uma licença gratuita do MinIO AIStor, salva em `nestjs-project/minio.license`. O [README do backend](nestjs-project/README.md#licença-do-minio) explica como obtê-la ou trabalhar sem ela. Os testes E2E do frontend também precisam de Node.js 25+ no host.

### 1. Backend

```bash
cd nestjs-project
cp .env.example .env                                  # apenas na primeira vez
docker compose up -d
docker compose exec nestjs-api npm install
docker compose exec nestjs-api npm run migration:run
docker compose exec -d nestjs-api npm run start:dev
docker compose exec -d video-worker npm run start:worker:dev
```

### 2. Frontend

```bash
cd next-frontend

# Apenas na primeira vez
cat > .env.local <<EOF
API_URL=http://host.docker.internal:3000
SESSION_PASSWORD=$(openssl rand -hex 32)
EOF

docker compose up -d
docker compose exec next-frontend npm install
docker compose exec -d next-frontend npm run dev
```

As stacks são projetos Compose separados, por isso o frontend acessa a API por `host.docker.internal`.

### Endereços

| Serviço | Endereço |
|---------|----------|
| Aplicação web | http://localhost:3001 |
| API | http://localhost:3000 |
| Swagger | http://localhost:3000/api/docs, com `SWAGGER_ENABLED=true` no `.env` |
| E-mails (Mailpit) | http://localhost:8025 |
| MinIO | API S3 em http://localhost:9000, console em http://localhost:9001 |
| PostgreSQL | `localhost:5432`; banco, usuário e senha `streamtube` |

Para enviar um vídeo pela API com `curl`, siga o [passo a passo](nestjs-project/README.md#enviar-um-vídeo).

> Pare o ambiente com `docker compose stop`. O `docker compose down` mantém os arquivos do MinIO, mas **apaga os dados do banco**; depois dele, rode as migrations de novo.

## Testes

| | Unitário | Integração | E2E |
|---|---|---|---|
| **Backend** (Jest) | `*.spec.ts` | `*.integration-spec.ts`, com PostgreSQL, MinIO e FFmpeg reais | `*.e2e-spec.ts`, HTTP com Supertest |
| **Frontend** (Vitest, Playwright) | `*.test.ts(x)` | `*.integration.test.ts(x)`, Route Handlers com MSW | `*.e2e-spec.ts`, navegador real |

```bash
# Backend, em nestjs-project/
docker compose stop video-worker                         # ele consumiria os jobs dos testes
docker compose exec nestjs-api npm test -- --runInBand   # unitários e integração
docker compose exec nestjs-api npm run test:e2e
docker compose exec nestjs-api npx tsc --noEmit
docker compose exec nestjs-api npm run lint

# Frontend, em next-frontend/
docker compose exec next-frontend npm test               # unitários e integração
docker compose exec next-frontend npx tsc --noEmit
docker compose exec next-frontend npm run lint
```

Os testes do backend usam o banco de desenvolvimento e **apagam seus dados**. Os do frontend nunca acessam a API real. Para os E2E do frontend, inicie o servidor com MSW e rode o Playwright no host:

```bash
docker compose exec -d next-frontend sh -c "MSW_ENABLED=true npm run dev"
npx playwright test
```

## Documentação

- [docs/project-plan.md](docs/project-plan.md): escopo e etapas do produto
- [docs/decisions/](docs/decisions/): decisões técnicas, com alternativas e justificativas
- [docs/phases/](docs/phases/): plano e progresso de cada etapa
- [nestjs-project/README.md](nestjs-project/README.md): licença do MinIO, worker e envio de vídeos
- [CLAUDE.md](CLAUDE.md): convenções do repositório para agentes de IA
