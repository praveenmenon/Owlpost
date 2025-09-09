# ---- Build stage ----
FROM golang:1.23-alpine AS builder
WORKDIR /src/backend
RUN apk add --no-cache ca-certificates git

# Copy the module manifest from backend/ and download deps
COPY backend/go.mod ./go.mod
# (Optional: if you have backend/go.sum, uncomment next line to cache deps better)
# COPY backend/go.sum ./go.sum
RUN go mod download

# Copy only the backend module sources
COPY backend/ ./

# Build static Linux binary (main at backend/cmd/api)
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -buildvcs=false -ldflags="-s -w" -o /bin/app ./cmd/api

# ---- Runtime stage ----
FROM gcr.io/distroless/static:nonroot
ENV PORT=8080 GIN_MODE=release
COPY --from=builder /bin/app /app
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app"]
    