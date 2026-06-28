package mcpschema

import (
	"fmt"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

type converter struct {
	svc    *registry.SchemaService
	defs   map[string]JSONSchema
	visiting map[string]bool
}

func newConverter(svc *registry.SchemaService) *converter {
	return &converter{
		svc:      svc,
		defs:     make(map[string]JSONSchema),
		visiting: make(map[string]bool),
	}
}

func defKey(fqmn string) string {
	return strings.ReplaceAll(fqmn, ".", "_")
}

// MessageToJSONSchema builds a JSON Schema document for a protobuf message FQN.
func MessageToJSONSchema(svc *registry.SchemaService, fqmn string) (JSONSchema, error) {
	if svc == nil {
		return nil, fmt.Errorf("schema service is required")
	}
	fqmn = strings.TrimSpace(fqmn)
	if fqmn == "" {
		return nil, fmt.Errorf("message FQN is required")
	}
	c := newConverter(svc)
	root, err := c.buildMessageObject(fqmn)
	if err != nil {
		return nil, err
	}
	root["$schema"] = JSONSchemaDraft
	if len(c.defs) > 0 {
		root["$defs"] = c.defs
	}
	return root, nil
}

func (c *converter) buildMessageObject(fqmn string) (JSONSchema, error) {
	if c.visiting[fqmn] {
		key := defKey(fqmn)
		if _, ok := c.defs[key]; !ok {
			c.defs[key] = JSONSchema{"type": "object"}
		}
		return JSONSchema{"$ref": "#/$defs/" + key}, nil
	}

	schema, err := c.svc.GetMessageSchema(fqmn)
	if err != nil {
		return nil, err
	}

	if schema.WKT != nil && schema.WKT.Type == "Empty" {
		return JSONSchema{
			"type":                 "object",
			"additionalProperties": false,
			"maxProperties":        0,
		}, nil
	}

	c.visiting[fqmn] = true
	defer delete(c.visiting, fqmn)

	oneofMembers := make(map[string]bool)
	for _, og := range schema.Oneofs {
		for _, name := range og.Fields {
			oneofMembers[name] = true
		}
	}

	properties := make(map[string]any)
	for i := range schema.Fields {
		field := &schema.Fields[i]
		if oneofMembers[field.Name] {
			continue
		}
		prop, err := c.fieldSchema(field)
		if err != nil {
			return nil, fmt.Errorf("field %s: %w", field.Name, err)
		}
		properties[field.JSONName] = prop
	}

	var oneOfBranches []JSONSchema
	for _, og := range schema.Oneofs {
		for i := range schema.Fields {
			field := &schema.Fields[i]
			if field.OneofIndex == nil || int(*field.OneofIndex) != int(og.Index) {
				continue
			}
			prop, err := c.fieldSchema(field)
			if err != nil {
				return nil, fmt.Errorf("oneof field %s: %w", field.Name, err)
			}
			oneOfBranches = append(oneOfBranches, JSONSchema{
				"type": "object",
				"properties": map[string]any{
					field.JSONName: prop,
				},
				"required":             []string{field.JSONName},
				"additionalProperties": false,
			})
		}
	}

	obj := JSONSchema{
		"type":       "object",
		"properties": properties,
	}
	if len(properties) == 0 && len(oneOfBranches) == 0 {
		obj["additionalProperties"] = false
	}

	if len(oneOfBranches) > 0 {
		base := JSONSchema{
			"type":       "object",
			"properties": properties,
		}
		return JSONSchema{
			"allOf": []JSONSchema{
				base,
				{"oneOf": oneOfBranches},
			},
		}, nil
	}

	return obj, nil
}

func (c *converter) fieldSchema(field *registry.FieldSchema) (JSONSchema, error) {
	if field.Cardinality == "repeated" {
		item, err := c.scalarOrMessageSchema(field)
		if err != nil {
			return nil, err
		}
		return JSONSchema{"type": "array", "items": item}, nil
	}

	if field.Cardinality == "map" && field.Map != nil {
		valueSchema, err := c.mapValueSchema(field.Map)
		if err != nil {
			return nil, err
		}
		keySchema := JSONSchema{"type": jsonScalarType(field.Map.KeyKind)}
		return JSONSchema{
			"type":                 "object",
			"propertyNames":        keySchema,
			"additionalProperties": valueSchema,
		}, nil
	}

	return c.scalarOrMessageSchema(field)
}

func (c *converter) mapValueSchema(ms *registry.MapSchema) (JSONSchema, error) {
	if ms.ValueFQMN != nil && *ms.ValueFQMN != "" {
		return c.buildMessageObject(*ms.ValueFQMN)
	}
	return JSONSchema{"type": jsonScalarType(ms.ValueKind)}, nil
}

func (c *converter) scalarOrMessageSchema(field *registry.FieldSchema) (JSONSchema, error) {
	if field.WKT != nil {
		return wktSchema(field.WKT), nil
	}
	if field.Enum != nil {
		return enumSchema(field.Enum), nil
	}
	if field.Kind == "bytes" || field.BytesHint != nil {
		return JSONSchema{"type": "string", "contentEncoding": "base64"}, nil
	}
	if field.MessageFQMN != nil && *field.MessageFQMN != "" {
		return c.buildMessageObject(*field.MessageFQMN)
	}
	return JSONSchema{"type": jsonScalarType(field.Kind)}, nil
}

func enumSchema(es *registry.EnumSchema) JSONSchema {
	values := make([]string, 0, len(es.Values))
	for _, v := range es.Values {
		values = append(values, v.Name)
	}
	return JSONSchema{
		"type": "string",
		"enum": values,
	}
}

func wktSchema(wkt *registry.WellKnownType) JSONSchema {
	switch wkt.Type {
	case "Timestamp":
		return JSONSchema{"type": "string", "format": "date-time"}
	case "Duration":
		return JSONSchema{
			"type":        "string",
			"description": "Protobuf Duration (e.g. 3.5s, -42s)",
		}
	case "Empty":
		return JSONSchema{
			"type":                 "object",
			"additionalProperties": false,
			"maxProperties":        0,
		}
	case "Struct", "Value", "ListValue":
		return JSONSchema{"type": "object"}
	case "Any":
		return JSONSchema{
			"type":        "object",
			"description": "google.protobuf.Any (typeUrl + value)",
		}
	case "FieldMask":
		return JSONSchema{"type": "string", "description": "Field mask paths"}
	case "Wrapper":
		return wrapperSchema(wkt.Format)
	default:
		return JSONSchema{"type": "object"}
	}
}

func wrapperSchema(format string) JSONSchema {
	switch format {
	case "double", "float":
		return JSONSchema{"type": []any{"number", "null"}}
	case "bool":
		return JSONSchema{"type": []any{"boolean", "null"}}
	case "string", "bytes":
		return JSONSchema{"type": []any{"string", "null"}}
	case "int64", "uint64", "int32", "uint32":
		return JSONSchema{"type": []any{"integer", "null"}}
	default:
		return JSONSchema{"type": []any{"string", "null"}}
	}
}

func jsonScalarType(kind string) string {
	switch kind {
	case "bool":
		return "boolean"
	case "float", "double":
		return "number"
	case "string", "bytes", "enum":
		return "string"
	default:
		return "integer"
	}
}
