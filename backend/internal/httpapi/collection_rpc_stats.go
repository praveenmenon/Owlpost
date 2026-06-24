package httpapi

import (
	"context"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

const rpcStatsBackfillBatchSize = 20

var rpcStatsBackfillOnce sync.Once

func countPlainHTTPRequests(requests []*types.Request) int {
	n := 0
	for _, req := range requests {
		if req == nil {
			continue
		}
		if strings.TrimSpace(req.GrpcFullMethod) == "" {
			n++
		}
	}
	return n
}

func buildCollectionStats(requests []*types.Request, rpcCount int, protosReady bool) *types.CollectionStats {
	httpCount := countPlainHTTPRequests(requests)
	return &types.CollectionStats{
		HttpRequestCount: httpCount,
		RpcMethodCount:   rpcCount,
		ItemCount:        httpCount + rpcCount,
		ProtosReady:      protosReady,
	}
}

func (api *API) collectionsTableHasRPCStatsColumns(ctx context.Context) bool {
	if api.pool == nil {
		return false
	}
	var exists bool
	_ = api.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM information_schema.columns
			WHERE table_name='collections' AND column_name='rpc_method_count'
		)`).Scan(&exists)
	return exists
}

// loadProtosForOwnerCollection loads collection protos merged with owner globals (no gin context).
func (api *API) loadProtosForOwnerCollection(ctx context.Context, ownerID uuid.UUID, collectionID string) (map[string][]byte, error) {
	collectionID = strings.TrimSpace(collectionID)
	if collectionID == "" || api.pool == nil {
		return map[string][]byte{}, nil
	}
	collectionUUID, err := uuid.Parse(collectionID)
	if err != nil {
		return nil, ErrInvalidCollectionID
	}

	var ownerOK bool
	if err := api.pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2)`,
		collectionUUID, ownerID,
	).Scan(&ownerOK); err != nil {
		return nil, err
	}
	if !ownerOK {
		return nil, ErrCollectionNotFound
	}

	fileContents := make(map[string][]byte)
	rows, err := api.pool.Query(ctx, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, content string
		if scanErr := rows.Scan(&name, &content); scanErr == nil {
			fileContents[filepath.ToSlash(name)] = []byte(content)
		}
	}

	gRows, err := api.pool.Query(ctx,
		`SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1`,
		ownerID,
	)
	if err != nil {
		return nil, err
	}
	defer gRows.Close()
	for gRows.Next() {
		var name, content string
		var importPath *string
		if scanErr := gRows.Scan(&name, &content, &importPath); scanErr == nil {
			key := filepath.ToSlash(name)
			if importPath != nil && strings.TrimSpace(*importPath) != "" {
				key = filepath.ToSlash(strings.TrimSpace(*importPath))
			}
			if _, exists := fileContents[key]; !exists {
				fileContents[key] = []byte(content)
			}
		}
	}

	return fileContents, nil
}

func (api *API) countRPCMethodsForProtos(fileContents map[string][]byte) (int, bool, error) {
	if len(fileContents) == 0 {
		return 0, true, nil
	}
	reg, err := registry.NewEphemeralFromVirtualFS(fileContents, api.logger)
	if err != nil {
		return 0, false, err
	}
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return 0, false, err
	}
	return len(methods), true, nil
}

// recomputeCollectionRPCStats compiles protos for a collection and persists rpc_method_count.
func (api *API) recomputeCollectionRPCStats(ctx context.Context, ownerID uuid.UUID, collectionID string) error {
	if api.pool == nil {
		return nil
	}
	if !api.collectionsTableHasRPCStatsColumns(ctx) {
		return nil
	}

	fileContents, err := api.loadProtosForOwnerCollection(ctx, ownerID, collectionID)
	if err != nil {
		return err
	}

	rpcCount, protosReady, err := api.countRPCMethodsForProtos(fileContents)
	if err != nil {
		rpcCount = 0
		protosReady = false
	}

	collectionUUID, err := uuid.Parse(collectionID)
	if err != nil {
		return ErrInvalidCollectionID
	}

	_, err = api.pool.Exec(ctx,
		`UPDATE collections SET rpc_method_count=$1, protos_ready=$2 WHERE id=$3 AND owner_id=$4`,
		rpcCount, protosReady, collectionUUID, ownerID,
	)
	return err
}

