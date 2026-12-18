# One image for both roles. What a container does is set by environment variables:
#   API only:     RUN_API=true  RUN_WORKER=false
#   worker only:  RUN_API=false RUN_WORKER=true
#   both:         the defaults
FROM oven/bun:1.3.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN bun run build

FROM oven/bun:1.3.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# Node, not Bun, runs the app, matching `bun run start`.
CMD ["node", "dist/server.js"]
