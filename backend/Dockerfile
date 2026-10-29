# ---- Build stage ----
FROM golang:1.26-alpine AS builder
WORKDIR /src

RUN apk add --no-cache ca-certificates git

# 1) Copy only go.mod first (go.sum might not exist yet) and download deps
COPY go.mod ./
RUN go mod download

# 2) Copy the rest of the source
COPY . .

# 3) Build static binary for Linux
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /bin/app ./cmd/api

# ---- Runtime stage ----
# Distroless for minimal, non-root runtime
FROM gcr.io/distroless/static:nonroot

# Cloud Run defaults to $PORT; set a sane default (your app should read PORT)
ENV PORT=8080

# Copy the binary and SQL migrations (startup auto-migrate reads MIGRATIONS_DIR)
COPY --from=builder /bin/app /app
COPY --from=builder /src/db/migrations /db/migrations
ENV MIGRATIONS_DIR=/db/migrations

# Run as non-root (already default in this image)
USER nonroot:nonroot

# (EXPOSE is optional; Cloud Run ignores it, but it's fine to keep)
EXPOSE 8080

ENTRYPOINT ["/app"]
    