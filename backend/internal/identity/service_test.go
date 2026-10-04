package identity_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/identity"
	"github.com/rs/zerolog"
)

type mockRepo struct {
	lookupFn func(ctx context.Context, provider, subject string) (uuid.UUID, error)
	ensureFn func(ctx context.Context, provider, subject string, p identity.Profile) (uuid.UUID, error)
}

func (m *mockRepo) LookupUserIDByIdentity(ctx context.Context, provider, subject string) (uuid.UUID, error) {
	return m.lookupFn(ctx, provider, subject)
}

func (m *mockRepo) EnsureUserWithIdentity(ctx context.Context, provider, subject string, p identity.Profile) (uuid.UUID, error) {
	return m.ensureFn(ctx, provider, subject, p)
}

func TestService_LookupUserID_delegates(t *testing.T) {
	want := uuid.New()
	repo := &mockRepo{
		lookupFn: func(ctx context.Context, provider, subject string) (uuid.UUID, error) {
			if provider != "auth0" || subject != "abc" {
				t.Fatalf("unexpected args %s %s", provider, subject)
			}
			return want, nil
		},
	}
	svc := identity.NewService(repo, zerolog.Nop())
	got, err := svc.LookupUserID(context.Background(), "auth0", "abc")
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("got %s want %s", got, want)
	}
}

func TestService_EnsureUser_delegatesProfile(t *testing.T) {
	want := uuid.New()
	name := "Ada"
	repo := &mockRepo{
		ensureFn: func(ctx context.Context, provider, subject string, p identity.Profile) (uuid.UUID, error) {
			if p.DisplayName == nil || *p.DisplayName != name {
				t.Fatalf("profile not passed through")
			}
			return want, nil
		},
	}
	svc := identity.NewService(repo, zerolog.Nop())
	got, err := svc.EnsureUser(context.Background(), "google-oauth2", "sub-1", identity.Profile{
		DisplayName: &name,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("got %s want %s", got, want)
	}
}

func TestService_EnsureUser_propagatesError(t *testing.T) {
	boom := errors.New("db down")
	repo := &mockRepo{
		ensureFn: func(ctx context.Context, provider, subject string, p identity.Profile) (uuid.UUID, error) {
			return uuid.Nil, boom
		},
	}
	svc := identity.NewService(repo, zerolog.Nop())
	_, err := svc.EnsureUser(context.Background(), "auth0", "x", identity.Profile{})
	if !errors.Is(err, boom) {
		t.Fatalf("expected boom, got %v", err)
	}
}

func TestService_NilSafe(t *testing.T) {
	var svc *identity.Service
	_, err := svc.LookupUserID(context.Background(), "a", "b")
	if err == nil {
		t.Fatal("expected error for nil service")
	}
	_, err = svc.EnsureUser(context.Background(), "a", "b", identity.Profile{})
	if err == nil {
		t.Fatal("expected error for nil service")
	}
}
