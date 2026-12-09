FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @flow-ea/shared --workspace @flow-ea/web --include-workspace-root
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @flow-ea/shared && npm run build -w @flow-ea/web

FROM nginx:1.29-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 apps/web/40-flow-ea-config.sh /docker-entrypoint.d/40-flow-ea-config.sh
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
