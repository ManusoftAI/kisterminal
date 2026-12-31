# Builds everything and runs the development page. Tests:
#   docker run --rm webterm-dev npm test -w webterm-server
#   docker run --rm webterm-dev npm test -w webterm-client
FROM node:22-alpine
RUN apk add --no-cache python3 make g++ util-linux bash tmux
WORKDIR /webterm
COPY package.json package-lock.json* ./
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
COPY dev/package.json dev/
# The headers are part of the image, otherwise node-gyp downloads them from nodejs.org
ENV npm_config_nodedir=/usr/local
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build && npm run build -w webterm-dev
CMD ["npm", "start", "-w", "webterm-dev"]
