# ---- build stage ----
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache python3 make g++ openssl
COPY package*.json ./
COPY shared/package.json ./shared/
COPY apps/backend/package.json ./apps/backend/
COPY apps/web/package.json ./apps/web/
COPY apps/backend/prisma ./apps/backend/prisma
RUN npm ci
COPY . .
RUN npm run build --workspace=@noq/shared
RUN npm run build --workspace=backend

# ---- run stage ----
FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache openssl
COPY --from=build /app/apps/backend/dist ./dist
COPY --from=build /app/apps/backend/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/backend/prisma ./prisma
COPY --from=build /app/shared/package.json ./shared/
COPY --from=build /app/shared/dist ./shared/dist
EXPOSE 3000
CMD ["node", "dist/src/index.js"]