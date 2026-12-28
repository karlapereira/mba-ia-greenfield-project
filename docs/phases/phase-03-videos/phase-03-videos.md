---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-28T19:44:34-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-28T19:44:34-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T19:44:34-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-12-06T20:46:27-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-12-06T22:50:48-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver, in `nestjs-project/` only, video upload of files up to 10 GiB without impact on API performance, with automatic draft pre-registration, background processing (duration, metadata and thumbnail), a unique URL per video, streaming playback without full download, and video download.

---

## Step Implementations

### SI-03.1 — Validar o AIStor Free e adicionar o MinIO ao Compose

**Description:** Confirmar as três condições que a escolha do AIStor Free deixou em aberto e subir o object storage local. É o primeiro passo porque uma falha aqui reabre `phase-03-videos/TD-01`.

**Technical actions:**

1. Validar `docker pull quay.io/minio/aistor/minio`, identificar qual contrato de licença se aplica e confirmar que um avaliador consegue obter o arquivo de licença (per `phase-03-videos/TD-01`). Se qualquer uma falhar, parar e rodar `/decide` para reverter o TD à Option B antes de continuar.
2. Adicionar o serviço `minio` a `nestjs-project/compose.yaml` — imagem fixada por digest, API em `9000`, console em `9001`, volume nomeado, healthcheck, credenciais root vindas de `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` (per `phase-03-videos/TD-16`); `nestjs-api` passa a depender dele.
3. Incluir as duas credenciais em `.env.example` e corrigir nele as aspas de `MAIL_FROM`: do jeito atual, o Compose recusa o arquivo inteiro (`unexpected character "<"`). Manter o arquivo de licença fora do repositório (`.gitignore`) e registrar no `nestjs-project/README.md` como obtê-lo e onde colocá-lo.
4. Conferir com um script descartável, fora do repositório, o que a documentação da AWS não garante para o MinIO: `PutBucketCors`, `PUT` de parte por URL presigned, `ETag` exposto via CORS, `ListMultipartUploads` filtrado pela chave e resposta `206` a `Range` (per `phase-03-videos/TD-03`, `TD-05`, `TD-12`). Se algum não funcionar, parar e rodar `/decide` sobre o TD afetado.

**Tests:** _(empty — Infra; o comportamento do storage é coberto pelos testes de integração do SI-03.6)_

**Dependencies:** none

**Acceptance criteria:**

- Com um `.env` copiado de `.env.example` e a licença no lugar, `docker compose up -d` deixa o serviço `minio` com status `healthy`
- O console do MinIO responde em `http://localhost:9001` e aceita as credenciais do `.env`
- Objetos gravados continuam disponíveis depois de `docker compose down` seguido de `docker compose up -d`
- O README descreve como obter a licença, e `git status` não lista o arquivo de licença

---

### SI-03.2 — Provar o enfileiramento transacional com pg-boss

**Description:** Spike exigido por `phase-03-videos/TD-02` antes de qualquer código de domínio: comprovar, dentro do projeto, que o pg-boss compila e grava o job na mesma transação do TypeORM.

**Technical actions:**

1. Instalar `pg-boss@11.1.2` com versão exata, sem alterar a configuração do Jest (per `phase-03-videos/TD-02`).
2. Criar `src/queue/typeorm-db.adapter.ts` — `typeOrmDb(manager)` implementando `executeSql` sobre o `queryRunner` da transação, com resultado estruturado (per `phase-03-videos/TD-02`; library-refs.md → pg-boss).
3. Se `npx tsc --noEmit` ou o teste do adaptador falhar no container, parar e rodar `/decide` sobre `phase-03-videos/TD-02`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `typeOrmDb` | Integration: commit persiste linha e job; rollback desfaz os dois; fila `exclusive` devolve `null` para `singletonKey` repetida; gerenciador sem transação lança erro | `src/queue/typeorm-db.adapter.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Uma transação confirmada deixa a linha alterada e exatamente um job na fila
- Uma transação desfeita não deixa nem a alteração nem o job
- Enviar duas vezes a mesma `singletonKey` com o primeiro job ainda pendente mantém um único job
- `npx tsc --noEmit` termina com código 0 no container `nestjs-api`

---

### SI-03.3 — Configurar storage, fila e limites de vídeo

**Description:** Centralizar em namespaces validados todos os valores que as decisões da fase definiram como configuráveis.

**Technical actions:**

1. Criar `src/config/storage.config.ts` — `S3_ENDPOINT` (`http://minio:9000`), `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true`) e `S3_CORS_ALLOWED_ORIGINS` (`http://localhost:3001`) (per `phase-03-videos/TD-05`).
2. Criar `src/config/video.config.ts` com os limites de upload e URLs — `VIDEO_MAX_SIZE_BYTES` (10737418240), `VIDEO_PART_SIZE_BYTES` (33554432), `VIDEO_PART_URL_TTL_SECONDS` (3600), `VIDEO_PART_URLS_PER_REQUEST` (50), `VIDEO_MAX_PENDING_UPLOADS` (5), `VIDEO_UPLOAD_EXPIRATION_HOURS` (24), `VIDEO_PLAYBACK_URL_TTL_SECONDS` (3600), `VIDEO_DOWNLOAD_URL_TTL_SECONDS` (900) (per `phase-03-videos/TD-03`, `TD-12`, `TD-13`, `TD-14`, `TD-16`).
3. Criar `src/config/queue.config.ts` — `VIDEO_JOB_RETRY_LIMIT` (3), `VIDEO_JOB_RETRY_DELAY_SECONDS` (30), `VIDEO_JOB_EXPIRE_SECONDS` (1200), `VIDEO_JOB_TIMEOUT_SECONDS` (900), `VIDEO_WORKER_CONCURRENCY` (1) (per `phase-03-videos/TD-09`, `TD-15`).
4. Estender `src/config/env.validation.ts` — credenciais e bucket obrigatórios; `VIDEO_PART_SIZE_BYTES` mínimo 5 MiB; `VIDEO_MAX_SIZE_BYTES` máximo 10737418240; `VIDEO_JOB_TIMEOUT_SECONDS` menor que `VIDEO_JOB_EXPIRE_SECONDS`; `VIDEO_JOB_EXPIRE_SECONDS` menor que 86400 (per `phase-03-videos/TD-09`; library-refs.md → pg-boss).
5. Registrar os três namespaces em `AppModule` e documentar todas as chaves em `.env.example`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: chaves obrigatórias, defaults e limites cruzados novos (suíte existente, ampliada) | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Iniciar a aplicação sem `S3_BUCKET` falha na validação e cita a chave ausente
- Iniciar com `VIDEO_JOB_TIMEOUT_SECONDS` igual ou maior que `VIDEO_JOB_EXPIRE_SECONDS` falha na validação
- Iniciar com `VIDEO_PART_SIZE_BYTES` abaixo de 5 MiB falha na validação
- Com um `.env` copiado de `.env.example`, a aplicação inicia sem erro de validação

---

### SI-03.4 — Preparar a imagem com FFmpeg e o serviço video-worker

**Description:** Disponibilizar FFmpeg na imagem de desenvolvimento compartilhada e dar ao worker um container próprio, separado da API.

**Technical actions:**

1. Instalar o pacote `ffmpeg` do Debian 12 em `nestjs-project/Dockerfile.dev` com `--no-install-recommends`, mantendo o usuário `node` (per `phase-03-videos/TD-08`, `TD-16`).
2. Adicionar o serviço `video-worker` a `nestjs-project/compose.yaml` — mesma imagem da API, sem portas, `cpus: 2`, `mem_limit: 1g`, `init: true`, dependente de `db` e `minio` saudáveis (per `phase-03-videos/TD-07`, `TD-09`). Como a API, o container sobe ocioso; o processo do worker é iniciado por comando próprio (SI-03.15).

