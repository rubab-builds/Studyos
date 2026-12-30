FROM node:22-slim

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV STUDYOS_DATA_DIR=/data

RUN mkdir -p /data/documents /data/tmp_uploads

VOLUME ["/data"]
EXPOSE 3000

CMD ["npm", "start"]
