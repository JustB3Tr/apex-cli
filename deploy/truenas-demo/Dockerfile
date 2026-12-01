FROM node:22-bookworm-slim
WORKDIR /opt/apex
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund apex-agent-cli@0.21.0 && mkdir /data && chown node:node /data
USER node
ENTRYPOINT ["node", "/opt/apex/node_modules/apex-agent-cli/bin/apex.js", "hub"]
CMD ["--home", "/data", "--host", "127.0.0.1", "--port", "8789"]
