# ---- Build stage ----
FROM golang:1.24-alpine AS builder
WORKDIR /src

# Optional build tools (protoc only needed if you generate code at build time)
RUN apk add --no-cache ca-certificates git protobuf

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

# Copy the binary from the builder
COPY --from=builder /bin/app /app

# Run as non-root (already default in this image)
USER nonroot:nonroot

# (EXPOSE is optional; Cloud Run ignores it, but it's fine to keep)
EXPOSE 8080

ENTRYPOINT ["/app"]
    