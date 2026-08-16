# Build the UI and compile the server.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build:all

# Runtime: ffmpeg plus the compiled output. No browser, no rendering libraries —
# this process only remuxes finished files, so the image stays small.
FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=8080

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist

EXPOSE 8080
VOLUME /data
CMD ["node", "server-dist/server/index.js"]
