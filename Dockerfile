# Runs the panel in a container. Use host networking so mDNS and the subnet scan can see your LAN:
#   docker build -t wled-panel . && docker run -d --network host -v wled-panel-data:/data wled-panel
# Pinned to an exact Node release so a rebuild never reuses an older cached image.
# Bump it when Node ships a security release.
FROM node:22.24.0-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ENV PORT=8790 WLED_PANEL_DATA=/data WLED_PANEL_INSTALL=docker
EXPOSE 8790
CMD ["node", "server.js"]
