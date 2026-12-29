FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
ENV PAYDAY_DEMO=yes NODE_ENV=production
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.js"]
