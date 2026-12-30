# AI-NEGOCE container images (audit PRD-03).
#
# NEVER BUILT on the authoring workstation (no Docker there, 2026-12-30). The first real
# build is the CI job `.github/workflows/container-smoke.yml`; read its result before
# trusting this file.
#
# Two final targets:
#   proxy    Caddy serving the built portal and Intelligence Suite (dist-agentic/) and
#            proxying /api to the API            docker build --target proxy .
#   runtime  API, worker and migrations (default target, last stage)   docker build .
#
# Tests and type checks are run by the CI jobs, not by the image build.

# ---- dependencies (with devDependencies: Vite builds need them) -------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---- front-end builds --------------------------------------------------------------------
FROM deps AS build
COPY . .
# npm run build          -> dist/           legacy ERP/BI/Copilot app (src/). Built so that a
#                                           broken build is noticed; NOT shipped in any image.
# npm run agentic:build  -> dist-agentic/   portal + /suite, BI 360 under /platform/bi/ and
#                                           the fictional CSV scenarios under /platform/bi-demo/.
# The tests below stop the build if the suite is missing or if an extraction directory
# other than the fictional demonstration set reached the output.
RUN npm run build \
 && npm run agentic:build \
 && test -f dist-agentic/index.html \
 && test -f dist-agentic/platform/bi/index.html \
 && test ! -e dist-agentic/Database \
 && test ! -e dist-agentic/data

# ---- production dependencies only --------------------------------------------------------
FROM node:22-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- reverse proxy + static files --------------------------------------------------------
FROM caddy:2-alpine AS proxy
COPY deploy/proxy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist-agentic /srv
# Fails the image build on a syntax error in the Caddyfile. Validated in plain-HTTP mode
# so that the check never depends on certificate management.
RUN SITE_ADDRESS=:80 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
EXPOSE 80 443

# ---- API / worker / migrations -----------------------------------------------------------
FROM node:22-alpine AS runtime
# A container must accept traffic on its interface, which is only allowed with the identity provider.
ENV NODE_ENV=production AUTH_MODE=oidc HOST=0.0.0.0
WORKDIR /app
# The uploads directory exists and belongs to the runtime user before a volume is mounted
# on it: a new named volume takes its ownership from the image.
RUN addgroup -S app && adduser -S -G app -u 10001 app \
 && mkdir -p /app/var/uploads && chown -R app:app /app/var
COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./package.json
# The server runs from TypeScript sources through tsx, exactly like `npm run start:api`.
COPY server ./server
# Runtime imports a versioned Zod contract from ../shared, not only type declarations.
COPY shared ./shared
COPY scripts ./scripts
COPY migrations ./migrations
# Fail image creation if any backend runtime import is absent (including shared contracts).
RUN ./node_modules/.bin/tsx -e 'import("./server/app.ts").then(() => console.log("Backend runtime imports verified"))'
USER app
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3001/api/v1/livez || exit 1
CMD ["./node_modules/.bin/tsx", "server/index.ts"]
