package runner

import (
	"net/http"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// RunReq represents a request to execute an HTTP request
type RunReq struct {
	Method            string            `json:"method" binding:"required"`
	URL               string            `json:"url" binding:"required"`
	HttpBodyMode      string            `json:"httpBodyMode,omitempty"`       // json or protobuf; defaults to protobuf behavior when empty
	RawJSONBody       string            `json:"rawJsonBody,omitempty"`        // used when httpBodyMode=json
	ProtoMessage      string            `json:"protoMessage,omitempty"`      // FQN of request message type
	ResponseType      string            `json:"responseType,omitempty"`      // FQN of success response message type
	ErrorResponseType string            `json:"errorResponseType,omitempty"` // FQN of error response message type
	Headers           map[string]string `json:"headers"`
	Body              []types.BodyField `json:"body"`
	TimeoutSeconds    int               `json:"timeoutSeconds"`
	Variables         map[string]string `json:"variables"`
	CollectionId      string            `json:"collectionId,omitempty"`
	RequestId         string            `json:"requestId,omitempty"`
	MethodType        string            `json:"methodType,omitempty"` // UNARY, SERVER_STREAMING, CLIENT_STREAMING, BIDI_STREAMING
	// CheckRedirect, when set, replaces the HTTP client's redirect policy.
	// Not part of the JSON API; the server attaches it for imported collections.
	CheckRedirect func(*http.Request, []*http.Request) error `json:"-"`
}

// RunRes represents the response from executing an HTTP request
type RunRes struct {
	Status              int               `json:"status"`
	Headers             map[string]string `json:"headers"`
	Decoded             string            `json:"decoded,omitempty"`             // JSON representation if protobuf response
	Raw                 string            `json:"raw,omitempty"`                 // Raw response body
	DecodeError         string            `json:"decodeError,omitempty"`
	NetworkDurationMs   int64             `json:"networkDurationMs,omitempty"`   // HTTP round-trip time only (excludes encode/decode)
	EncodeDurationMs    int64             `json:"encodeDurationMs,omitempty"`    // Protobuf body encoding time
	DecodeDurationMs    int64             `json:"decodeDurationMs,omitempty"`    // Protobuf response decoding time
	RequestHeaderBytes  int64             `json:"requestHeaderBytes,omitempty"`  // Actual sent request headers size
	RequestBodyBytes    int64             `json:"requestBodyBytes,omitempty"`   // Actual sent request body size
	GrpcStatus          int               `json:"grpcStatus,omitempty"`          // gRPC status code (0–16); set for gRPC runs
	GrpcMessage         string            `json:"grpcMessage,omitempty"`         // gRPC status message; set for gRPC runs
	RunError            string            `json:"runError,omitempty"`            // HTTP run failed before a response (connection, build, etc.)
}

// RequestContext contains the context for executing a request
type RequestContext struct {
	Method            string
	URL               string
	Headers           map[string]string
	Body              interface{}
	TimeoutSeconds    int
	ProtoMessage      string
	ResponseType      string
	ErrorResponseType string
	CheckRedirect     func(*http.Request, []*http.Request) error
}

// ResponseContext contains the response data
type ResponseContext struct {
	Status      int
	Headers     map[string]string
	Body        []byte
	ContentType string
}
