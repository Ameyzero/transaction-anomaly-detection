FROM node:20-alpine
WORKDIR /app

# Install deps first so Docker can cache this layer.
COPY package.json ./
RUN npm install

# Copy the rest of the source.
COPY . .

EXPOSE 3000
CMD ["npm", "start"]
