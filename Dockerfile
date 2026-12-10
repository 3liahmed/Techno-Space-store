# Works on Render, Railway, Fly.io, a VPS, etc.
FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 3000
# Runs as root so it can write to the mounted /data disk on Render.
CMD ["npm", "run", "start:prod"]