**Tests:** _(empty — Infra; o uso do FFmpeg é coberto pelos testes de integração do SI-03.13)_

**Dependencies:** SI-03.1 — o worker depende do serviço `minio`

**Acceptance criteria:**

- `docker compose exec nestjs-api ffprobe -version` informa a versão 5.1.x
- `docker compose ps` mostra `nestjs-api` e `video-worker` como containers distintos em execução
- `docker compose stop video-worker` não interrompe a API
- `docker compose exec video-worker id -un` retorna `node`

---

### SI-03.5 — Criar a entidade Video e sua migration

**Description:** Persistir o ciclo de vida do vídeo, com o estado de processamento separado da publicação e o UUID como identificador público.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme `### Data Model` → Video, com `processing_status` e `published_at` independentes (per `phase-03-videos/TD-14`), UUID v4 como id público (per `phase-03-videos/TD-11`) e um transformer que converte `bigint` em `number`.
2. Declarar o lado inverso `Channel.videos` em `src/channels/entities/channel.entity.ts` e criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])`, registrado em `AppModule`.
3. Gerar a migration `CreateVideos` com `npm run migration:generate` — tabela, enum, FK e os dois índices.
4. Atualizar `cleanAllTables` (apagar `videos` antes de `channels`) e adicionar `Video` às listas `ALL_ENTITIES` das dez suítes existentes que carregam `Channel` (per `phase-03-videos/TD-17`).
5. Atualizar `src/database/migrations.integration-spec.ts` — entidade, migration e tabela novas; três migrations esperadas; o teste de reversão passa a verificar a remoção de `videos`; o preparo também remove os tipos enum, que `DROP TABLE … CASCADE` não apaga.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: defaults, FK obrigatória, `bigint` lido como `number`, valores do enum | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: aplicar e reverter com `CreateVideos` (suíte existente, ampliada) | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir um vídeo só com os campos obrigatórios resulta em `processing_status = 'pending_upload'` e `published_at` nulo
- Inserir um vídeo com `channel_id` inexistente viola a chave estrangeira
- Um tamanho de 10737418240 bytes é gravado e lido como o mesmo número
- `npm run migration:run` cria `videos` em um banco vazio e `npm run migration:revert` remove a tabela e o enum

---

### SI-03.6 — Criar o módulo de storage

**Description:** Concentrar todo o acesso ao S3/MinIO em um único serviço, usado pela API e pelo worker.

**Technical actions:**

1. Instalar `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` na mesma versão (per `phase-03-videos/TD-04`). `@aws-sdk/lib-storage` não é instalado: a thumbnail cabe em um `PutObject`.
2. Criar `src/storage/storage.module.ts` com dois clientes S3 — interno (`S3_ENDPOINT`) e de assinatura (`S3_PUBLIC_ENDPOINT`) — ambos com `requestChecksumCalculation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-05`; library-refs.md → @aws-sdk/client-s3).
3. Criar `src/storage/storage.service.ts` — ciclo multipart (criar, assinar partes, listar partes com paginação, concluir, abortar, localizar uploads abertos por chave), consultar tamanho, gravar e apagar objeto, e assinar `GET` para uso público ou interno. Abortar um upload inexistente conta como sucesso.
4. Criar `src/storage/storage-bootstrap.service.ts` — cria bucket privado e CORS de forma idempotente em `onApplicationBootstrap`, com `ETag` exposto (per `phase-03-videos/TD-05`, `TD-16`). O export do OpenAPI não executa esse hook e continua sem depender do MinIO.
5. Criar `src/test/create-test-storage.ts` — configuração com bucket de teste dedicado e função de limpeza (per `phase-03-videos/TD-17`). Nos testes, `S3_PUBLIC_ENDPOINT` aponta para `http://minio:9000`, porque `localhost` dentro do container não alcança o MinIO.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageModule` | Unit: compilation test | `src/storage/storage.module.spec.ts` |
| `StorageService` | Unit: host público ou interno da URL assinada, ausência de checksum na URL de parte, `Content-Disposition` | `src/storage/storage.service.spec.ts` |
| `StorageService` | Integration: multipart real com partes de 5 MiB enviadas por URL assinada, listagem, conclusão, aborto, `Range` com `206` | `src/storage/storage.service.integration-spec.ts` |
| `StorageBootstrapService` | Integration: criação do bucket e CORS, execução repetida | `src/storage/storage-bootstrap.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — MinIO em execução; SI-03.3 — `storage.config.ts`

**Acceptance criteria:**

- Um arquivo enviado em partes por URLs presigned fica disponível com o tamanho exato do original
- `GET` com `Range: bytes=0-99` na URL presigned retorna `206` com 100 bytes
- `GET` direto no objeto, sem assinatura, retorna `403`
- Uma requisição de `http://localhost:3001` ao storage recebe os cabeçalhos CORS com `ETag` exposto
- Reiniciar a aplicação com o bucket já criado não gera erro nem apaga objetos

---

### SI-03.7 — Criar o módulo de fila