func (api *API) recomputeCollectionRPCStatsBestEffort(ctx context.Context, ownerID uuid.UUID, collectionID string) {
	if err := api.recomputeCollectionRPCStats(ctx, ownerID, collectionID); err != nil {
		api.logger.Warn().Err(err).
			Str("collectionId", collectionID).
			Str("ownerId", ownerID.String()).
			Msg("Failed to recompute collection RPC stats")
	}
}

func (api *API) recomputeAllCollectionsForOwner(ctx context.Context, ownerID uuid.UUID) {
	if api.pool == nil || ownerID == uuid.Nil {
		return
	}
	rows, err := api.pool.Query(ctx, `SELECT id::text FROM collections WHERE owner_id=$1`, ownerID)
	if err != nil {
		api.logger.Warn().Err(err).Str("ownerId", ownerID.String()).Msg("Failed to list collections for RPC stats recompute")
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if scanErr := rows.Scan(&id); scanErr != nil {
			continue
		}
		api.recomputeCollectionRPCStatsBestEffort(ctx, ownerID, id)
	}
}

func (api *API) recomputeAllCollectionsForOwnerAsync(ownerID uuid.UUID) {
	if ownerID == uuid.Nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		api.recomputeAllCollectionsForOwner(ctx, ownerID)
	}()
}

func (api *API) ownerIDForCollection(ctx context.Context, collectionID string) (uuid.UUID, error) {
	collectionUUID, err := uuid.Parse(collectionID)
	if err != nil {
		return uuid.Nil, ErrInvalidCollectionID
	}
	var ownerID uuid.UUID
	err = api.pool.QueryRow(ctx, `SELECT owner_id FROM collections WHERE id=$1`, collectionUUID).Scan(&ownerID)
	if err == pgx.ErrNoRows {
		return uuid.Nil, ErrCollectionNotFound
	}
	return ownerID, err
}

func (api *API) recomputeCollectionRPCStatsByIDBestEffort(ctx context.Context, collectionID string) {
	if api.pool == nil {
		return
	}
	ownerID, err := api.ownerIDForCollection(ctx, collectionID)
	if err != nil {
		api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to resolve owner for RPC stats")
		return
	}
	api.recomputeCollectionRPCStatsBestEffort(ctx, ownerID, collectionID)
}

// StartRPCStatsBackfill runs once on API startup to populate stats for existing collections.
func (api *API) StartRPCStatsBackfill() {
	if api.pool == nil {
		return
	}
	rpcStatsBackfillOnce.Do(func() {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			defer cancel()
			if !api.collectionsTableHasRPCStatsColumns(ctx) {
				return
			}
			rows, err := api.pool.Query(ctx, `
				SELECT c.id::text, c.owner_id
				FROM collections c
				WHERE c.rpc_method_count = 0
				  AND (
				    EXISTS (SELECT 1 FROM collection_protobufs cp WHERE cp.collection_id = c.id)
				    OR EXISTS (
				      SELECT 1 FROM protobufs p
				      WHERE p.owner_id = c.owner_id AND p.deleted_at IS NULL AND p.active = TRUE
				    )
				  )
				LIMIT $1`, rpcStatsBackfillBatchSize*50)
			if err != nil {
				api.logger.Warn().Err(err).Msg("RPC stats backfill query failed")
				return
			}
			defer rows.Close()
			n := 0
			for rows.Next() {
				var collectionID string
				var ownerID uuid.UUID
				if scanErr := rows.Scan(&collectionID, &ownerID); scanErr != nil {
					continue
				}
				api.recomputeCollectionRPCStatsBestEffort(ctx, ownerID, collectionID)
				n++
				if n%rpcStatsBackfillBatchSize == 0 {
					time.Sleep(100 * time.Millisecond)
				}
			}
			if n > 0 {
				api.logger.Info().Int("count", n).Msg("RPC stats backfill completed")
			}
		}()
	})
}
