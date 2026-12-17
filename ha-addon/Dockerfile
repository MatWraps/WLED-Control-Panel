# Home Assistant builds this on your HA box. It downloads the panel source for the
# add-on's version (GitHub tag v<version>) and runs it with Node.
# Fixed base image on purpose: Home Assistant passes its own BUILD_FROM (an image
# without Node), so it is not used here. Pinned to an exact Node release so Home
# Assistant never builds on an older cached image; bump it for Node security releases.
FROM docker.io/library/node:22.24.0-alpine
ARG BUILD_VERSION=2.0.0
WORKDIR /app
ARG SOURCE_URL=https://github.com/MatWraps/wled-control-panel/archive/refs/tags
RUN wget -qO /tmp/src.tar.gz "${SOURCE_URL}/v${BUILD_VERSION}.tar.gz" \
 && tar xzf /tmp/src.tar.gz --strip-components=1 && rm /tmp/src.tar.gz \
 && rm -rf docs packaging sim test start.bat start.sh ha-addon \
 && npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force
COPY run.sh /run.sh
RUN chmod +x /run.sh
ENV PORT=8790 WLED_PANEL_DATA=/data WLED_PANEL_INSTALL=ha-addon
CMD ["/run.sh"]
