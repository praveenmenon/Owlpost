## Auth0 Integration (Dev Setup)

Frontend: `http://localhost:5173`
Backend API: `http://localhost:8080`

### Environment Variables (dev)

Create a `.env` for backend and a `.env.local` for frontend.

**⚠️ Important:** Replace all placeholder values with your actual Auth0 credentials.

Backend (.env):

```
APP_URL=http://localhost:5173
SESSION_SECRET=your-32-character-random-session-secret
AUTH0_DOMAIN=your-tenant.auth0.com
AUTH0_CLIENT_ID=your-auth0-client-id
AUTH0_CLIENT_SECRET=your-auth0-client-secret
AUTH0_CALLBACK_URL=http://localhost:8080/callback
# Optional when protecting APIs with RS256 tokens
# AUTH0_AUDIENCE=https://owlpost.local/api
```

Frontend (.env.local):

```
VITE_API_BASE=http://localhost:8080
VITE_AUTH0_DOMAIN=your-tenant.auth0.com
VITE_AUTH0_CLIENT_ID=your-auth0-client-id
VITE_AUTH0_AUDIENCE=
VITE_AUTH0_CALLBACK_URL=http://localhost:8080/callback
```

### Setting up Auth0

1. **Create an Auth0 Application:**
   - Go to [Auth0 Dashboard](https://manage.auth0.com/)
   - Create a new "Single Page Application"
   - Note down your Domain, Client ID, and Client Secret

2. **Configure Auth0 Application:**
   - Set Application Type to "Single Page Application"
   - Add the following URLs to your Auth0 application settings:

### Auth0 Dashboard Configuration

- Application Type: Single Page Application
- Allowed Callback URLs:
  - `http://localhost:8080/callback`
- Allowed Logout URLs (ReturnTo):
  - `http://localhost:5173`
  - `http://localhost:8080/logout`
- Allowed Web Origins:
  - `http://localhost:5173`
  - `http://localhost:8080`
- Allowed CORS Origins:
  - `http://localhost:5173`

### App Endpoints

- **Local (dev)**:
  - Login: `GET http://localhost:3000/login`
  - Callback: `GET http://localhost:3000/callback`
  - Logout: `GET http://localhost:3000/logout` (redirects through Auth0 to `ReturnTo`)
  - Session status: `GET http://localhost:3000/me`

- **Hosted (Firebase Hosting)**:
  - **Prod**: marketing canonical host is apex `https://owlpostapp.com` (`www` redirects to apex). App/Auth0 base URL may still be `https://www.owlpostapp.com` until a dedicated auth pass.
    - Login: `GET https://www.owlpostapp.com/login`
    - Callback: `GET https://www.owlpostapp.com/callback`
    - Logout: `GET https://www.owlpostapp.com/logout`
    - Session status: `GET https://www.owlpostapp.com/me`
  - **Test**: `https://test.owlpostapp.com`
    - Login: `GET https://test.owlpostapp.com/login`
    - Callback: `GET https://test.owlpostapp.com/callback`
    - Logout: `GET https://test.owlpostapp.com/logout`
    - Session status: `GET https://test.owlpostapp.com/me`
  - **Dev**: `https://dev.owlpostapp.com`
    - Login: `GET https://dev.owlpostapp.com/login`
    - Callback: `GET https://dev.owlpostapp.com/callback`
    - Logout: `GET https://dev.owlpostapp.com/logout`
    - Session status: `GET https://dev.owlpostapp.com/me`

### Notes

- Sessions are cookie-based (HttpOnly, SameSite=Lax; Secure in prod when `APP_URL` is https).
- Keep tokens out of localStorage. Frontend uses Universal Login; the backend stores tokens in the session. For API requests requiring Bearer tokens, configure `AUTH0_AUDIENCE` and add a JWT middleware to validate access tokens against JWKS (to be added in a subsequent step).

# Owlpost 🚀

Owlpost is a modern, browser-based HTTP client specifically designed for working with Protocol Buffers. Think Postman, but optimized for protobuf workflows with a clean, developer-friendly interface.

## ✨ Features

- **🔧 Protobuf Registry**: Register `.proto` files and browse message types with automatic compilation
- **📁 Collections & Requests**: Organize your API requests logically with inline actions
- **🌍 Environment Management**: Create, edit, and switch between environments with variable management
- **🔤 Variable Interpolation**: Use `{{variables}}` in URLs, headers, and body values with visual feedback
- **📝 Dot-Path Body Editor**: Build nested protobuf messages using intuitive dot notation
- **📊 Smart Response Handling**: Automatic protobuf decoding with error handling and raw response fallback
- **🎯 Header Suggestions**: Intelligent autocomplete for common HTTP headers
- **⚡ Fast & Responsive**: Built with modern web technologies for optimal performance
- **🔄 Real-time Variable Resolution**: See resolved values with color-coded status indicators

## 🏗️ Architecture

Owlpost consists of two main components:

### Backend (Go)
- **Registry Service**: Manages protobuf file compilation and message type discovery
- **Workspace Service**: Handles collections, requests, and environment management
- **Runner Service**: Executes HTTP requests with protobuf encoding/decoding and oneof field handling
- **HTTP API**: RESTful endpoints for all operations with multipart file upload support
- **Variable Interpolation**: Deep traversal and dot-path expansion for complex data structures

### Frontend (React + TypeScript)
- **Modern UI**: Clean, responsive interface built with Tailwind CSS
- **Real-time Preview**: See variable interpolation and resolved values with status indicators
- **Intuitive Editors**: Specialized components for headers, body, and variables
- **State Management**: React Query for efficient data fetching and caching
- **Environment Selector**: Easy switching between environments with persistent state

## 🚀 Quick Start

### Prerequisites
- Go 1.22+
- Node.js 18+
- npm or yarn
- `protoc` compiler (for .proto file processing)

### Development Setup

1. **Clone and navigate to the project:**
   ```bash
   git clone <repository-url>
   cd Owlpost
   ```

2. **Install dependencies:**
   ```bash
   make install-deps
   ```

3. **Start both backend and frontend concurrently:**
   ```bash
   make dev
   ```

   This will start:
   - Backend on `http://localhost:8088`
   - Frontend on `http://localhost:3000`

### Alternative: Run Services Separately

```bash
# Terminal 1: Backend only
make backend

# Terminal 2: Frontend only
make frontend
```

## 📖 Usage Guide

### 1. Register Protobuf Files

Start by registering your `.proto` files:
- Click "Register .proto" in the top bar
- Choose between file path or directory upload
- The app will compile and load all message types automatically

### 2. Manage Environments

Create and manage environment-specific variables:
- Use the environment selector in the top-right corner
- Click the "+" button to create new environments
- Add variables like `base_url`, `api_key`, `auth_token`
- Switch between environments to change variable values

### 3. Create Collections

Organize related requests into collections:
- Click the "+" button in the Collections sidebar section
- Give your collection a name and description
- Optionally add proto file paths and collection-scoped variables

### 4. Add Requests

Create requests within collections:
- Select a collection and click "Add Request" (hover to see inline actions)
- Configure HTTP method, URL, and protobuf message types
- Set up headers with intelligent suggestions and variable support
- Configure separate response types for success and error scenarios

### 5. Use Variables

Leverage environment and collection variables:
- Define variables in collections or environments
- Reference them as `{{variable_name}}` in URLs, headers, and body
- See real-time resolution with green (resolved) or yellow (unresolved) indicators
- Environment variables override collection variables

### 6. Send Requests

Execute your requests:
- Click "Send" to execute the request
- View the response in the bottom panel
- Protobuf responses are automatically decoded to JSON
- See decode errors as warnings while still viewing raw responses

## 🔧 Configuration

### Environment Variables

The backend supports these environment variables:
- `PORT`: Server port (default: 8088)
- `LOG_LEVEL`: Logging level (default: info)
- `PROTO_CACHE_DIR`: Protobuf cache directory
- `DB_DSN`: Postgres DSN (e.g., `postgres://username:password@localhost:5432/database?sslmode=disable`)

### Frontend Configuration

The frontend is configured via:
- `vite.config.ts`: Build and dev server settings (port 3000)
- `tailwind.config.ts`: Styling and theme configuration
- `src/lib/api.ts`: API endpoint configuration

## 🧪 Testing

### Backend Tests
```bash
make test
# or
go test -v ./...
```

### Frontend Tests
```bash
cd frontend
npm test
```

### Integration Tests
```bash
# Run the full test suite
make test
```

## 📦 Building

### Backend Binary
```bash
make build
# or
go build -o dist/owlpost ./cmd/api
```

### Frontend Build
```bash
cd frontend
npm run build
```

### Docker Build
```bash
make docker-build
# or
docker-compose build
```

## 🚀 Deployment

### Local Development
```bash
# Start both services concurrently
make dev

# Or run separately
make backend    # Backend on :8088
make frontend   # Frontend on :3000
```

### Production
```bash
# Build everything
make build

# Run with Docker
make docker-run
```

### Custom domains (prod/test/dev)

Firebase Hosting is configured with 3 sites (dev/test/prod) in `firebase.json`. Custom domains are attached in the Firebase Console:

- **Prod site**: `dh-web-prod`
  - `owlpostapp.com` (marketing canonical)
  - `www.owlpostapp.com` → redirect to `owlpostapp.com`
- **Test site**: `dh-web-test`
  - `test.owlpostapp.com`
- **Dev site**: `dh-web-dev`
  - `dev.owlpostapp.com`

After adding each domain in Firebase Hosting, copy the DNS records Firebase provides into your DNS provider (Squarespace/Google Domains) and wait for HTTPS certificates to provision.

## 🛠️ Development Commands

```bash
make dev          # Start both backend and frontend
make backend      # Start backend only
make frontend     # Start frontend only
make test         # Run all tests
make build        # Build both backend and frontend
make clean        # Clean build artifacts
make fmt          # Format Go code
make lint         # Lint Go code
make install-deps # Install all dependencies
```

## 🔒 Security & Secrets Management

### Environment Variables
- **Never commit real credentials** to version control
- Use `.env` files for local development (already in `.gitignore`)
- Replace all placeholder values with your actual credentials
- Use strong, unique passwords and secrets

### Required Secrets for Development
1. **Auth0 Credentials**: Get these from your Auth0 dashboard
2. **Session Secret**: Generate a secure 32+ character random string
3. **Database Credentials**: Use your local PostgreSQL setup

### Generating Secure Secrets
```bash
# Generate a secure session secret
openssl rand -base64 32

# Or use Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Production Deployment
- Use your cloud provider's secret management (e.g., Google Secret Manager, AWS Secrets Manager)
- Never hardcode secrets in production code
- Use environment variables or secret injection at runtime

## 🗄️ Database (PostgreSQL)

This project persists compiled protobuf descriptor images in PostgreSQL.

- Bring up Postgres locally:

```bash
docker compose up -d db
```

- Connection settings (docker):
  - host: localhost
  - port: 5432
  - user: datahopper
  - password: datahopper
  - database: datahopper

- Set DSN for backend:

```bash
export DB_DSN=postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable
```

### Migrations

Run migrations (from repo root):

```bash
psql "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable" -c "CREATE TABLE IF NOT EXISTS registries (\n  id BIGSERIAL PRIMARY KEY,\n  name TEXT NOT NULL UNIQUE,\n  descriptor_bytes BYTEA NOT NULL,\n  descriptor_sha256 TEXT NOT NULL,\n  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),\n  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()\n);\nCREATE INDEX IF NOT EXISTS idx_registries_sha ON registries(descriptor_sha256);"
```

Alternatively, see `backend/db/migrations/` and apply with your preferred tool (or `make db-migrate`).

### Behavior

- Upload or register protos: backend compiles to a descriptor set, computes SHA256, upserts into `registries` by `name` (currently `default`).
- On startup and schema read paths, backend loads the latest descriptor from DB if in-memory is empty. Parsed descriptor registries are cached by SHA.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Development Guidelines
- Follow Go and TypeScript best practices
- Write tests for new functionality
- Update documentation for API changes
- Use conventional commit messages

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Built with [Go](https://golang.org/) and [React](https://reactjs.org/)
- Styled with [Tailwind CSS](https://tailwindcss.com/)
- Icons from [Lucide](https://lucide.dev/)
- State management with [React Query](https://react-query.tanstack.com/)
- Protobuf handling with [google.golang.org/protobuf](https://pkg.go.dev/google.golang.org/protobuf)

## 📞 Support

- **Issues**: [GitHub Issues](https://github.com/praveenmenon/Owlpost/issues)
- **Discussions**: [GitHub Discussions](https://github.com/praveenmenon/Owlpost/discussions)
- **Documentation**: [Wiki](https://github.com/praveenmenon/Owlpost/wiki)

---

**Owlpost** - Making protobuf API development faster and more enjoyable! 🚀
