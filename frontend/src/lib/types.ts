// Core data models
export interface Variable {
  key: string;
  value: string;
}

export interface HeaderKV {
  key: string;
  value: string;
}

export interface BodyField {
  path: string;
  value: any;
}

export type HttpBodyMode = 'none' | 'json' | 'protobuf';
export type RequestTransport = 'http' | 'grpc';

export interface Request {
  id: string;
  name: string;
  method: string;
  url: string;
  grpcFullMethod?: string; // Full gRPC method e.g. pkg.Service/Method; set for gRPC-backed saved requests
  httpBodyMode?: HttpBodyMode;
  rawJsonBody?: string;
  protoMessage?: string;
  responseType?: string;
  errorResponseType?: string;
  headers: HeaderKV[];
  body: BodyField[];
  timeoutSeconds?: number;
  createdAt: string;
  updatedAt: string;
  lastResponse?: Record<string, any> | null;
  lastResponseAt?: string | null;
}

// RPCMethod represents an RPC method discovered from a .proto file
export interface RPCMethod {
  serviceName: string;
  methodName: string;
  fullMethod: string;
  inputType: string;
  outputType: string;
  isClientStream: boolean;
  isServerStream: boolean;
  methodType: 'UNARY' | 'SERVER_STREAMING' | 'CLIENT_STREAMING' | 'BIDI_STREAMING';
  sourceProto: string;
  httpMethod?: string;
  httpUri?: string;
}

export interface ProtoDependencyIssue {
  File?: string;
  Type?: string;
  Message?: string;
  Missing?: string;
  Location?: string;
  ConflictWith?: string;
}

export interface ProtoDependencyCheck {
  ok: boolean;
  error?: string;
  missing?: string[];
  issues?: ProtoDependencyIssue[];
    referencedGlobals?: Array<{ name: string; importPath?: string; version?: string; updatedAt?: string; updated_at?: string }>;
}

export interface CollectionStats {
  httpRequestCount: number;
  rpcMethodCount: number;
  itemCount: number;
  protosReady: boolean;
}

export interface ImportedFrom {
  sourceId: string;
  exportedAt: string;
  trustedHosts?: string[];
}

export interface Collection {
  id: string;
  name: string;
  description?: string;
  isSample?: boolean;
  protoRoots: string[];
  variables?: Record<string, string>;
  requests: Request[];
  rpcMethods?: RPCMethod[];
  stats?: CollectionStats;
  importedFrom?: ImportedFrom;
  bundledProtos?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Environment {
  name: string;
  variables: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret?: boolean }>;
}

// API request/response types
export interface CreateCollectionRequest {
  name: string;
  description?: string;
  protoRoots?: string[];
  variables?: Record<string, string>;
  importedFrom?: ImportedFrom;
}

export interface CreateRequestRequest {
  name: string;
  method: string;
  url: string;
  httpBodyMode?: HttpBodyMode;
  rawJsonBody?: string;
  protoMessage?: string;
  responseType?: string;
  errorResponseType?: string;
  headers?: HeaderKV[];
  body?: BodyField[];
  timeoutSeconds?: number;
}

export interface UpdateRequestRequest {
  name?: string;
  method?: string;
  url?: string;
  httpBodyMode?: HttpBodyMode | '';
  rawJsonBody?: string;
  protoMessage?: string;
  responseType?: string;
  errorResponseType?: string;
  headers?: HeaderKV[];
  body?: BodyField[];
  timeoutSeconds?: number;
}

export interface RunRequest {
  method: string;
  url: string;
  httpBodyMode?: HttpBodyMode;
  rawJsonBody?: string;
  protoMessage?: string;
  responseType?: string;
  errorResponseType?: string;
  headers: Record<string, string>;
  body: BodyField[];
  timeoutSeconds?: number;
  variables: Record<string, string>;
  collectionId?: string;
  requestId?: string;
  /** Imported collections: redirects may only land on these hosts. */
  allowedRedirectHosts?: string[];
  ownerSub?: string;
  /** gRPC method type – used to select unary vs streaming call path */
  methodType?: 'UNARY' | 'SERVER_STREAMING' | 'CLIENT_STREAMING' | 'BIDI_STREAMING';
  /** For client streaming: array of request bodies (one per message). When set, used instead of body. */
  bodyMessages?: BodyField[][];
}

