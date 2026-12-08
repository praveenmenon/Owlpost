package localworkspace

import "github.com/praveenmenon/Owlpost/backend/internal/types"

// Collection mirrors desktop LocalCollectionFile (version 1 JSON, v2 YAML).
// ImportedFrom records that a collection was created from a share bundle.
type ImportedFrom struct {
	SourceID     string   `json:"sourceId" yaml:"sourceId"`
	ExportedAt   string   `json:"exportedAt" yaml:"exportedAt"`
	TrustedHosts []string `json:"trustedHosts,omitempty" yaml:"trustedHosts,omitempty"`
}

type Collection struct {
	Version       int                    `json:"version" yaml:"-"`
	ID            string                 `json:"id" yaml:"id"`
	Name          string                 `json:"name" yaml:"name"`
	Description   string                 `json:"description,omitempty" yaml:"description,omitempty"`
	IsSample      bool                   `json:"isSample,omitempty" yaml:"isSample,omitempty"`
	ProtoRoots    []string               `json:"protoRoots,omitempty" yaml:"protoRoots,omitempty"`
	Variables     map[string]string      `json:"variables,omitempty" yaml:"variables,omitempty"`
	Requests      []SavedRequest         `json:"requests" yaml:"-"`
	Stats         *CollectionStats       `json:"stats,omitempty" yaml:"stats,omitempty"`
	ImportedFrom  *ImportedFrom          `json:"importedFrom,omitempty" yaml:"importedFrom,omitempty"`
	BundledProtos []string               `json:"bundledProtos,omitempty" yaml:"bundledProtos,omitempty"`
	CreatedAt     string                 `json:"createdAt,omitempty" yaml:"createdAt,omitempty"`
	UpdatedAt     string                 `json:"updatedAt,omitempty" yaml:"updatedAt,omitempty"`
	Slug          string                 `json:"-" yaml:"-"`
	Extra         map[string]interface{} `json:"-" yaml:"-"`
}

// EnvironmentFile is a v2 environment stored as YAML under .owlpost/environments/.
type EnvironmentFile struct {
	Name      string            `json:"name" yaml:"name"`
	Variables map[string]string `json:"variables,omitempty" yaml:"variables,omitempty"`
	// SecretKeys names variables whose values live only in the .local.yml file.
	SecretKeys []string `json:"secretKeys,omitempty" yaml:"secretKeys,omitempty"`
}

// CollectionStats mirrors desktop LocalCollectionStats.
type CollectionStats struct {
	HTTPRequestCount int  `json:"httpRequestCount" yaml:"httpRequestCount"`
	RPCMethodCount   int  `json:"rpcMethodCount" yaml:"rpcMethodCount"`
	ItemCount        int  `json:"itemCount" yaml:"itemCount"`
	ProtosReady      bool `json:"protosReady" yaml:"protosReady"`
}

// SavedRequest mirrors frontend Request / collection JSON entries.
type SavedRequest struct {
	ID                string            `json:"id" yaml:"id"`
	Name              string            `json:"name" yaml:"name"`
	Method            string            `json:"method" yaml:"method"`
	URL               string            `json:"url" yaml:"url"`
	GrpcFullMethod    string            `json:"grpcFullMethod,omitempty" yaml:"grpcFullMethod,omitempty"`
	HTTPBodyMode      string            `json:"httpBodyMode,omitempty" yaml:"httpBodyMode,omitempty"`
	RawJSONBody       string            `json:"rawJsonBody,omitempty" yaml:"rawJsonBody,omitempty"`
	ProtoMessage      string            `json:"protoMessage,omitempty" yaml:"protoMessage,omitempty"`
	ResponseType      string            `json:"responseType,omitempty" yaml:"responseType,omitempty"`
	ErrorResponseType string            `json:"errorResponseType,omitempty" yaml:"errorResponseType,omitempty"`
	Headers           []HeaderKV        `json:"headers" yaml:"headers"`
	Body              []types.BodyField `json:"body" yaml:"body"`
	TimeoutSeconds    int               `json:"timeoutSeconds,omitempty" yaml:"timeoutSeconds,omitempty"`
	MethodType        string            `json:"methodType,omitempty" yaml:"methodType,omitempty"`
}

// HeaderKV is a request header key/value pair.
type HeaderKV struct {
	Key   string `json:"key" yaml:"key"`
	Value string `json:"value" yaml:"value"`
}

// RequestSummary is returned by list_requests.
type RequestSummary struct {
	ID              string         `json:"id"`
	Name            string         `json:"name"`
	Method          string         `json:"method"`
	URL             string         `json:"url"`
	GrpcFullMethod  string         `json:"grpcFullMethod,omitempty"`
	Invocable       bool           `json:"invocable"`
	InvocableReason string         `json:"invocableReason,omitempty"`
	RunSchema       map[string]any `json:"runSchema"`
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
	InlineVars          map[string]string
	BridgeVars          map[string]string
	BridgeVarsUpdatedAt string
	UserDataDir         string
	OwnerSub            string
	ActiveEnv           string
	// Home is ~/OwlPost (or OWLPOST_HOME); env files are read from here.
	Home string
}
