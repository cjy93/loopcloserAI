# Google Cloud Run Dockerfile for LoopCloser AI (project: justbuildlah / affable-fabric-516802-v2)
FROM node:20-slim

WORKDIR /app

# Install dependencies first for layer caching
COPY package*.json ./
RUN npm install --omit=dev=false

# Copy source and build Vite frontend into dist/
COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npm", "run", "start"]
