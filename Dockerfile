# ShipLog. Aucune dépendance npm : l'image ne contient que Node.js et le code.
FROM node:22-alpine
LABEL org.opencontainers.image.title="ShipLog" \
      org.opencontainers.image.description="Know exactly what's running in production." \
      org.opencontainers.image.source="https://github.com/GGonzalez2225/ShipLog" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
WORKDIR /app
COPY --chown=node:node package.json server.js LICENSE ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node public ./public
COPY --chown=node:node seed ./seed
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
