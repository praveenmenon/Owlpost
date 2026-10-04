package localapi

import (
	"encoding/base64"
	"fmt"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// EncodeRequest mirrors the cloud /api/encode body.
type EncodeRequest struct {
	MessageType       string            `json:"messageType"`
	Fields            []types.BodyField `json:"fields"`
	ErrorResponseType string            `json:"errorResponseType,omitempty"`
	CollectionID      string            `json:"collectionId,omitempty"`
}

// EncodeResponse mirrors the cloud /api/encode success body.
type EncodeResponse struct {
	ContentType string `json:"contentType"`
	BodyBase64  string `json:"bodyBase64"`
	IsError     bool   `json:"isError,omitempty"`
	Decoded     string `json:"decoded,omitempty"`
}

// DecodeRequest mirrors the cloud /api/decode body.
type DecodeRequest struct {
	ResponseType      string `json:"responseType"`
	ErrorResponseType string `json:"errorResponseType"`
	Status            int    `json:"status"`
	BodyBase64        string `json:"bodyBase64"`
	CollectionID      string `json:"collectionId,omitempty"`
}

// DecodeResponse mirrors the cloud /api/decode body.
type DecodeResponse struct {
	Decoded     string `json:"decoded"`
	DecodeError string `json:"decodeError,omitempty"`
}

// EncodeBody encodes dot-path fields to protobuf bytes using the given runner.
func EncodeBody(svc *runner.Service, req EncodeRequest) (EncodeResponse, error) {
	bytes, err := svc.EncodeBody(req.MessageType, req.Fields)
	if err != nil {
		if req.ErrorResponseType != "" {
			errorFields := GenerateErrorResponseFields(req.ErrorResponseType, err.Error())
			errorBytes, encodeErr := svc.EncodeBody(req.ErrorResponseType, errorFields)
			if encodeErr == nil {
				decoded, _ := svc.DecodeBody(req.ErrorResponseType, errorBytes)
				return EncodeResponse{
					ContentType: "application/x-protobuf",
					BodyBase64:  base64.StdEncoding.EncodeToString(errorBytes),
					IsError:     true,
					Decoded:     decoded,
				}, nil
			}
		}
		return EncodeResponse{}, err
	}
	return EncodeResponse{
		ContentType: "application/x-protobuf",
		BodyBase64:  base64.StdEncoding.EncodeToString(bytes),
	}, nil
}

// DecodeBody decodes protobuf bytes to JSON using the given runner.
func DecodeBody(svc *runner.Service, req DecodeRequest) (DecodeResponse, error) {
	body, err := base64.StdEncoding.DecodeString(req.BodyBase64)
	if err != nil {
		return DecodeResponse{}, fmt.Errorf("invalid base64 body")
	}
	msgType := req.ResponseType
	if req.Status < 200 || req.Status >= 300 {
		if req.ErrorResponseType != "" {
			msgType = req.ErrorResponseType
		}
	}
	if msgType == "" {
		return DecodeResponse{Decoded: ""}, nil
	}
	decoded, err := svc.DecodeBody(msgType, body)
	if err != nil {
		return DecodeResponse{Decoded: "", DecodeError: err.Error()}, nil
	}
	return DecodeResponse{Decoded: decoded}, nil
}

func GenerateErrorResponseFields(errorResponseType, errorMessage string) []types.BodyField {
	fields := []types.BodyField{}
	fields = append(fields, types.BodyField{Path: "message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "error", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "error_message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "errorMessage", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "code", Value: "VALIDATION_ERROR"})
	fields = append(fields, types.BodyField{Path: "error_code", Value: "VALIDATION_ERROR"})
	fields = append(fields, types.BodyField{Path: "errorCode", Value: "VALIDATION_ERROR"})
	fields = append(fields, types.BodyField{Path: "errors[0].message", Value: errorMessage})
	fields = append(fields, types.BodyField{Path: "errors[0].code", Value: "VALIDATION_ERROR"})
	return fields
}
