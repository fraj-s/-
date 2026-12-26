FROM node:22-alpine

WORKDIR /app

# تثبيت الاعتماديات المطلوبة لبعض حزم Node
RUN apk add --no-cache git

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js ./

ENV PORT=3000
ENV AUTH_DIR=/data/auth_info

RUN mkdir -p /data/auth_info

EXPOSE 3000

CMD ["node", "server.js"]
