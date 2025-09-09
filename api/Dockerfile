# Multi-stage build for production-ready Go API
FROM golang:1.22-alpine AS builder

# Install git and ca-certificates for go mod download
RUN apk add --no-cache git ca-certificates tzdata

# Set working directory
WORKDIR /app

# Copy go mod files
COPY go.mod go.sum ./

# Download dependencies
RUN go mod download

# Copy source code
COPY . .

# Build the application
RUN CGO_ENABLED=0 GOOS=linux go build \
    -ldflags="-s -w" \
    -o /bin/app \
    ./cmd/api

# Final stage - minimal distroless image
FROM gcr.io/distroless/static:nonroot

# Copy the binary from builder stage
COPY --from=builder /bin/app /app

# Set environment variables
ENV PORT=8080
ENV GIN_MODE=release

# Expose port
EXPOSE 8080

# Use non-root user
USER nonroot:nonroot

# Set entrypoint
ENTRYPOINT ["/app"]
