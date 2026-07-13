package identity

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
)

// Profile captures optional user fields to persist/update.
// Nil values mean "do not overwrite the existing value".
type Profile struct {
	DisplayName *string
	Email       *string
	AvatarURL   *string
}

// Repository persists login identities (provider, subject) → user_id.
type Repository interface {
	LookupUserIDByIdentity(ctx context.Context, provider, subject string) (uuid.UUID, error)
	EnsureUserWithIdentity(ctx context.Context, provider, subject string, p Profile) (uuid.UUID, error)
}

// Service is login-identity only: lookup / ensure / profile coalesce on login.
// Handlers keep OIDC HTTP, sessions, delete-account, and reclaim.
type Service struct {
	repo   Repository
	logger zerolog.Logger
}

func NewService(repo Repository, logger zerolog.Logger) *Service {
	return &Service{repo: repo, logger: logger}
}

// LookupUserID returns the canonical user_id for an identity without writes.
// uuid.Nil means not found.
func (s *Service) LookupUserID(ctx context.Context, provider, subject string) (uuid.UUID, error) {
	if s == nil || s.repo == nil {
		return uuid.Nil, fmt.Errorf("identity service not configured")
	}
	return s.repo.LookupUserIDByIdentity(ctx, provider, subject)
}

// EnsureUser resolves (provider, subject) to a user_id, creating rows if needed.
// Callers treat errors as best-effort (continue OIDC login without user_id).
func (s *Service) EnsureUser(ctx context.Context, provider, subject string, p Profile) (uuid.UUID, error) {
	if s == nil || s.repo == nil {
		return uuid.Nil, fmt.Errorf("identity service not configured")
	}
	return s.repo.EnsureUserWithIdentity(ctx, provider, subject, p)
}
