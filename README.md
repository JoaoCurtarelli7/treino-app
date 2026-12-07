# Treino

PWA para registrar treinos: cargas por série, último treino, sugestão de progressão, evolução, peso corporal e fotos dos exercícios. Funciona offline; com conta, os dados sincronizam entre aparelhos.

## Estrutura

```
public/                 front estático (servido pela Vercel, sem build)
  index.html            shell da página
  css/app.css           estilos
  js/main.js            bootstrap, eventos e roteamento de ações
  js/config/            exercícios e modelos de treino (ABC, Full Body)
  js/core/              regras e dados (store, histórico, progressão, fotos, catálogo, cache, api, sync, merge)
  js/ui/                componentes (sheet, mídia, gráfico, timer, campos de plano)
  js/views/             telas (treino, sessão, evolução, histórico, ajustes, conta, editor de treino)
  catalog.json          544 exercícios com nome em português
  img/                  fotos dos exercícios (free-exercise-db, domínio público)
  sw.js                 service worker (offline; nunca cacheia /api)
api/index.js            Vercel Function única: entrega /api/* para o Fastify
server/                 app Fastify (rotas de auth e sync, sessões, hash de senha)
prisma/                 schema e migrations (Postgres)
scripts/dev.js          servidor local: API + front na mesma origem
test/                   testes (node --test)
```

## API

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/auth/register` | cria conta `{ name, email, password }` e abre sessão |
| POST | `/api/auth/login` | `{ email, password }` |
| POST | `/api/auth/logout` | encerra a sessão |
| GET | `/api/auth/me` | usuário da sessão |
| GET | `/api/data` | `{ data, revision }` do usuário |
| PUT | `/api/data` | `{ data, baseRevision }` → `{ revision }` ou `409` com a cópia atual do servidor |

Sessão em cookie `httpOnly` (30 dias, renovada com o uso); o banco guarda só o SHA-256 do token. Senhas com scrypt (nativo do Node).

## Sync

Cada perfil local pode ser ligado a uma conta. O app continua salvando primeiro no aparelho; alterações vão para o servidor 2 s depois (ou ao voltar a internet / abrir o app). Se outro aparelho gravou antes, o servidor responde `409`, o app junta os dois lados (registros unidos por id, o local vence em colisão) e reenvia. O treino em andamento (`draft`) nunca sai do aparelho.

Limitação conhecida: algo apagado num aparelho volta se o outro ainda tiver o registro no momento de um merge. Sem conflito, exclusões propagam normalmente.

## Rodando local

```bash
npm install
cp .env.example .env        # aponte DATABASE_URL para um Postgres
npm run db:migrate
npm run build               # prisma generate
npm run dev                 # http://localhost:3000
npm test                    # usa o DATABASE_URL do .env (use um banco descartável)
```

## Deploy (custo zero)

1. Crie um projeto no [Neon](https://neon.com) (free) e copie a connection string **pooled** (host com `-pooler`).
2. Na Vercel: Settings → Environment Variables → `DATABASE_URL` (Production e Preview).
3. Rode as migrations contra o Neon da sua máquina: `DATABASE_URL="..." npm run db:migrate`.
4. Push na `main` publica. O `vercel.json` serve `public/` e manda `/api/*` para a função.

Plano Hobby da Vercel é só para uso não comercial: ok para desenvolver e testar; ao cobrar de clientes, migrar para o Pro ou mover o front.
