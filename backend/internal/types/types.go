package types

import "time"

// Variable represents a key-value variable
type Variable struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// HeaderKV represents a header key-value pair
type HeaderKV struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// BodyField represents a body field with dot-path and value
type BodyField struct {
	Path  string      `json:"path"`
	Value interface{} `json:"value"`
}

// Request represents an HTTP request configuration
type Request struct {
	ID                string         `json:"id"`
	Name              string         `json:"name"`
	Method            string         `json:"method"`
	URL               string         `json:"url"`
	GrpcFullMethod    string         `json:"grpcFullMethod,omitempty"`    // Full gRPC method e.g. pkg.Service/Method; set for gRPC-backed saved requests
	HttpBodyMode      string         `json:"httpBodyMode,omitempty"`      // json or protobuf
	RawJSONBody       string         `json:"rawJsonBody,omitempty"`       // persisted raw JSON body when HttpBodyMode=json
	ProtoMessage      string         `json:"protoMessage,omitempty"`      // FQN of request message type
	ResponseType      string         `json:"responseType,omitempty"`      // FQN of success response message type
	ErrorResponseType string         `json:"errorResponseType,omitempty"` // FQN of error response message type
	Headers           []HeaderKV     `json:"headers"`
	Body              []BodyField    `json:"body"`
	TimeoutSeconds    int            `json:"timeoutSeconds"`
	CreatedAt         time.Time      `json:"createdAt"`
	UpdatedAt         time.Time      `json:"updatedAt"`
	LastResponse      map[string]any `json:"lastResponse,omitempty"`
	LastResponseAt    *time.Time     `json:"lastResponseAt,omitempty"`
}

// RPCMethod represents an RPC method discovered from a .proto file
type RPCMethod struct {
	ServiceName    string `json:"serviceName"` // e.g. "UserService"
	MethodName     string `json:"methodName"`  // e.g. "CreateUser"
	FullMethod     string `json:"fullMethod"`  // "package.Service/Method"
	InputType      string `json:"inputType"`   // FQN of request message
	OutputType     string `json:"outputType"`  // FQN of response message
	IsClientStream bool   `json:"isClientStream"`
	IsServerStream bool   `json:"isServerStream"`
	MethodType     string `json:"methodType"`           // UNARY, SERVER_STREAMING, CLIENT_STREAMING, BIDI_STREAMING
	SourceProto    string `json:"sourceProto"`          // Proto filename it came from
	HttpMethod     string `json:"httpMethod,omitempty"` // From custom options, if present
	HttpUri        string `json:"httpUri,omitempty"`    // From custom options, if present
}

// CollectionStats summarizes request counts for sidebar badges without loading full RPC metadata.
type CollectionStats struct {
	HttpRequestCount int  `json:"httpRequestCount"`
	RpcMethodCount   int  `json:"rpcMethodCount"`
	ItemCount        int  `json:"itemCount"`
	ProtosReady      bool `json:"protosReady"`
}

// Collection represents a group of related requests
// ImportedFrom marks a collection created from a share bundle.
type ImportedFrom struct {
	SourceID     string   `json:"sourceId"`
	ExportedAt   string   `json:"exportedAt"`
	TrustedHosts []string `json:"trustedHosts,omitempty"`
}

type Collection struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Description  string            `json:"description"`
	IsSample     bool              `json:"isSample"`
	ProtoRoots   []string          `json:"protoRoots"` // Paths to .proto files
	Variables    map[string]string `json:"variables"`  // Collection-scoped variables
	Requests     []*Request        `json:"requests"`
	RPCMethods   []*RPCMethod      `json:"rpcMethods,omitempty"` // RPC methods from proto files
	Stats        *CollectionStats  `json:"stats,omitempty"`
	ImportedFrom *ImportedFrom     `json:"importedFrom,omitempty"`
	CreatedAt    time.Time         `json:"createdAt"`
	UpdatedAt    time.Time         `json:"updatedAt"`
}

// Environment represents a set of variables for different contexts
type Environment struct {
	Name         string                       `json:"name"`
	Variables    map[string]string            `json:"variables"`
	SecretKeys   []string                     `json:"secretKeys,omitempty"`
	VariableMeta map[string]VariableMetaEntry `json:"variableMeta,omitempty"`
}

// VariableMetaEntry marks per-variable secret classification from the client.
type VariableMetaEntry struct {
	IsSecret bool `json:"isSecret"`
}

// CreateCollectionRequest represents the request to create a collection
type CreateCollectionRequest struct {
	Name         string            `json:"name" binding:"required"`
	Description  string            `json:"description"`
	ProtoRoots   []string          `json:"protoRoots"`
	Variables    map[string]string `json:"variables"`
	ImportedFrom *ImportedFrom     `json:"importedFrom,omitempty"`
}

