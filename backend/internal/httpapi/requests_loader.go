package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func (api *API) requestsTableHasJSONBodyColumns(ctx context.Context) bool {
	if api.pool == nil {
		return false
	}
	api.requestsJSONColsOnce.Do(func() {
		var exists bool
		_ = api.pool.QueryRow(ctx, `
			SELECT EXISTS(
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = current_schema()
				  AND table_name = 'requests'
				  AND column_name = 'http_body_mode'
			)`).Scan(&exists)
		api.requestsHasJSONCols = exists
	})
	return api.requestsHasJSONCols
}

func (api *API) loadCollectionRequests(ctx context.Context, collectionID uuid.UUID, hasJSONCols bool) ([]*types.Request, error) {
	query := `
		SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at, grpc_full_method
		FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`
	if hasJSONCols {
		query = `
		SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at, grpc_full_method, http_body_mode, raw_json_body
		FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`
	}

	reqRows, err := api.pool.Query(ctx, query, collectionID)
	if err != nil {
		return nil, err
	}
	defer reqRows.Close()

	requests := make([]*types.Request, 0)
	for reqRows.Next() {
		var rid uuid.UUID
		var rname, verb, url string
		var hdrsJSON, bodyJSON []byte
		var protoFQ, respFQ, errRespFQ sql.NullString
		var lastRespJSON []byte
		var lastRespAt sql.NullTime
		var grpcFullMethod sql.NullString
		var httpBodyMode, rawJSONBody sql.NullString

		var scanErr error
		if hasJSONCols {
			scanErr = reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt, &grpcFullMethod, &httpBodyMode, &rawJSONBody)
		} else {
			scanErr = reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt, &grpcFullMethod)
		}
		if scanErr != nil {
			return nil, wrapRequestRowScanError(scanErr)
		}

		headers := parseHeadersJSON(hdrsJSON)
		body := parseBodyJSON(bodyJSON)
		var last map[string]any
		if len(lastRespJSON) > 0 {
			_ = json.Unmarshal(lastRespJSON, &last)
		}
		var lastAtPtr *time.Time
		if lastRespAt.Valid {
			la := lastRespAt.Time
			lastAtPtr = &la
		}
		req := &types.Request{
			ID:                rid.String(),
			Name:              rname,
			Method:            verb,
			URL:               url,
			Headers:           headers,
			Body:              body,
			ProtoMessage:      protoFQ.String,
			ResponseType:      respFQ.String,
			ErrorResponseType: errRespFQ.String,
			LastResponse:      last,
			LastResponseAt:    lastAtPtr,
		}
		if grpcFullMethod.Valid {
			req.GrpcFullMethod = grpcFullMethod.String
		}
		if hasJSONCols {
			if httpBodyMode.Valid {
				req.HttpBodyMode = httpBodyMode.String
			}
			if rawJSONBody.Valid {
				req.RawJSONBody = rawJSONBody.String
			}
		}
		requests = append(requests, req)
	}
	if err := reqRows.Err(); err != nil {
		return nil, err
	}
	return requests, nil
}

// loadCollectionRequestsCompat returns an empty slice when the requests query fails.
func (api *API) loadCollectionRequestsCompat(ctx context.Context, collectionID uuid.UUID, collectionName string, hasJSONCols bool) []*types.Request {
	requests, err := api.loadCollectionRequests(ctx, collectionID, hasJSONCols)
	if err != nil {
		api.logger.Warn().Err(err).Str("collection_id", collectionID.String()).Str("collection_name", collectionName).Msg("failed to load collection requests")
		return make([]*types.Request, 0)
	}
	return requests
}

func wrapRequestRowScanError(err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("scan request row: %w", err)
}
