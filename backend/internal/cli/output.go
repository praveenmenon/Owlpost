package cli

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"

	"google.golang.org/grpc/codes"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type report struct {
	OK       bool     `json:"ok"`
	Error    string   `json:"error,omitempty"`
	Warnings []string `json:"warnings,omitempty"`
	Fixtures []item   `json:"fixtures,omitempty"`
}

type item struct {
	Payload  string          `json:"payload"`
	RPC      string          `json:"rpc,omitempty"`
	Status   string          `json:"status"`
	Expected string          `json:"expected,omitempty"`
	OK       *bool           `json:"ok,omitempty"`
	Missing  []string        `json:"missing,omitempty"`
	Error    string          `json:"error,omitempty"`
	Line     int             `json:"line,omitempty"`
	Column   int             `json:"column,omitempty"`
	Message  string          `json:"message,omitempty"`
	Response json.RawMessage `json:"response,omitempty"`
}

func writeReport(stdout, stderr io.Writer, opts *options, rep report, code int) int {
	if jsonOutput(opts) {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(rep); err != nil {
			fmt.Fprintf(stderr, "encode json: %v\n", err)
			if code == ExitOK {
				return ExitUsage
			}
		}
		return code
	}
	writeText(stdout, stderr, rep)
	return code
}

func writeConfigError(stdout, stderr io.Writer, opts *options, vars map[string]string, err error) int {
	msg := maskValues(err.Error(), vars)
	if jsonOutput(opts) {
		return writeReport(stdout, stderr, opts, report{OK: false, Error: msg}, ExitUsage)
	}
	fmt.Fprintf(stderr, "owlpost: %s\n", msg)
	return ExitUsage
}

func writeText(stdout, stderr io.Writer, rep report) {
	for _, w := range rep.Warnings {
		fmt.Fprintf(stderr, "warning: %s\n", w)
	}
	if rep.Error != "" && len(rep.Fixtures) == 0 {
		fmt.Fprintf(stderr, "owlpost: %s\n", rep.Error)
	}
	for _, it := range rep.Fixtures {
		line := it.Payload + "  " + it.Status
		if it.Expected != "" && it.OK != nil && !*it.OK && it.Status != "error" {
			line += "  expected " + it.Expected
		}
		if len(it.Missing) > 0 {
			line += "  missing: " + strings.Join(it.Missing, ", ")
		}
		if it.Error != "" {
			line += "  " + it.Error
		}
		if it.Message != "" {
			line += "  " + it.Message
		}
		fmt.Fprintln(stdout, line)
		if len(it.Response) > 0 {
			fmt.Fprintln(stdout, string(it.Response))
		}
	}
	if rep.Error != "" && len(rep.Fixtures) > 0 {
		fmt.Fprintf(stderr, "owlpost: %s\n", rep.Error)
	}
}

func boolPtr(v bool) *bool { return &v }

func marshalResponse(msg proto.Message) json.RawMessage {
	if msg == nil {
		return nil
	}
	b, err := protojson.MarshalOptions{Multiline: true, Indent: "  "}.Marshal(msg)
	if err != nil {
		return nil
	}
	return json.RawMessage(b)
}

func statusName(c codes.Code) string {
	if name, ok := codeNames[c]; ok {
		return name
	}
	return strings.ToUpper(c.String())
}

var codeNames = map[codes.Code]string{
	codes.OK:                 "OK",
	codes.Canceled:           "CANCELLED",
	codes.Unknown:            "UNKNOWN",
	codes.InvalidArgument:    "INVALID_ARGUMENT",
	codes.DeadlineExceeded:   "DEADLINE_EXCEEDED",
	codes.NotFound:           "NOT_FOUND",
	codes.AlreadyExists:      "ALREADY_EXISTS",
	codes.PermissionDenied:   "PERMISSION_DENIED",
	codes.ResourceExhausted:  "RESOURCE_EXHAUSTED",
	codes.FailedPrecondition: "FAILED_PRECONDITION",
	codes.Aborted:            "ABORTED",
	codes.OutOfRange:         "OUT_OF_RANGE",
	codes.Unimplemented:      "UNIMPLEMENTED",
	codes.Internal:           "INTERNAL",
	codes.Unavailable:        "UNAVAILABLE",
	codes.DataLoss:           "DATA_LOSS",
	codes.Unauthenticated:    "UNAUTHENTICATED",
}
