FROM node:24-bookworm-slim
WORKDIR /app
RUN npm install --global pnpm@12.5.1
COPY . .
RUN pnpm install --frozen-lockfile && pnpm run build && mkdir -p /app/data && chown node:node /app/data
ENV HOST=0.0.0.0 PORT=8686
USER node
EXPOSE 8686
CMD ["node","server.js"]