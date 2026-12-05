FROM node:22-slim AS build
WORKDIR /src
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/*.cjs ./
COPY --from=build /src/dist ./dist
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.cjs"]
