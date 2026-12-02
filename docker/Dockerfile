# Own Your Email has no dependencies to install: copy the code and run it.
# Build from the project folder: docker build -f docker/Dockerfile -t mailroom .
# It lives in docker/ so that Railway, which uses a Dockerfile at the root when it finds one, keeps its own Node build.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY web ./web
COPY site ./site
COPY docs/screenshots ./docs/screenshots
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4455 \
    MAILROOM_DATA=/data
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 4455
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "server/index.js"]
