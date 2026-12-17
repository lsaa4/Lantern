# Stage 1: Build Go LAN scanner for the target Linux architecture
FROM golang:1.24-alpine AS scanner-builder
WORKDIR /src/scanner
COPY scanner/go.mod scanner/go.sum* ./
RUN go mod download || true
COPY scanner/ ./
RUN CGO_ENABLED=0 go build -buildvcs=false -ldflags "-s -w" -o /out/scanner .

# Stage 2: Build React frontend
FROM node:20-bookworm-slim AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 3: Production runtime
FROM node:20-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    iputils-ping \
    iproute2 \
    net-tools \
    dnsutils \
    traceroute \
    whois \
    ca-certificates \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/package.json backend/package-lock.json* ./backend/
RUN cd backend && npm ci --omit=dev --no-audit --no-fund \
    && apt-get purge -y --auto-remove build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY backend/src ./backend/src
COPY backend/scripts ./backend/scripts
COPY --from=scanner-builder /out/scanner ./backend/bin/scanner
COPY --from=frontend-builder /src/frontend/dist ./frontend/dist
COPY mikan_scanner.py banner.txt VERSION README.md LICENSE ./

RUN chmod +x ./backend/bin/scanner && mkdir -p /app/backend/data

ENV NODE_ENV=production \
    PORT=5173

EXPOSE 5173

VOLUME ["/app/backend/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5173) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/src/index.js"]