// UpdateCollectionRequest is the body for PUT /api/collections/:id.
// ImportedFrom in the body is ignored; TrustedHostsAdd appends hosts.
type UpdateCollectionRequest struct {
	Name            string   `json:"name"`
	Description     string   `json:"description"`
	ProtoRoots      []string `json:"protoRoots"`
	TrustedHostsAdd []string `json:"trustedHostsAdd,omitempty"`
	// ImportedFrom is accepted then ignored so ordinary edits never fail.
	ImportedFrom *ImportedFrom `json:"importedFrom,omitempty"`
}

// CreateRequestRequest represents the request to create a request
type CreateRequestRequest struct {
	Name              string      `json:"name" binding:"required"`
	Method            string      `json:"method" binding:"required"`
	URL               string      `json:"url" binding:"required"`
	HttpBodyMode      string      `json:"httpBodyMode,omitempty"`
	RawJSONBody       string      `json:"rawJsonBody,omitempty"`
	ProtoMessage      string      `json:"protoMessage"`
	ResponseType      string      `json:"responseType"`
	ErrorResponseType string      `json:"errorResponseType"`
	Headers           []HeaderKV  `json:"headers"`
	Body              []BodyField `json:"body"`
	TimeoutSeconds    int         `json:"timeoutSeconds"`
}

// UpdateRequestRequest represents the request to update a request
type UpdateRequestRequest struct {
	Name              string      `json:"name"`
	Method            string      `json:"method"`
	URL               string      `json:"url"`
	HttpBodyMode      *string     `json:"httpBodyMode,omitempty"`
	RawJSONBody       *string     `json:"rawJsonBody,omitempty"`
	ProtoMessage      string      `json:"protoMessage"`
	ResponseType      string      `json:"responseType"`
	ErrorResponseType string      `json:"errorResponseType"`
	Headers           []HeaderKV  `json:"headers"`
	Body              []BodyField `json:"body"`
	TimeoutSeconds    int         `json:"timeoutSeconds"`
}

// RunRequest represents a request to execute an HTTP request
type RunRequest struct {
	Method       string            `json:"method" binding:"required"`
	URL          string            `json:"url" binding:"required"`
	ProtoMessage string            `json:"protoMessage,omitempty"`
	ResponseType string            `json:"responseType,omitempty"`
	Headers      map[string]string `json:"headers"`
	Body         []BodyField       `json:"body"`
	Timeout      int               `json:"timeout"`
	Variables    map[string]string `json:"variables"`
}

// RunResponse represents the response from executing an HTTP request
type RunResponse struct {
	Status      int               `json:"status"`
	Headers     map[string]string `json:"headers"`
	Body        []byte            `json:"body"`
	DecodedBody interface{}       `json:"decodedBody,omitempty"`
	RawBody     string            `json:"rawBody"`
	Error       string            `json:"error,omitempty"`
	Duration    time.Duration     `json:"duration"`
}

// MessageType represents a Protobuf message type
type MessageType struct {
	FQN         string `json:"fqn"`
	Package     string `json:"package"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

// RegisterProtoRequest represents a request to register Protobuf files
type RegisterProtoRequest struct {
	Paths    []string `json:"paths" binding:"required"`
	Includes []string `json:"includes"`
}

// ProtobufDescriptor represents a protobuf descriptor file
type ProtobufDescriptor struct {
	ID           int       `json:"id"`
	Name         string    `json:"name"`
	Content      string    `json:"content"`
	Version      string    `json:"version,omitempty"`
	ImportPath   *string   `json:"importPath,omitempty"`
	Scope        string    `json:"scope"`                  // "global" or "collection"
	CollectionID *string   `json:"collectionId,omitempty"` // nil for global, collection ID for collection-scoped
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// CollectionProtobuf represents a collection-specific protobuf descriptor
type CollectionProtobuf struct {
	ID           int       `json:"id"`
	CollectionID string    `json:"collectionId"` // UUID string
	Name         string    `json:"name"`
	Content      string    `json:"content"`
	ImportPath   *string   `json:"importPath,omitempty"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// ProtobufRegistrationRequest represents a request to register a protobuf descriptor
type ProtobufRegistrationRequest struct {
	Name         string  `json:"name" binding:"required"`
	Content      string  `json:"content" binding:"required"`
	Scope        string  `json:"scope" binding:"required,oneof=global collection"`
	CollectionID *string `json:"collectionId,omitempty"` // Required when scope is "collection"
}
