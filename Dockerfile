# For developing and testing, not for running: in a container there is nothing to open a shell on.
#   docker build -t kisterminal-dev . && docker run --rm --init kisterminal-dev npm test
FROM node:22-alpine
RUN apk add --no-cache python3 make g++ util-linux bash tmux
WORKDIR /kisterminal
COPY package.json package-lock.json* ./
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
COPY app/package.json app/
COPY demo/package.json demo/
# The headers are part of the image, otherwise node-gyp downloads them from nodejs.org
ENV npm_config_nodedir=/usr/local
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build
CMD ["npm", "test"]
