# cloud_gateway_service/Dockerfile
# Ultra-lightweight, high-performance container for NITI ENTITY Cloud Gateway Relay
# Requires Node.js >= 22.5.0 for native node:sqlite DatabaseSync support
FROM node:22.14.0-alpine

# Set working directory
WORKDIR /app

# Copy application files
COPY package.json ./
COPY server.js ./

# Create persistent data directory
RUN mkdir -p /data

# Expose HTTP port (Railway and Render bind automatically via PORT env)
EXPOSE 8080

# Environment variables defaults
# CRITICAL: A Railway Persistent Volume must be attached to /data in the dashboard
ENV PORT=8080
ENV NODE_ENV=production
ENV GATEWAY_DATA_DIR=/data
ENV DATA_DIR=/data

# Health and readiness check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/ready || exit 1

# Start server
CMD ["node", "server.js"]
