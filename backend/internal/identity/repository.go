package identity

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
)

// PostgresRepository implements Repository against PostgreSQL.
type PostgresRepository struct {
	pool   *pgxpool.Pool
	logger zerolog.Logger
}

func NewPostgresRepository(pool *pgxpool.Pool, logger zerolog.Logger) *PostgresRepository {
	return &PostgresRepository{pool: pool, logger: logger}
}

func (r *PostgresRepository) LookupUserIDByIdentity(ctx context.Context, provider, subject string) (uuid.UUID, error) {
	if r == nil || r.pool == nil {
		return uuid.Nil, fmt.Errorf("identity repository not configured")
	}
	var userID uuid.UUID
	err := r.pool.QueryRow(ctx,
		`SELECT user_id FROM user_identities WHERE provider=$1 AND subject=$2`,
		provider, subject).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err != nil {
		return uuid.Nil, err
	}
	return userID, nil
}

// EnsureUserWithIdentity resolves (provider, subject) to a user_id.
// If the identity does not exist, it creates both the users row and the user_identities row.
// The operation runs in a serializable transaction with SELECT ... FOR UPDATE
// to prevent duplicate creation under concurrent logins.
func (r *PostgresRepository) EnsureUserWithIdentity(
	ctx context.Context,
	provider, subject string,
	p Profile,
) (uuid.UUID, error) {
	if r == nil || r.pool == nil {
		return uuid.Nil, fmt.Errorf("identity repository not configured")
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return uuid.Nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var userID uuid.UUID
	err = tx.QueryRow(ctx,
		`SELECT user_id
		   FROM user_identities
		  WHERE provider=$1 AND subject=$2
		  FOR UPDATE`,
		provider, subject,
	).Scan(&userID)

	switch {
	case errors.Is(err, pgx.ErrNoRows):
		userID = uuid.New()

		if _, e := tx.Exec(ctx,
			`INSERT INTO users (id, display_name, primary_email, avatar_url)
			 VALUES ($1, $2, $3, $4)`,
			userID, p.DisplayName, p.Email, p.AvatarURL,
		); e != nil {
			r.logger.Error().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("insert users failed")
			return uuid.Nil, e
		}

		if _, e := tx.Exec(ctx,
			`INSERT INTO user_identities (id, user_id, provider, subject, is_primary)
			 VALUES ($1, $2, $3, $4, true)
			 ON CONFLICT (provider, subject)
			 DO UPDATE SET updated_at = NOW()`,
			uuid.New(), userID, provider, subject,
		); e != nil {
			r.logger.Error().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("insert user_identities failed")
			return uuid.Nil, e
		}

	case err != nil:
		return uuid.Nil, err

	default:
		if _, e := tx.Exec(ctx,
			`UPDATE user_identities
			    SET updated_at = NOW()
			  WHERE provider=$1 AND subject=$2`,
			provider, subject,
		); e != nil {
			r.logger.Warn().Err(e).
				Str("provider", provider).Str("subject", subject).
				Str("userID", userID.String()).
				Msg("update identity timestamp failed")
		}
	}

	if _, e := tx.Exec(ctx,
		`UPDATE users
		    SET display_name = COALESCE($2, display_name),
		        primary_email = COALESCE($3, primary_email),
		        avatar_url    = COALESCE($4, avatar_url),
		        updated_at    = NOW()
		  WHERE id = $1`,
		userID, p.DisplayName, p.Email, p.AvatarURL,
	); e != nil {
		r.logger.Warn().Err(e).
			Str("userID", userID.String()).
			Msg("update users failed")
	}

	if err := tx.Commit(ctx); err != nil {
		return uuid.Nil, err
	}
	return userID, nil
}
