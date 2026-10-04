# ---- Build stage ----
FROM golang:1.25-alpine AS builder
WORKDIR /src/backend
RUN apk add --no-cache ca-certificates git

# Copy the module manifest from backend/ and download deps
COPY backend/go.mod ./go.mod
# (Optional: if you have backend/go.sum, uncomment next line to cache deps better)
# COPY backend/go.sum ./go.sum
RUN go mod download

# Copy only the backend module sources
COPY backend/ ./

# Build argument for app path (relative to /src/backend)
ARG APP_PATH=./cmd/api

# Build static Linux binary
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -buildvcs=false -ldflags="-s -w" -o /bin/app $APP_PATH

# ---- Runtime stage ----
FROM gcr.io/distroless/static:nonroot
ENV PORT=8080 GIN_MODE=release
COPY --from=builder /bin/app /app
COPY --from=builder /src/backend/db/migrations /db/migrations
ENV MIGRATIONS_DIR=/db/migrations
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app"]