**Description:** Encapsular o ciclo de vida do pg-boss e a publicação do job de processamento, para que API e worker compartilhem a mesma definição de filas.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` e `src/queue/queue.service.ts` — inicia o pg-boss em `onModuleInit` com a conexão de `databaseConfig` e o schema `pgboss`, registra listener de `error` e encerra em `beforeApplicationShutdown`; encerrar sem ter iniciado não faz nada (per `phase-03-videos/TD-02`; library-refs.md → pg-boss).
2. Criar as filas de forma idempotente na inicialização, com `video-processing-dlq` antes de `video-processing` e as opções de `### Events/Messages` (per `phase-03-videos/TD-15`). `createQueue` não altera uma fila que já existe, então os limites de retry e expiração também vão em cada `send()`.
3. Criar `src/videos/video-processing.queue.ts` — `enqueue(videoId, manager?)` com payload `{ video_id }` e `singletonKey` igual ao id; retorno `null` do `send()` significa "já enfileirado" (per `phase-03-videos/TD-06`, `TD-15`).
4. Adicionar aos utilitários de teste uma limpeza dos jobs do schema `pgboss` que não falha quando o schema ainda não existe (per `phase-03-videos/TD-17`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `QueueModule` | Unit: compilation test | `src/queue/queue.module.spec.ts` |
| `QueueService` | Integration: criação repetida das filas, política `exclusive`, encerramento | `src/queue/queue.service.integration-spec.ts` |
| `VideoProcessingQueue` | Integration: publicação dentro de transação, duplicata, job esgotado chega à DLQ | `src/videos/video-processing.queue.integration-spec.ts` |

**Dependencies:** SI-03.2 — adaptador validado; SI-03.3 — `queue.config.ts`; SI-03.5 — `VideosModule`

**Acceptance criteria:**

- Iniciar a aplicação duas vezes seguidas mantém uma única definição de cada fila
- Publicar o mesmo vídeo duas vezes deixa um único job pendente e não gera erro
- Um job que falha em todas as tentativas aparece em `video-processing-dlq` com o mesmo `video_id`
- Encerrar a aplicação libera as conexões da fila com o PostgreSQL

---

### SI-03.8 — Endpoint POST /videos

**Route:** POST /videos
**Test Specs:** _pending /plan-test-specs_
**Description:** Iniciar o upload: cria o vídeo como rascunho e abre o multipart no storage, sem receber nenhum byte do arquivo.

**Technical actions:**

1. Adicionar `ChannelsService.findByUserId(userId)` e as exceções `CHANNEL_NOT_FOUND`, `FILE_TOO_LARGE` e `TOO_MANY_PENDING_UPLOADS` em `src/common/exceptions/domain.exception.ts`, conforme `### Error Catalog`.
2. Criar `src/videos/video-keys.util.ts` (chaves `videos/{id}/original` e `videos/{id}/thumbnails/default.jpg`) e `src/videos/filename.util.ts` (sanitização) (per `phase-03-videos/TD-13`, `TD-16`).
3. Criar `src/videos/video-uploads.service.ts` com `initiate()` — em uma transação, bloqueia a linha do canal, conta uploads pendentes e insere o rascunho `pending_upload`; depois chama `CreateMultipartUpload`, grava `upload_id` e passa a `uploading` (per `phase-03-videos/TD-03`, `TD-14`). O bloqueio impede que chamadas simultâneas ultrapassem o limite.
4. Compensar falha do storage: se `CreateMultipartUpload` falhar, marcar o vídeo como `abandoned` e propagar o erro, para que ele não conte no limite do usuário.
5. Criar `src/videos/api/videos-api.module.ts` (importa `AuthModule` e `VideosModule`; registrado em `AppModule`), `CreateVideoDto` e `VideosController.create` com decorators Swagger e `@Throttle` de 20 req/60 s (per `phase-03-videos/TD-16`). Os controllers ficam fora de `VideosModule` para que o worker use o domínio sem carregar autenticação e e-mail.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `filename.util` | Unit: caminhos, caracteres de controle, nome vazio, Unicode | `src/videos/filename.util.spec.ts` |
| `VideoUploadsService.initiate` | Unit: limite de tamanho, limite de pendentes, compensação | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.initiate` | Integration: linha e multipart criados, chamadas simultâneas respeitam o limite | `src/videos/video-uploads.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: DB contract (suíte existente, ampliada) | `src/channels/channels.service.integration-spec.ts` |
| `VideosApiModule` | Unit: compilation test | `src/videos/api/videos-api.module.spec.ts` |

**Dependencies:** SI-03.5 — entidade; SI-03.6 — storage; SI-03.7 — `VideosModule` com a fila registrada

**Acceptance criteria:**

- `POST /videos` com `filename` e `size_bytes` de 10737418240 retorna `201` com `processing_status: "uploading"` e `part_count: 320`
- `POST /videos` com `size_bytes` de 10737418241 retorna `413` com `FILE_TOO_LARGE`
- `POST /videos` sem `filename` retorna `400` com `VALIDATION_ERROR`
- `POST /videos` com cinco uploads pendentes do mesmo usuário retorna `409` com `TOO_MANY_PENDING_UPLOADS`
- `POST /videos` sem token retorna `401`
- O vídeo criado pertence ao canal do usuário autenticado e tem `published_at` nulo

---

### SI-03.9 — Endpoint POST /videos/:id/upload/part-urls

**Route:** POST /videos/:id/upload/part-urls
**Test Specs:** _pending /plan-test-specs_
**Description:** Entregar ao dono as URLs com que o cliente envia cada parte diretamente ao storage.

**Technical actions:**

1. Adicionar a `VideoUploadsService` a busca de vídeo por id e dono (via `Channel.user_id`), que lança `VIDEO_NOT_FOUND` tanto para id inexistente quanto para vídeo de outro usuário (per `phase-03-videos/TD-16`).
2. Implementar `createPartUrls()` — exige `uploading`, valida os números contra `part_count` e `VIDEO_PART_URLS_PER_REQUEST`, e assina com o cliente público e TTL de 1 h (per `phase-03-videos/TD-03`, `TD-05`).
3. Adicionar as exceções `VIDEO_NOT_FOUND`, `INVALID_UPLOAD_STATE` e `INVALID_PART_NUMBERS`.
4. Criar `CreatePartUrlsDto` e `src/videos/api/video-uploads.controller.ts` com `ParseUUIDPipe`, decorators Swagger e `@Throttle` de 120 req/60 s (per `phase-03-videos/TD-16`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.createPartUrls` | Unit: estado, faixa de partes, limite por chamada | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.createPartUrls` | Integration: propriedade do vídeo; `PUT` na URL emitida é aceito pelo storage | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.8 — upload iniciado

**Acceptance criteria:**

- `POST /videos/:id/upload/part-urls` com `part_numbers: [1, 2]` retorna `200` com duas URLs e `expires_at` uma hora à frente
- As URLs usam o host público do storage, não o nome interno do serviço
- Pedir uma parte acima de `part_count`, ou mais de 50 partes, retorna `422` com `INVALID_PART_NUMBERS`
- Pedir URLs para o vídeo de outro usuário retorna `404` com `VIDEO_NOT_FOUND`, igual a um id inexistente
- Pedir URLs para um vídeo já concluído retorna `409` com `INVALID_UPLOAD_STATE`

---

### SI-03.10 — Endpoint GET /videos/:id/upload/parts

**Route:** GET /videos/:id/upload/parts
**Test Specs:** _pending /plan-test-specs_
**Description:** Permitir retomar um upload interrompido, informando quais partes o storage já recebeu.

**Technical actions:**

1. Implementar `VideoUploadsService.listParts()` — exige dono e `uploading`; devolve as partes do storage em ordem crescente, com `part_size_bytes` e `part_count` da linha do vídeo (per `phase-03-videos/TD-03`).
2. Adicionar a rota a `VideoUploadsController` com decorators Swagger e `@Throttle` de 60 req/60 s (per `phase-03-videos/TD-16`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.listParts` | Integration: sem partes, com partes enviadas fora de ordem, tamanho de parte original preservado após mudança de configuração | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.9 — controller e busca por dono

**Acceptance criteria:**

- Após enviar as partes 2 e 1, `GET /videos/:id/upload/parts` retorna `200` com as partes 1 e 2, nessa ordem, com `etag` e `size_bytes`
- Antes de qualquer envio, retorna `200` com `parts` vazio
- Para o vídeo de outro usuário, retorna `404` com `VIDEO_NOT_FOUND`

---

### SI-03.11 — Endpoint POST /videos/:id/upload/complete

**Route:** POST /videos/:id/upload/complete
**Test Specs:** _pending /plan-test-specs_
**Description:** Concluir o upload, verificar o arquivo gravado e enfileirar o processamento na mesma transação que muda o estado.

**Technical actions:**

1. Implementar `VideoUploadsService.complete()` — devolve o estado atual quando já está em `uploaded`, `processing` ou `ready`; exige uma entrada para cada parte `1..part_count` antes de chamar `CompleteMultipartUpload` (per `phase-03-videos/TD-06`, `TD-15`).
2. Traduzir os erros do storage: `InvalidPart`, `InvalidPartOrder` e `EntityTooSmall` viram `INVALID_UPLOAD_PARTS` e mantêm o upload aberto; `NoSuchUpload` segue para a verificação do objeto, porque a conclusão pode ter ocorrido em uma tentativa anterior.
3. Implementar `finalizeUpload()`, reutilizado pelo sweeper — compara `HeadObject` com `declared_size_bytes`; se diferir, apaga o objeto e marca `failed` com `SIZE_MISMATCH` (per `phase-03-videos/TD-16`).
4. No caso válido, em uma única transação, passar a `uploaded` (gravando `size_bytes`, `original_key` e limpando `upload_id`) e chamar `VideoProcessingQueue.enqueue` com o mesmo gerenciador (per `phase-03-videos/TD-06`). Se o vídeo tiver sido abandonado nesse intervalo, apagar o objeto e responder `INVALID_UPLOAD_STATE`.
5. Criar `CompleteUploadDto`, as exceções `INVALID_UPLOAD_PARTS` e `UPLOAD_SIZE_MISMATCH`, e a rota com status `200`, decorators Swagger e `@Throttle` de 30 req/60 s.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.complete` | Unit: idempotência por estado, lista de partes incompleta, tradução de erros do storage | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.complete` | Integration: job e estado na mesma transação, falha ao enfileirar desfaz o estado, chamadas simultâneas, tamanho divergente, conclusão após `NoSuchUpload` | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — publicação do job; SI-03.9 — controller e busca por dono

**Acceptance criteria:**

- `POST /videos/:id/upload/complete` com todas as partes retorna `200` com `processing_status: "uploaded"` e deixa um job pendente para o vídeo
- Repetir a mesma chamada retorna `200` e não cria outro job
- Omitir uma parte retorna `422` com `INVALID_PART_NUMBERS`, e o upload continua podendo ser concluído
- Enviar um `etag` errado retorna `422` com `INVALID_UPLOAD_PARTS`, e o upload continua podendo ser concluído
- Um arquivo de tamanho diferente do declarado retorna `422` com `UPLOAD_SIZE_MISMATCH`, deixa o vídeo `failed` e remove o objeto do storage
- Se o enfileiramento falhar, o vídeo permanece em `uploading`, e uma nova chamada conclui o upload

---

### SI-03.12 — Endpoint DELETE /videos/:id/upload

**Route:** DELETE /videos/:id/upload
**Test Specs:** _pending /plan-test-specs_
**Description:** Permitir que o dono cancele um upload em andamento e libere o espaço das partes enviadas.

**Technical actions:**

1. Implementar `VideoUploadsService.abort()` — `UPDATE` condicional de `pending_upload`/`uploading` para `abandoned`, depois `AbortMultipartUpload`, e só então limpar `upload_id` (per `phase-03-videos/TD-03`, `TD-14`). Se o storage falhar, `upload_id` preenchido permite que o sweeper repita o aborto.
2. Adicionar a rota com status `204`, decorators Swagger e `@Throttle` de 30 req/60 s.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.abort` | Unit: decisão por estado, repetição, falha do storage preserva `upload_id` | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.abort` | Integration: partes removidas do storage, disputa com `complete` | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.11 — disputa entre concluir e abortar

**Acceptance criteria:**

- `DELETE /videos/:id/upload` em um upload aberto retorna `204`, deixa o vídeo `abandoned` e remove as partes do storage
- Repetir a chamada retorna `204`
- Cancelar um upload já concluído retorna `409` com `INVALID_UPLOAD_STATE`
- Um upload cancelado deixa de contar no limite de uploads pendentes

---

### SI-03.13 — Criar o módulo de mídia com ffprobe e ffmpeg

**Description:** Isolar a execução dos binários, a leitura de metadados, a validação do formato e a extração do frame.

**Technical actions:**

1. Criar `src/media/process-runner.ts` — `spawn` com array de argumentos, sem shell, com `AbortSignal` e `SIGKILL`; guarda só o fim do stderr e nunca registra a URL presigned (per `phase-03-videos/TD-08`; library-refs.md → ffmpeg).
2. Criar `src/media/ffmpeg.service.ts` com `probe()` — argumentos de `phase-03-videos/TD-08` mais `-show_error`, `-format_whitelist mov,matroska`, `-protocol_whitelist http,https,tcp,tls` e `rw_timeout`. As listas impedem que um arquivo enviado faça o worker abrir arquivos locais ou outros endereços.
3. Classificar os erros pelo código do JSON de `-show_error`: `-1094995529` vira `UNREADABLE_MEDIA` e `-22` vira `UNSUPPORTED_CONTAINER`, ambos permanentes; qualquer outro código é transitório (per `phase-03-videos/TD-15`).
4. Criar `src/media/media-validation.ts` — aplica `#### Validation Rules — Uploaded media (worker)` e normaliza os metadados do vídeo; duração ausente resulta em nulo, não em erro (per `phase-03-videos/TD-10`).
5. Adicionar `extractThumbnail()` — um JPEG de até 1280×720 em 10% da duração, limitado a 1–10 s e nunca além da metade de vídeos muito curtos (per `phase-03-videos/TD-10`). O ffmpeg termina com código 0 mesmo sem gerar frame: conferir se o arquivo existe e, se não, tentar no início do vídeo.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `process-runner` | Unit: `spawn` mockado, código de saída, aborto, ausência da URL nos erros | `src/media/process-runner.spec.ts` |
| `media-validation` | Unit: cada formato aceito e rejeitado, capa embutida, duração ausente, posição do frame | `src/media/media-validation.spec.ts` |
| `FfmpegService` | Integration: binários reais lendo por URL presigned amostras geradas pelo próprio ffmpeg (MP4, MOV, WebM, AVI, HEVC, texto renomeado) | `src/media/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — FFmpeg na imagem; SI-03.6 — URL presigned interna

**Acceptance criteria:**

- Um MP4 H.264 de 5 s a 640×360 produz duração 5, largura 640, altura 360, contêiner `mp4` e codec `h264`
- Um arquivo de texto com extensão `.mp4` é recusado como `UNREADABLE_MEDIA`
- Um AVI é recusado como `UNSUPPORTED_CONTAINER`, e um MP4 com HEVC como `UNSUPPORTED_CODEC`
- Um arquivo só de áudio com capa embutida é recusado como `NO_VIDEO_STREAM`
- Um vídeo 1920×1080 gera um JPEG de 1280×720, e um de 320×180 mantém 320×180
- Storage indisponível durante a leitura é tratado como erro transitório, não como arquivo inválido

---

### SI-03.14 — Processar o vídeo de forma idempotente

**Description:** Levar o vídeo de `uploaded` a `ready` ou `failed`, com resultado correto mesmo quando o job é entregue mais de uma vez.

**Technical actions:**

1. Criar `src/worker/video-processing.service.ts` com `process(videoId, signal)` — assume o vídeo por `UPDATE` condicional de `uploaded`/`processing` para `processing`; zero linhas afetadas encerra o job sem erro (per `phase-03-videos/TD-15`).
2. Assinar uma URL `GET` interna com TTL igual a `VIDEO_JOB_EXPIRE_SECONDS`, extrair metadados e thumbnail e gravar a thumbnail na chave determinística `videos/{id}/thumbnails/default.jpg`; o diretório temporário é removido em qualquer desfecho (per `phase-03-videos/TD-09`, `TD-10`).
3. Aplicar ao job inteiro um limite de `VIDEO_JOB_TIMEOUT_SECONDS`, que encerra o processo do FFmpeg antes de o job expirar na fila (per `phase-03-videos/TD-09`).
4. Gravar metadados, `thumbnail_key` e `ready` em um único `UPDATE` condicionado a `processing`. Erro permanente grava `failed` com o código do catálogo e conclui o job; erro transitório é relançado para retry (per `phase-03-videos/TD-15`).
5. Implementar `markExhausted(videoId)` — jobs vindos da DLQ passam o vídeo a `failed` com `RETRIES_EXHAUSTED`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: erro permanente e transitório, timeout, vídeo já finalizado | `src/worker/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: DB, MinIO e FFmpeg reais — sucesso, reexecução, arquivo inválido, esgotamento | `src/worker/video-processing.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — entidade; SI-03.13 — módulo de mídia

**Acceptance criteria:**

- Processar um MP4 válido deixa o vídeo `ready` com duração, dimensões, contêiner, codecs e `thumbnail_key` preenchidos
- A thumbnail fica gravada no storage como `image/jpeg`
- Processar o mesmo vídeo uma segunda vez não altera o resultado nem cria outro objeto
- Um arquivo inválido deixa o vídeo `failed` com o código do motivo, sem novas tentativas, e mantém o original no storage
- Um processamento que passa do limite de tempo é interrompido e volta para nova tentativa
- Um job que esgota as tentativas deixa o vídeo `failed` com `RETRIES_EXHAUSTED`

---

### SI-03.15 — Criar o entrypoint do worker

**Description:** Executar o processamento em um processo próprio, sem servidor HTTP e independente da API.

**Technical actions:**

1. Extrair para `src/database/database.module.ts` a conexão TypeORM hoje declarada em `AppModule`, e reutilizar as opções de `ConfigModule` nos dois entrypoints, sem duplicar configuração (per `phase-01-configuracao-base/TD-03`).
2. Criar `src/worker/worker.module.ts` (importa `DatabaseModule`, `VideosModule`, `StorageModule`, `QueueModule`, `MediaModule`) e `src/worker/main.ts` com `NestFactory.createApplicationContext` e shutdown hooks (per `phase-03-videos/TD-07`). Nenhum módulo da API importa módulos do worker.
3. Criar `src/worker/video-jobs.consumer.ts` — em `onApplicationBootstrap`, registra os handlers de `video-processing` (um job por vez, `VIDEO_WORKER_CONCURRENCY`) e de `video-processing-dlq` (per `phase-03-videos/TD-09`, `TD-15`).
4. No encerramento, interromper o FFmpeg em execução antes de parar a fila, para que o job volte a ser tentado.
5. Adicionar a `package.json` os scripts `start:worker:dev` (`node --watch` com `ts-node`, sem escrever em `dist/`) e `start:worker:prod` (`node dist/worker/main`). O modo watch do Nest não serve aqui: API e worker apagariam o `dist/` um do outro no volume compartilhado.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test, sem `AuthModule` nem `MailModule` | `src/worker/worker.module.spec.ts` |
| `VideoJobsConsumer` | Integration: job publicado é consumido, falha transitória é repetida, DLQ marca `failed`, encerramento durante um job | `src/worker/video-jobs.consumer.integration-spec.ts` |

**Dependencies:** SI-03.4 — serviço `video-worker`; SI-03.7 — filas; SI-03.14 — processamento

**Acceptance criteria:**

- `docker compose exec video-worker npm run start:worker:dev` inicia o worker sem abrir porta HTTP
- Com o worker em execução, um upload concluído chega a `ready` sem nenhuma ação adicional
- Com o worker parado, a API continua aceitando uploads, e os vídeos são processados quando ele volta
- Encerrar o worker durante um processamento não deixa processo `ffmpeg` ativo, e o vídeo é processado após o reinício
- A API continua iniciando normalmente depois da extração do módulo de banco

---

### SI-03.16 — Recuperar uploads abandonados e vídeos parados

**Description:** Fechar as falhas que nenhum outro componente resolve: cliente que some, transação perdida e job que deixou de existir.

**Technical actions:**

1. Criar `src/worker/video-sweeper.service.ts` e agendar `video-sweeper` a cada 15 minutos em UTC, com payload `{}` (per `phase-03-videos/TD-14`; library-refs.md → pg-boss).
2. Para vídeos em `pending_upload`/`uploading` criados há mais de `VIDEO_UPLOAD_EXPIRATION_HOURS`: se o objeto já existe no storage, chamar `finalizeUpload()`; caso contrário, marcar `abandoned` e abortar o multipart (per `phase-03-videos/TD-06`, `TD-14`).
3. Repetir o aborto de vídeos `abandoned` que ainda têm `upload_id`, e localizar pela chave os multiparts abertos de vídeos que nunca chegaram a gravar esse id.
4. Reenviar o job de vídeos em `uploaded`/`processing` sem alteração há mais de `VIDEO_JOB_EXPIRE_SECONDS`; a política `exclusive` descarta o reenvio quando ainda há job ativo (per `phase-03-videos/TD-15`).
5. Tratar cada vídeo isoladamente: a falha em um é registrada em log e não interrompe a varredura dos demais.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoSweeperService` | Unit: isolamento de falhas, seleção da ação por vídeo | `src/worker/video-sweeper.service.spec.ts` |
| `VideoSweeperService` | Integration: DB, MinIO e fila reais — expirado, concluído sem confirmação, aborto pendente, vídeo parado, execução repetida | `src/worker/video-sweeper.service.integration-spec.ts` |

**Dependencies:** SI-03.12 — regras de aborto; SI-03.15 — worker

**Acceptance criteria:**

- Um upload aberto há mais de 24 h passa a `abandoned`, e suas partes somem do storage
- Um upload aberto há menos de 24 h não é alterado
- Um arquivo completo no storage cuja confirmação se perdeu passa a `uploaded` e recebe um job
- Um vídeo parado em `processing` sem job volta a ser processado; com job ativo, nenhum segundo job é criado
- Executar a varredura duas vezes seguidas produz o mesmo resultado de uma

---

### SI-03.17 — Endpoint GET /videos/:id/playback

**Route:** GET /videos/:id/playback
**Test Specs:** _pending /plan-test-specs_
**Description:** Autorizar a reprodução e entregar uma URL temporária, para que o player leia trechos do vídeo direto do storage.

**Technical actions:**

1. Criar `src/auth/guards/optional-jwt-auth.guard.ts` — sem cabeçalho `Authorization`, segue como anônimo; com token inválido ou expirado, responde `401` para que o cliente possa renová-lo (per `phase-03-videos/TD-16`). O guard global não muda.
2. Criar `src/videos/video-delivery.service.ts` com a regra de acesso de `### Authorization Matrix` em um único método, usado também pelo download: dono sempre; demais só com `published_at` preenchido e `ready` (per `phase-03-videos/TD-12`, `TD-16`).
3. Implementar `createPlaybackUrl()` — URL pública com TTL de 1 h e `response-content-type` derivado de `container`, não do cliente (per `phase-03-videos/TD-12`, `TD-16`).
4. Adicionar a exceção `VIDEO_NOT_READY` e a rota em `VideosController` com `@Public()`, `OptionalJwtAuthGuard`, `@SkipThrottle()` e decorators Swagger (per `phase-03-videos/TD-12`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `OptionalJwtAuthGuard` | Unit: sem cabeçalho, token válido, inválido e expirado | `src/auth/guards/optional-jwt-auth.guard.spec.ts` |
| `VideoDeliveryService` | Unit: matriz completa de dono, publicação e estado | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService` | Integration: URL emitida responde a `Range` com `206` e com o tipo de conteúdo correto | `src/videos/video-delivery.service.integration-spec.ts` |

**Dependencies:** SI-03.6 — URL presigned; SI-03.8 — `VideosController`

**Acceptance criteria:**

- Anônimo em um vídeo publicado e `ready` recebe `200` com `url` e `expires_at` uma hora à frente
- Anônimo ou outro usuário em um rascunho recebe `404` com `VIDEO_NOT_FOUND`; o dono recebe `200`
- Um vídeo publicado que ainda não está `ready` retorna `404` para quem não é o dono
- O dono de um vídeo sem arquivo armazenado recebe `409` com `VIDEO_NOT_READY`
- Um token expirado retorna `401`, mesmo em vídeo publicado
- Mais de 10 requisições em um minuto não retornam `429`

---

### SI-03.18 — Endpoint GET /videos/:id/download

**Route:** GET /videos/:id/download
**Test Specs:** _pending /plan-test-specs_
**Description:** Entregar a usuários logados uma URL temporária que baixa o arquivo original com o nome original.

**Technical actions:**

1. Implementar `VideoDeliveryService.createDownloadUrl()` — mesma regra de acesso do SI-03.17, TTL de 15 min e `attachment; filename*=…` com o nome sanitizado e codificado (per `phase-03-videos/TD-13`).
2. Adicionar a rota a `VideosController`, protegida pelo guard global, com decorators Swagger e `@Throttle` de 60 req/60 s (per `phase-03-videos/TD-16`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoDeliveryService.createDownloadUrl` | Unit: codificação de acentos, aspas, `%` e quebras de linha no nome | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService.createDownloadUrl` | Integration: cabeçalho `Content-Disposition` devolvido pelo storage e conteúdo idêntico ao original | `src/videos/video-delivery.service.integration-spec.ts` |

**Dependencies:** SI-03.17 — regra de acesso compartilhada

**Acceptance criteria:**

- Usuário logado em um vídeo publicado e `ready` recebe `200` com `url` e `expires_at` 15 minutos à frente
- Anônimo recebe `401`, mesmo em vídeo publicado
- Usuário logado que não é o dono recebe `404` em um rascunho
- Abrir a URL baixa um arquivo idêntico ao enviado, com o nome original, inclusive quando ele tem acentos

---

### SI-03.19 — Endpoint GET /videos/:id

**Route:** GET /videos/:id
**Test Specs:** _pending /plan-test-specs_
**Description:** Mostrar ao dono o estado do processamento, os metadados extraídos e o motivo de uma falha. Incluído por decisão do usuário em 2026-12-28; nenhum TD o exige.

**Technical actions:**

1. Criar `src/videos/videos.service.ts` com `getOwnedVideo()`, reutilizando a busca por id e dono do SI-03.9, e `VideoDetailsDto` com os campos de `### API Contracts` → GET /videos/:id. `failure_message`, `upload_id` e as chaves do storage não são expostos.
2. Adicionar a rota a `VideosController` com decorators Swagger e `@Throttle` de 120 req/60 s, para permitir consulta periódica do estado.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getOwnedVideo` | Integration: propriedade do vídeo e campos devolvidos em `uploading`, `ready` e `failed` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.9 — busca por dono

**Acceptance criteria:**

- O dono de um vídeo `ready` recebe `200` com duração, dimensões, contêiner e codecs
- O dono de um vídeo `failed` recebe `200` com o `failure_code` correspondente
- O dono de um vídeo em `uploading` recebe `200` com os metadados nulos
- Outro usuário logado recebe `404` com `VIDEO_NOT_FOUND`, mesmo em vídeo publicado
- Nenhuma resposta contém chaves do storage nem o id do multipart

---

### SI-03.20 — Verificar o fluxo completo do upload à reprodução

**Description:** Provar que as partes funcionam juntas, com MinIO, PostgreSQL, fila e FFmpeg reais.

**Technical actions:**

1. Criar `test/videos-flow.e2e-spec.ts` — registra e autentica um usuário, inicia o upload, envia as partes por URL presigned, conclui, executa o processamento chamando o worker diretamente, publica o vídeo gravando `published_at` no banco e verifica reprodução e download (per `phase-03-videos/TD-17`).
2. Usar o bucket de teste e um vídeo gerado pelo ffmpeg com mais de 5 MiB e partes de 5 MiB, para exercitar um multipart real sem arquivos binários no repositório (per `phase-03-videos/TD-17`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo de vídeo | E2E: upload em partes, processamento, `Range` e download | `test/videos-flow.e2e-spec.ts` |

**Dependencies:** SI-03.15 — worker; SI-03.18 — download; SI-03.19 — estado do vídeo

**Acceptance criteria:**

- Um vídeo enviado em mais de uma parte chega a `ready` com duração e thumbnail
- Enquanto é rascunho, só o dono obtém a URL de reprodução; depois de publicado, um anônimo também obtém
- A URL de reprodução entrega um trecho do meio do arquivo com `206`, sem baixar o restante
- O arquivo baixado é idêntico, byte a byte, ao enviado
- Dois vídeos enviados com o mesmo arquivo e o mesmo nome têm ids e URLs diferentes

---

### SI-03.21 — Exportar o contrato OpenAPI e atualizar a documentação

**Description:** Publicar o contrato dos novos endpoints e alinhar a documentação à arquitetura entregue.

**Technical actions:**

1. Rodar `npm run openapi:export` e versionar `nestjs-project/openapi.json` (per `openapi-docs-nestjs/TD-02`).
2. Não rodar `scripts/sync-openapi.sh`: ele altera `next-frontend/`, que está fora do escopo desta entrega. Registrar no `nestjs-project/README.md` que a sincronização fica para a etapa de frontend da Fase 03.
3. Atualizar `docs/diagrams/software-arch.mermaid` — a fila deixa de ser "TBD" e passa a pg-boss sobre PostgreSQL.
4. Atualizar `CLAUDE.md`, `nestjs-project/CLAUDE.md` e o README com os serviços `minio` e `video-worker`, os módulos novos, os comandos do worker e o aviso de parar o worker antes de rodar os testes, porque ele consumiria os jobs das suítes.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `exportSpec` | Integration: os oito endpoints de vídeo aparecem no documento (suíte existente, ampliada) | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12, SI-03.16, SI-03.18, SI-03.19 — endpoints e worker concluídos

**Acceptance criteria:**

- `nestjs-project/openapi.json` descreve os oito endpoints de vídeo com respostas de sucesso e de erro
- `GET /videos/:id/playback` aparece no documento sem exigência de autenticação; os demais exigem bearer token
- A exportação funciona com o MinIO parado
- Seguindo só o README, é possível subir o ambiente, iniciar o worker e processar um vídeo

---

## Technical Specifications

### Data Model

#### Video

Table `videos` (new).

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Public video identifier used in every URL (TD-11) |
| channel_id | uuid | FK → channels.id, not null | Owner via `Channel` |
| original_filename | varchar(255) | not null | Sanitized at initiation; used only for the download name (TD-13) |
| processing_status | enum | not null, default `'pending_upload'` | PostgreSQL enum: `'pending_upload'`, `'uploading'`, `'uploaded'`, `'processing'`, `'ready'`, `'failed'`, `'abandoned'` |
| published_at | timestamp | nullable | `NULL` = draft. No Phase 03 endpoint sets it |
| upload_id | text | nullable | S3 multipart upload id. Not null only while a multipart upload may still be open in storage |
| part_size_bytes | integer | not null | Part size in force when the upload was initiated |
| declared_size_bytes | bigint | not null | Size declared by the client; mapped to `number` with a column transformer |
| size_bytes | bigint | nullable | Size verified with `HeadObject`; same transformer |
| original_key | varchar(255) | nullable | `videos/{id}/original`. Set only when the object is verified in storage; set back to `NULL` if the object is deleted |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnails/default.jpg` |
| duration_seconds | double precision | nullable | Stays `NULL` when the container carries no duration |
| width | integer | nullable | |
| height | integer | nullable | |
| container | varchar(20) | nullable | `'mp4'` (MP4/MOV family) or `'webm'` |
| video_codec | varchar(50) | nullable | |
| audio_codec | varchar(50) | nullable | `NULL` when the video has no audio |
| bit_rate | bigint | nullable | Same transformer as the size columns |
| failure_code | varchar(50) | nullable | Values in the Error Catalog, "Processing failure codes" |
| failure_message | text | nullable | Short internal description; never contains a presigned URL |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** Video → Channel (many-to-one, owning side via `channel_id`); Channel → Video (one-to-many, `videos`)
**Indexes:** `(channel_id, processing_status)` — pending-upload count and FK, `(processing_status, updated_at)` — sweeper queries

**`processing_status` transitions** (every transition is a conditional `UPDATE … WHERE processing_status IN (…)`; zero affected rows means another actor already moved the row):

| From | To | Actor | When |
|------|----|-------|------|
| — | `pending_upload` | API | Draft row created at initiation |
| `pending_upload` | `uploading` | API | `CreateMultipartUpload` succeeded and `upload_id` is stored |
| `uploading` | `uploaded` | API, sweeper | Object verified; same transaction enqueues the job |
| `uploading` | `failed` | API, sweeper | Verified size differs from the declared size; object deleted |
| `pending_upload`, `uploading` | `abandoned` | API, sweeper | Upload aborted by the owner, older than 24 h, or storage failed at initiation |
| `uploaded`, `processing` | `processing` | Worker | Job attempt starts (also on retry) |
| `processing` | `ready` | Worker | Metadata and thumbnail stored |
| `processing` | `failed` | Worker | Permanent media error |
| `uploaded`, `processing` | `failed` | Worker | Job reached the dead-letter queue |

### API Contracts

#### POST /videos (SI-03.8)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 to 255 characters
- size_bytes: integer, required — min 1; max `VIDEO_MAX_SIZE_BYTES` (10,737,418,240)

**Response 201:**
- id: string (uuid)
- processing_status: string — `"uploading"`
- part_size_bytes: integer
- part_count: integer — `ceil(size_bytes / part_size_bytes)`

**Error responses:**
- 400 validation error: when the request body fails schema validation
- 401: when the access token is missing or invalid
- 404 CHANNEL_NOT_FOUND: when the authenticated user has no channel
- 409 TOO_MANY_PENDING_UPLOADS: when the user already has 5 videos in `pending_upload` or `uploading`
- 413 FILE_TOO_LARGE: when `size_bytes` exceeds the maximum

---

#### POST /videos/:id/upload/part-urls (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 to 50 unique values, each between 1 and `part_count`

**Response 200:**
- urls: array of `{ part_number: integer, url: string }` — presigned `UploadPart` URLs on the public storage endpoint
- expires_at: string (ISO 8601) — 1 h after issue

**Error responses:**
- 400 validation error: when `id` is not a UUID or the request body fails schema validation
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 INVALID_UPLOAD_STATE: when the video is not in `uploading`
- 422 INVALID_PART_NUMBERS: when a part number is outside `1..part_count` or more than 50 are requested

---

#### GET /videos/:id/upload/parts (SI-03.10)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- part_size_bytes: integer
- part_count: integer
- parts: array of `{ part_number: integer, etag: string, size_bytes: integer }` — parts already stored, in ascending order

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 INVALID_UPLOAD_STATE: when the video is not in `uploading`

---

#### POST /videos/:id/upload/complete (SI-03.11)

Idempotent: when the video is already in `uploaded`, `processing` or `ready`, returns 200 with the current state and does nothing else.

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- parts: array, required — exactly one entry per part, `1..part_count`
  - part_number: integer, required — min 1
  - etag: string, required — value of the `ETag` response header of that part, 1 to 255 characters

**Response 200:**
- id: string (uuid)
- processing_status: string

**Error responses:**
- 400 validation error: when `id` is not a UUID or the request body fails schema validation
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 INVALID_UPLOAD_STATE: when the video is in `pending_upload`, `failed` or `abandoned`, or its multipart upload no longer exists in storage
- 422 INVALID_PART_NUMBERS: when the list has missing, repeated or out-of-range part numbers
- 422 INVALID_UPLOAD_PARTS: when storage rejects the parts (`InvalidPart`, `InvalidPartOrder`, `EntityTooSmall`); the upload stays open
- 422 UPLOAD_SIZE_MISMATCH: when the stored object size differs from the declared size; the object is deleted and the video becomes `failed`

---

#### DELETE /videos/:id/upload (SI-03.12)

Idempotent: when the video is already `abandoned`, returns 204.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 204:** No content.

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user
- 409 INVALID_UPLOAD_STATE: when the upload was already completed (`uploaded`, `processing`, `ready` or `failed`)

---

#### GET /videos/:id/playback (SI-03.17)

**Request headers:**
- Authorization: Bearer <access_token> — optional; when present it must be valid

**Response 200:**
- url: string — presigned GET URL on the public storage endpoint; supports `Range` requests
- expires_at: string (ISO 8601) — 1 h after issue

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401: when an access token is sent but is invalid or expired
- 404 VIDEO_NOT_FOUND: when the video does not exist, or the caller is not the owner and the video is not both published and `ready`
- 409 VIDEO_NOT_READY: when the caller is the owner and no stored file exists

---

#### GET /videos/:id/download (SI-03.18)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- url: string — presigned GET URL with `response-content-disposition=attachment; filename*=…`
- expires_at: string (ISO 8601) — 15 min after issue

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist, or the caller is not the owner and the video is not both published and `ready`
- 409 VIDEO_NOT_READY: when the caller is the owner and no stored file exists

---

#### GET /videos/:id (SI-03.19)

Owner-only view of the upload and processing state (added by user decision on 2026-12-28; no TD requires it).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- id: string (uuid)
- original_filename: string
- processing_status: string
- published_at: string (ISO 8601) or null
- size_bytes: integer or null
- duration_seconds: number or null
- width: integer or null
- height: integer or null
- container: string or null
- video_codec: string or null
- audio_codec: string or null
- bit_rate: integer or null
- failure_code: string or null
- created_at: string (ISO 8601)
- updated_at: string (ISO 8601)

**Error responses:**
- 400 validation error: when `id` is not a UUID
- 401: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another user

---

#### Validation Rules — Upload requests

| Field | Rule | Checked by |
|-------|------|------------|
| filename | String, 1 to 255 characters | DTO |
| size_bytes | Integer, min 1 | DTO |
| size_bytes | At most `VIDEO_MAX_SIZE_BYTES` | Service (`FILE_TOO_LARGE`) |
| part_numbers | Non-empty array of unique integers, each min 1 | DTO |
| part_numbers | Each at most `part_count`; at most `VIDEO_PART_URLS_PER_REQUEST` items | Service (`INVALID_PART_NUMBERS`) |
| parts | Non-empty array of `{ part_number, etag }` | DTO |
| parts | Exactly one entry for each of `1..part_count` | Service (`INVALID_PART_NUMBERS`) |

The filename is sanitized before it is stored: path segments and control characters are removed; an empty result becomes `video`.

#### Validation Rules — Uploaded media (worker)

The original file is served without transcoding (TD-10), so the allowlist holds only formats that current major browsers play natively. HEVC (H.265) is rejected on purpose (user decision, 2026-12-28), which includes default iPhone recordings.

| Property | Accepted | Failure code |
|----------|----------|--------------|
| Container (demuxer) | `mov` family (MP4, MOV) → `mp4`; `matroska,webm` → `webm` | UNSUPPORTED_CONTAINER |
| Video stream | At least one, ignoring attached pictures (cover art) | NO_VIDEO_STREAM |
| Video codec | `h264`, `vp8`, `vp9`, `av1` | UNSUPPORTED_CODEC |
| Audio codec | `aac`, `mp3`, `opus`, `vorbis`, or no audio | UNSUPPORTED_CODEC |

### Authorization Matrix

"Published" means `published_at` is set. "Owner" is the user whose channel owns the video.

| Endpoint | Anonymous | Authenticated (not owner) | Owner |
|----------|-----------|---------------------------|-------|
| POST /videos | ✗ (401) | ✓ creates a video in the caller's own channel | — |
| POST /videos/:id/upload/part-urls | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:id/upload/parts | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/:id/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| DELETE /videos/:id/upload | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:id | ✗ (401) | ✗ (404), even when published | ✓ |
| GET /videos/:id/playback — draft | ✗ (404) | ✗ (404) | ✓ |
| GET /videos/:id/playback — published and `ready` | ✓ | ✓ | ✓ |
| GET /videos/:id/playback — published, not `ready` | ✗ (404) | ✗ (404) | ✓ |
| GET /videos/:id/download — draft | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:id/download — published and `ready` | ✗ (401) | ✓ | ✓ |
| GET /videos/:id/download — published, not `ready` | ✗ (401) | ✗ (404) | ✓ |

An owner's ✓ on playback and download requires a stored file (`original_key` not null); otherwise the response is 409 VIDEO_NOT_READY. Callers without access get 404 instead of 403, so the API does not reveal that a private video exists.

### Error Catalog

Error response format is inherited from Phase 02 (phase-02-auth/TD-07): `{ statusCode, error, message }`.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown video id, or the caller has no access to the video |
| CHANNEL_NOT_FOUND | 404 | Channel not found | POST /videos by a user without a channel |
| FILE_TOO_LARGE | 413 | File exceeds the maximum allowed size | POST /videos with `size_bytes` above `VIDEO_MAX_SIZE_BYTES` |
| TOO_MANY_PENDING_UPLOADS | 409 | Too many uploads in progress | POST /videos with 5 videos already in `pending_upload` or `uploading` |
| INVALID_UPLOAD_STATE | 409 | Operation not allowed in the current upload state | Upload endpoint called in a state that does not accept it |
| INVALID_PART_NUMBERS | 422 | Invalid part numbers | Part numbers missing, repeated, out of range or above the per-request limit |
| INVALID_UPLOAD_PARTS | 422 | Uploaded parts were rejected by storage | `CompleteMultipartUpload` failed with `InvalidPart`, `InvalidPartOrder` or `EntityTooSmall` |
| UPLOAD_SIZE_MISMATCH | 422 | Uploaded file size does not match the declared size | `HeadObject` size differs from `declared_size_bytes` |
| VIDEO_NOT_READY | 409 | Video file is not available | Owner requests playback or download and `original_key` is null |

**Processing failure codes** (stored in `videos.failure_code`, returned to the owner by GET /videos/:id):

| failure_code | Set by | Trigger | Retried |
|--------------|--------|---------|---------|
| SIZE_MISMATCH | API, sweeper | Verified size differs from the declared size | No |
| UNREADABLE_MEDIA | Worker | ffprobe reports invalid data (error code `-1094995529`) | No |
| UNSUPPORTED_CONTAINER | Worker | ffprobe rejects the demuxer (error code `-22`, not on the whitelist) | No |
| NO_VIDEO_STREAM | Worker | No video stream other than attached pictures | No |
| UNSUPPORTED_CODEC | Worker | Video or audio codec outside the allowlist | No |
| RETRIES_EXHAUSTED | Worker | Job reached the dead-letter queue after transient errors (storage, network, timeout, crash) | Already retried |

### Events/Messages

All queues live in the `pgboss` schema, owned by pg-boss. The API and the worker both create them idempotently at startup, dead-letter queue first.

#### video-processing

**Payload:**

```json
{ "video_id": "uuid" }
```

**Producer:** `VideoProcessingQueue` (per `phase-03-videos/TD-06`), called by the API on completion and by the worker's sweeper
**Consumer:** `VideoProcessingService` in the worker (per `phase-03-videos/TD-07`)
**Trigger:** The video becomes `uploaded`; the job is inserted in the same DB transaction. Also sent by the sweeper for videos stuck in `uploaded` or `processing`
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-15`)
**Queue options:** `policy: 'exclusive'`, `singletonKey` = `video_id`, `retryLimit` 3, `retryDelay` 30 s, `retryBackoff` true, `expireInSeconds` 1200, `deadLetter: 'video-processing-dlq'`. The handler stops itself after 900 s, before the job expires. `send()` returning `null` means "already queued"

#### video-processing-dlq

**Payload:**

```json
{ "video_id": "uuid" }
```

**Producer:** pg-boss (per `phase-03-videos/TD-15`)
**Consumer:** `VideoProcessingService` in the worker (per `phase-03-videos/TD-15`)
**Trigger:** A `video-processing` job failed on every attempt. The consumer sets the video to `failed` with `RETRIES_EXHAUSTED`
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-15`)

#### video-sweeper

**Payload:**

```json
{}
```

**Producer:** pg-boss schedule, every 15 minutes, UTC (per `phase-03-videos/TD-14`)
**Consumer:** `VideoSweeperService` in the worker (per `phase-03-videos/TD-14`)
**Trigger:** Cron. Closes uploads older than 24 h (finishes those whose object is already complete in storage, abandons the rest), retries unfinished multipart aborts, and re-sends jobs for stuck videos
**Delivery semantics:** at-least-once; every sweep step is idempotent (per `phase-03-videos/TD-14`)

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.4 — depends on SI-03.1 (MinIO service before the worker service)
└── SI-03.6 — depends on SI-03.1 + SI-03.3 (MinIO running, storage config)
SI-03.2 (root)
└── SI-03.7 — depends on SI-03.2 + SI-03.3 + SI-03.5 (adapter proven, queue config, VideosModule)
SI-03.3 (root)
SI-03.5 (root)

SI-03.5 + SI-03.6 + SI-03.7
└── SI-03.8 — POST /videos
    ├── SI-03.9 — POST part-urls
    │   ├── SI-03.10 — GET parts
    │   ├── SI-03.11 — POST complete (also depends on SI-03.7)
    │   │   └── SI-03.12 — DELETE upload
    │   └── SI-03.19 — GET /videos/:id
    └── SI-03.17 — GET playback (also depends on SI-03.6)
        └── SI-03.18 — GET download

SI-03.4 + SI-03.6
└── SI-03.13 — media module
    └── SI-03.14 — processing service (also depends on SI-03.5)
        └── SI-03.15 — worker entrypoint (also depends on SI-03.4 + SI-03.7)

SI-03.12 + SI-03.15
└── SI-03.16 — sweeper

SI-03.15 + SI-03.18 + SI-03.19
└── SI-03.20 — full flow verification

SI-03.12 + SI-03.16 + SI-03.18 + SI-03.19
└── SI-03.21 — OpenAPI and documentation
```

SI-03.1 and SI-03.2 run before everything else: a failure in either reopens a decision (TD-01, TD-02) and changes the steps that follow.

---

## Deliverables

- [ ] SI-03.1 — Validar o AIStor Free e adicionar o MinIO ao Compose
- [ ] SI-03.2 — Provar o enfileiramento transacional com pg-boss
- [ ] SI-03.3 — Configurar storage, fila e limites de vídeo
- [ ] SI-03.4 — Preparar a imagem com FFmpeg e o serviço video-worker
- [ ] SI-03.5 — Criar a entidade Video e sua migration
- [ ] SI-03.6 — Criar o módulo de storage
- [ ] SI-03.7 — Criar o módulo de fila
- [ ] SI-03.8 — Endpoint POST /videos
- [ ] SI-03.9 — Endpoint POST /videos/:id/upload/part-urls
- [ ] SI-03.10 — Endpoint GET /videos/:id/upload/parts
- [ ] SI-03.11 — Endpoint POST /videos/:id/upload/complete
- [ ] SI-03.12 — Endpoint DELETE /videos/:id/upload
- [ ] SI-03.13 — Criar o módulo de mídia com ffprobe e ffmpeg
- [ ] SI-03.14 — Processar o vídeo de forma idempotente
- [ ] SI-03.15 — Criar o entrypoint do worker
- [ ] SI-03.16 — Recuperar uploads abandonados e vídeos parados
- [ ] SI-03.17 — Endpoint GET /videos/:id/playback
- [ ] SI-03.18 — Endpoint GET /videos/:id/download
- [ ] SI-03.19 — Endpoint GET /videos/:id
- [ ] SI-03.20 — Verificar o fluxo completo do upload à reprodução
- [ ] SI-03.21 — Exportar o contrato OpenAPI e atualizar a documentação

**Full test suites** _(run from `nestjs-project/`, with the worker process stopped)_:

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e -- --runInBand`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
