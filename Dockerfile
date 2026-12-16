FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY package.json server.js checkout.js ./
ENV DB_PATH=/data/checkout.sqlite PORT=3000
USER node
EXPOSE 3000
CMD ["node","server.js"]
