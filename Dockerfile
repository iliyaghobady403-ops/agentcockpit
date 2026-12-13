# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
RUN apk add --no-cache git && git config --system --add safe.directory '*'
WORKDIR /app
ENV NODE_ENV=production AGENTCOCKPIT_NO_OPEN=1 AGENTCOCKPIT_HOME=/data
COPY --from=build /app/package.json ./
COPY --from=build /app/bin ./bin
COPY --from=build /app/dist ./dist
LABEL org.opencontainers.image.title="AgentCockpit" \
      org.opencontainers.image.description="Mission control for AI coding agents" \
      org.opencontainers.image.source="https://github.com/iliyaghobady403-ops/agentcockpit" \
      org.opencontainers.image.authors="@qyyur (https://t.me/qyyur)" \
      org.opencontainers.image.licenses="MIT"
EXPOSE 4173
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:4173/api/health || exit 1
ENTRYPOINT ["node", "bin/agentcockpit.js"]
CMD ["start", "--host", "0.0.0.0", "--port", "4173", "--repo", "/workspace", "--no-open"]
