FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node . .
# Never run the web server as root inside the container.
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