export type ResponseFormatTag = 'json' | 'protobuf';

export interface RunResponse {
  status: number;
  headers: Record<string, string>;
  decoded?: string;
  raw?: string;
  decodeError?: string;
  /** How the response body was interpreted for display (HTTP runs). */
  responseFormat?: ResponseFormatTag;
  networkDurationMs?: number;
  encodeDurationMs?: number;
  decodeDurationMs?: number;
  /** Actual sent request header + body sizes (when available, e.g. desktop path) */
  requestHeaderBytes?: number;
  requestBodyBytes?: number;
  /** gRPC status code (0–16); set when response is from a gRPC call */
  grpcStatus?: number;
  /** gRPC status message (e.g. error details); set when response is from a gRPC call */
  grpcMessage?: string;
}

// Registry types
export interface ProtoRegisterRequest {
  path: string;
  includePaths?: string[];
}

export interface MessageType {
  fqName: string;
  package?: string;
  name?: string;
  description?: string;
}

export interface MessageField {
  path?: string;  // Dot notation path for nested fields
  name: string;
  number: number;
  type: string;
  repeated: boolean;
  optional: boolean;
  message: boolean;
  messageType?: string;
  enum?: boolean;
  enumName?: string; // Enum type name (e.g., Brand)
  enumValues?: string[] | EnumValueMeta[];  // Array of strings (old format) or EnumValueMeta objects (new format)
  enumValuesNames?: string[];  // For backward compatibility
  // Oneof information
  oneof?: boolean;
  oneofName?: string;
  oneofIndex?: number;
  // Deprecated information
  deprecated?: boolean;
}

export interface MessageFieldsResponse {
  fqn: string;
  fields: MessageField[];
}

// Comprehensive schema (optional, if backend exposes /schema)
export interface EnumValueMeta {
  name: string;
  number: number;
  deprecated?: boolean;
}

export interface EnumMeta {
  name: string;
  values: EnumValueMeta[];
}

export interface MapMeta {
  keyKind: string;
  valueKind: string;
  valueFqmn?: string;
}

export interface WellKnownTypeMeta {
  type: string;
  format?: string;
}

export interface FieldSchemaMeta {
  name: string;
  jsonName?: string;
  number: number;
  kind: string; // string, int32, message, enum, etc.
  cardinality: 'optional' | 'repeated' | 'map';
  hasPresence: boolean;
  defaultValue?: any;
  oneofIndex?: number | null;
  deprecated?: boolean;
  messageFqmn?: string;
  enum?: EnumMeta;
  map?: MapMeta;
  wkt?: WellKnownTypeMeta;
  bytesHint?: string;
}

export interface OneofGroupMeta {
  index: number;
  name: string;
  fields: string[];
}

export interface MessageSchemaMeta {
  fqmn: string;
  descriptorHash?: string;
  fields: FieldSchemaMeta[];
  oneofs: OneofGroupMeta[];
  wkt?: WellKnownTypeMeta;
  reservedNumbers?: number[];
  reservedNames?: string[];
}

// UI state types
export interface AppState {
  collections: Collection[];
  environments: Environment[];
  activeEnvironment: string;
  messageTypes: MessageType[];
  isLoading: boolean;
  error: string | null;
}

export interface RequestFormData {
  method: string;
  url: string;
  protoMessage: string;
  responseType: string;
  headers: HeaderKV[];
  body: BodyField[];
  timeoutSeconds: number;
}

// Validation types for protobuf files
export interface ValidationIssue {
  type: 'error' | 'warning' | 'info';
  message: string;
  location?: string;
  line?: number;
  column?: number;
  action?: string;
}

export interface FileValidationResult {
  fileName: string;
  fileSize: number;
  status: 'success' | 'warning' | 'error';
  issues: ValidationIssue[];
  dependencies?: string[];
  symbols?: string[];
}

export interface ValidationResponse {
  isValid: boolean;
  fileValidations: FileValidationResult[];
  globalIssues?: ValidationIssue[];
}

export interface CollectionMessageTypesResponse {
  collection: Array<{ id: number; name: string; content: string; createdAt: string; updatedAt: string; collectionId?: string }>;
  global: Array<{ id: number; name: string; content: string; createdAt: string; updatedAt: string; collectionId?: string }>;
}
