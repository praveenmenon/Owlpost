package localworkspace

import "github.com/praveenmenon/Owlpost/backend/internal/types"

// Collection mirrors desktop LocalCollectionFile (version 1).
type Collection struct {
	Version     int                    `json:"version"`
	ID          string                 `json:"id"`
	Name        string                 `json:"name"`
	Description string                 `json:"description,omitempty"`
	IsSample    bool                   `json:"isSample,omitempty"`
	Variables   map[string]string      `json:"variables,omitempty"`
	Requests    []SavedRequest         `json:"requests"`
	Stats       *CollectionStats       `json:"stats,omitempty"`
	CreatedAt   string                 `json:"createdAt,omitempty"`
	UpdatedAt   string                 `json:"updatedAt,omitempty"`
	Extra       map[string]interface{} `json:"-"`
}

// CollectionStats mirrors desktop LocalCollectionStats.
type CollectionStats struct {
	HTTPRequestCount int  `json:"httpRequestCount"`
	RPCMethodCount   int  `json:"rpcMethodCount"`
	ItemCount        int  `json:"itemCount"`
	ProtosReady      bool `json:"protosReady"`
}

// SavedRequest mirrors frontend Request / collection JSON entries.
type SavedRequest struct {
	ID                string            `json:"id"`
	Name              string            `json:"name"`
	Method            string            `json:"method"`
	URL               string            `json:"url"`
	GrpcFullMethod    string            `json:"grpcFullMethod,omitempty"`
	HTTPBodyMode      string            `json:"httpBodyMode,omitempty"`
	RawJSONBody       string            `json:"rawJsonBody,omitempty"`
	ProtoMessage      string            `json:"protoMessage,omitempty"`
	ResponseType      string            `json:"responseType,omitempty"`
	ErrorResponseType string            `json:"errorResponseType,omitempty"`
	Headers           []HeaderKV        `json:"headers"`
	Body              []types.BodyField `json:"body"`
	TimeoutSeconds    int               `json:"timeoutSeconds,omitempty"`
	MethodType        string            `json:"methodType,omitempty"`
}

// HeaderKV is a request header key/value pair.
type HeaderKV struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// RequestSummary is returned by list_requests.
type RequestSummary struct {
	ID             string         `json:"id"`
	Name           string         `json:"name"`
	Method         string         `json:"method"`
	URL            string         `json:"url"`
	GrpcFullMethod string         `json:"grpcFullMethod,omitempty"`
	Invocable      bool           `json:"invocable"`
	InvocableReason string        `json:"invocableReason,omitempty"`
	RunSchema      map[string]any `json:"runSchema"`
}

// CollectionSummary is returned by list_collections.
type CollectionSummary struct {
	ID           string           `json:"id"`
	Name         string           `json:"name"`
	Description  string           `json:"description,omitempty"`
	RequestCount int              `json:"requestCount"`
	Stats        *CollectionStats `json:"stats,omitempty"`
}

// EnvConfig holds optional headless variable sources (outside ~/OwlPost).
type EnvConfig struct {
	InlineVars         map[string]string
	BridgeVars         map[string]string
	BridgeVarsUpdatedAt string
	UserDataDir        string
	OwnerSub           string
	ActiveEnv          string
}
