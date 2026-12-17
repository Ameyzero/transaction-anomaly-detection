FROM node:20-alpine
WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .

# Seed the Redis risk-watchlist first, then launch the worker.
CMD ["sh", "-c", "npm run seed && npm start"]
