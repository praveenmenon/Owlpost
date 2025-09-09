# ---- Build stage ----
FROM golang:1.22-alpine AS builder
WORKDIR /src

# Tools needed only at build time
RUN apk add --no-cache ca-certificates git protobuf

# Copy only go.mod first (no go.sum required)
COPY go.mod ./
RUN go mod download

# Now copy the rest of the source
COPY . .

# Build a static Linux binary
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /bin/app ./cmd/api

# ---- Runtime stage ----
FROM gcr.io/distroless/static:nonroot

# Cloud Run uses $PORT; keep a default
ENV PORT=8080
ENV GIN_MODE=release

# Copy the binary from builder
COPY --from=builder /bin/app /app

# Run as non-root
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app"]
    