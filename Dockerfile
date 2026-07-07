FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache tzdata

COPY package.json ./
COPY config ./config
COPY public ./public
COPY server ./server
COPY tools ./tools

RUN mkdir -p /app/logs /app/state \
    && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    TZ=Europe/Vienna \
    HOST=0.0.0.0 \
    PORT=4173 \
    ECONET24_REQUIRE_CREDENTIALS=true

EXPOSE 4173

CMD ["node", "server/server.mjs"]
