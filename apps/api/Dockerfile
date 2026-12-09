FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @flow-ea/shared --workspace @flow-ea/api --include-workspace-root
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @flow-ea/shared && npm run build -w @flow-ea/api
RUN npm prune --omit=dev --workspace @flow-ea/shared --workspace @flow-ea/api --include-workspace-root

FROM node:24-alpine
ARG APP_VERSION=dev
WORKDIR /repo
ENV NODE_ENV=production
ENV APP_VERSION=$APP_VERSION
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/package.json package.json
COPY --from=build /repo/packages/shared/package.json packages/shared/package.json
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/apps/api/package.json apps/api/package.json
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/migrations apps/api/migrations
USER node
CMD ["node", "apps/api/dist/server.js"]
