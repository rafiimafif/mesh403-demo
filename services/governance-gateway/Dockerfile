FROM node:22.23.5-alpine

RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack /opt/yarn* \
 && addgroup -g 10001 -S appgroup \
 && adduser -u 10001 -S appuser -G appgroup

WORKDIR /app
COPY --chown=10001:10001 server.js ./server.js

USER 10001
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "server.js"]
