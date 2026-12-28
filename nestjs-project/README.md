# StreamTube API

API NestJS e worker de vídeos do StreamTube. A visão geral do projeto está no [README da raiz](../README.md).

## Licença do MinIO

O storage local é o MinIO AIStor Free. Ele sobe sem licença, mas recusa todas as operações S3.

1. Na [página de preços do MinIO](https://min.io/pricing), escolha **Get Started** no plano Free e faça o cadastro ([documentação da licença](https://docs.min.io/aistor/operations/licenses/), [termos](https://www.min.io/legal/aistor-free-agreement)).
2. Salve o arquivo recebido como `nestjs-project/minio.license`. O Git o ignora.

Sem a licença, ainda é possível trabalhar em tudo que não usa vídeos:

```bash
docker compose up -d --no-deps db mailpit nestjs-api
```

## Rodar a API e o worker

```bash
cp .env.example .env                                            # apenas na primeira vez
docker compose up -d
docker compose exec nestjs-api npm install                      # apenas na primeira vez
docker compose exec nestjs-api npm run migration:run
docker compose exec -d nestjs-api npm run start:dev
docker compose exec -d video-worker npm run start:worker:dev
```

A API funciona com o worker parado: os uploads ficam na fila até ele voltar.

## Enviar um vídeo

Com um usuário cadastrado e confirmado (o e-mail chega em http://localhost:8025), `curl` e `jq` instalados, e um arquivo de até 32 MiB, que cabe em uma única parte:

```bash
API=http://localhost:3000
FILE=video.mp4
JSON='Content-Type: application/json'

TOKEN=$(curl -s $API/auth/login -H "$JSON" \
  -d '{"email":"voce@example.com","password":"sua-senha"}' | jq -r .access_token)
AUTH="Authorization: Bearer $TOKEN"

# 1. Cria o rascunho
ID=$(curl -s $API/videos -H "$AUTH" -H "$JSON" \
  -d "{\"filename\":\"$FILE\",\"size_bytes\":$(stat -c %s "$FILE")}" | jq -r .id)

# 2. Envia a parte direto ao storage
URL=$(curl -s $API/videos/$ID/upload/part-urls -H "$AUTH" -H "$JSON" \
  -d '{"part_numbers":[1]}' | jq -r '.urls[0].url')
ETAG=$(curl -s -D - -o /dev/null -T "$FILE" "$URL" | tr -d '\r"' | awk 'tolower($1)=="etag:"{print $2}')

# 3. Conclui o upload; o worker processa em seguida
curl -s $API/videos/$ID/upload/complete -H "$AUTH" -H "$JSON" \
  -d "{\"parts\":[{\"part_number\":1,\"etag\":\"\\\"$ETAG\\\"\"}]}"

# 4. Consulta o estado até aparecer "ready"
curl -s $API/videos/$ID -H "$AUTH" | jq
```

Arquivos maiores têm mais de uma parte: divida o arquivo em blocos de `part_size_bytes` e repita o passo 2 para cada um.

## Testes

```bash
docker compose stop video-worker                                # ele consumiria os jobs dos testes
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e
```

Sem a licença do MinIO, use `docker compose exec -e TEST_STORAGE=memory nestjs-api …`, que troca o storage por um dublê em memória. Os testes de `src/storage/*.integration-spec.ts` continuam exigindo o MinIO.

## Contrato OpenAPI

`npm run openapi:export` atualiza `openapi.json`. Os endpoints de vídeo ainda **não** foram sincronizados com o frontend: rodar `scripts/sync-openapi.sh` fica para a etapa de frontend da Fase 03.

---

<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
