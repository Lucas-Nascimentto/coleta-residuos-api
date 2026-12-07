# Build pela raiz: docker build -f services/coleta-service/Dockerfile .
FROM node:22-alpine
ARG SERVICE=coleta-service
ENV NODE_ENV=production
ENV SERVICE_NAME=${SERVICE}
WORKDIR /app
COPY services/${SERVICE}/package*.json ./
RUN npm ci --omit=dev
COPY services/shared /shared
COPY services/${SERVICE}/src ./src
COPY docs /docs
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
