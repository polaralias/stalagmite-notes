FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor/ ./vendor/
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY src/ ./src/
COPY packages/workspace-ui/ ./packages/workspace-ui/
COPY public/ ./public/
RUN npm run build
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
ARG TIKA_VERSION=3.3.3
ARG TIKA_SHA512=3c6e62e864e32af234832ec6d928bbc58692d3ddd60564cd8c80dee7e161653d6efcba373b6cc9468c778010bea92bdee5ca75ab24f01923480bec1b29b573fd
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl openjdk-17-jre-headless poppler-utils tesseract-ocr tesseract-ocr-eng pandoc weasyprint fonts-dejavu-core \
    && mkdir -p /opt/tika \
    && curl -fsSL "https://repo.maven.apache.org/maven2/org/apache/tika/tika-app/${TIKA_VERSION}/tika-app-${TIKA_VERSION}.jar" -o /opt/tika/tika.jar \
    && echo "${TIKA_SHA512}  /opt/tika/tika.jar" | sha512sum -c - \
    && apt-get purge -y curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY LICENSE NOTICE ./
COPY *.mjs ./
COPY src/markdown-edit.js src/bm25.js src/note-properties.js src/render-note.js src/split-note-frontmatter.js ./src/
RUN mkdir -p /vault/notes /vault/data /vault/source /vault/state /vault/deleted && chown -R node:node /vault
ENV NODE_ENV=production BIND=0.0.0.0 PORT=8765 TIKA_JAR=/opt/tika/tika.jar \
    NOTES_DIR=/vault/notes DATA_DIR=/vault/data SOURCE_DIR=/vault/source APP_STATE_DIR=/vault/state DELETED_DIR=/vault/deleted
USER node
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node","-e","const url=new URL(process.env.APP_ORIGIN || 'http://127.0.0.1:8765');fetch('http://127.0.0.1:'+process.env.PORT+'/healthz',{headers:{host:url.host}}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "hosted.mjs"]
