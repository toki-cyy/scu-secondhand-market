# 生产镜像：只装运行必需的东西
# 特意不 COPY scripts/（自检脚本）和 tools/（便携 DB Browser，约 48MB）：
# 线上用不到，只会拖慢构建、把镜像撑大。
FROM node:24.22.3-bookworm-slim

ENV NODE_ENV=production
ENV PORT=10000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY backend ./backend
COPY css ./css
COPY images ./images
COPY js ./js
COPY .env.example ./
COPY README.md ./
COPY *.html ./

# 免费层没有持久盘，这个目录只是让 SQLite 有个可写位置
RUN mkdir -p /app/data

EXPOSE 10000

CMD ["node", "server.js"]
