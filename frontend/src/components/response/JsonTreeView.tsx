import React, { useMemo } from 'react';
import type { MessageSchemaMeta, FieldSchemaMeta } from '../../lib/types';
import { JsonLine } from './JsonLine';
import { isTimestamp } from './TimestampFormatter';

export interface JsonNode {
  key: string | null;  // null for root
  value: any;
  type: 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array';
  protoType?: string;  // e.g., "int32", "UserProfile"
  protoField?: FieldSchemaMeta;
  path: string[];  // e.g., ["createdUser", "address", "city"]
  depth: number;
  isCollapsed: boolean;
  childCount?: number;
  isMatch?: boolean;  // for search highlighting
  isTimestamp?: boolean;  // for timestamp formatting
  children?: JsonNode[];
}

interface JsonTreeViewProps {
  data: any;
  schema?: MessageSchemaMeta | null;
  schemaCache?: Map<string, MessageSchemaMeta>;
  collapsedPaths: Set<string>;
  searchQuery: string;
  showTypes: boolean;
  formatDates: boolean;
  showLineNumbers: boolean;
  matchedPaths: string[];
  currentMatchIndex: number;
  onToggleCollapse: (path: string[]) => void;
  onCopyValue: (value: any) => void;
}

function getValueType(value: any): 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array' {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return typeof value as 'string' | 'number' | 'boolean';
}

function findFieldInSchema(
  schema: MessageSchemaMeta | null | undefined,
  path: string[],
  schemaCache: Map<string, MessageSchemaMeta> = new Map()
): FieldSchemaMeta | undefined {
  if (!schema || !schema.fields || path.length === 0) return undefined;
  
  // Find field by name (first path segment)
  const fieldName = path[0];
  const field = schema.fields.find(f => f.name === fieldName || f.jsonName === fieldName);
  
  if (!field) return undefined;
  
  // If this is a map field, handle it specially
  if (field.cardinality === 'map' || field.map !== undefined) {
    // For map entries, we don't have nested schemas
    // Return the field itself which contains map metadata
    // Map entries in JSON are just key-value pairs, not nested message structures
    return field;
  }
  
  // If there are nested paths, recursively look up in nested schema
  if (path.length > 1 && field.messageFqmn) {
    // Skip map entry types
    const isMapEntry = field.messageFqmn.endsWith('Entry') && field.messageFqmn.includes('.');
    if (isMapEntry) {
      return field; // Return the field itself for map entries
    }
    
    // Get nested schema from cache
    const nestedSchema = schemaCache.get(field.messageFqmn);
    
    if (nestedSchema) {
      // Recursively find in nested schema
      return findFieldInSchema(nestedSchema, path.slice(1), schemaCache);
    }
    // If nested schema not in cache, return the field we found (parent field)
    return field;
  }
  
  return field;
}

function parseJsonToTree(
  json: any,
  schema?: MessageSchemaMeta | null,
  path: string[] = [],
  depth: number = 0,
  collapsedPaths: Set<string> = new Set(),
  searchQuery: string = '',
  matchedPaths: string[] = [],
  schemaCache: Map<string, MessageSchemaMeta> = new Map()
): JsonNode[] {
  const nodes: JsonNode[] = [];
  
  if (json === null || (typeof json !== 'object')) {
    // Primitive value - shouldn't happen at root, but handle it
    return nodes;
  }
  
  const isArray = Array.isArray(json);
  const entries = isArray 
    ? json.map((v, i) => [String(i), v] as [string, any])
    : Object.entries(json);
  
  for (const [key, value] of entries) {
    const nodePath = [...path, key];
    const nodePathKey = nodePath.join('.');
    const valueType = getValueType(value);
    const isCollapsed = collapsedPaths.has(nodePathKey);
    
    // Check if this node matches search
    const lowerQuery = searchQuery.toLowerCase();
    const keyMatch = key.toLowerCase().includes(lowerQuery);
    const valueMatch = typeof value === 'string' 
      ? value.toLowerCase().includes(lowerQuery)
      : String(value).toLowerCase().includes(lowerQuery);
    const isMatch = (keyMatch || valueMatch) && searchQuery.length > 0;
    
    // Check if value is timestamp
    const valueIsTimestamp = typeof value === 'string' && isTimestamp(value);
    
    // Find proto field metadata
    let protoField: FieldSchemaMeta | undefined;
    let protoType: string | undefined;
    
    if (schema) {
      // Check if this is an array index (numeric string key) with an object value
      // In this case, we're processing an object inside an array, so use the current schema directly
      const isArrayIndex = /^\d+$/.test(key);
      const isObjectValue = valueType === 'object';
      
      if (isArrayIndex && isObjectValue) {
        // For array items that are objects, use the current schema (which is the element type schema)
        // Set protoType to the schema's message type name
        if (schema.fqmn) {
          const parts = schema.fqmn.split('.');
          protoType = parts[parts.length - 1] || schema.fqmn;
        }
        // Don't look up the array index in the schema - it doesn't exist
        // The schema will be used when processing the object's fields
      } else {
        // When we have a schema, we're already in the correct schema context
        // So we only need to look up the current key, not the full path
        protoField = findFieldInSchema(schema, [key], schemaCache);
        if (protoField) {
          protoType = protoField.kind;
          
          // Handle repeated fields - show the element type
          if (protoField.cardinality === 'repeated') {
            // For repeated fields, the protoType should be the element type
            // It's already set to protoField.kind above, which is correct
            // But we might want to add a prefix like "repeated string" or just show "string"
            // For now, keep it as the element type
          }
          
          // Handle map fields
          if (protoField.cardinality === 'map' || protoField.map) {
            const mapMeta = protoField.map;
            if (mapMeta) {
              const keyType = mapMeta.keyKind;
              const valueType = mapMeta.valueFqmn 
                ? mapMeta.valueFqmn.split('.').pop() || mapMeta.valueFqmn
                : mapMeta.valueKind;
              protoType = `map<${keyType}, ${valueType}>`;
            } else {
              protoType = 'map';
            }
          } else if (protoField.messageFqmn) {
            const parts = protoField.messageFqmn.split('.');
            protoType = parts[parts.length - 1] || protoField.messageFqmn;
          } else if (protoField.enum?.name) {
            protoType = protoField.enum.name;
          }
        }
      }
    }
    
    const node: JsonNode = {
      key,
      value,
      type: valueType,
      protoType,
      protoField,
      path: nodePath,
      depth: depth + 1, // Children are one level deeper than their parent
      isCollapsed,
      isMatch,
      isTimestamp: valueIsTimestamp,
    };
    
    // Handle nested objects/arrays
    if (valueType === 'object' || valueType === 'array') {
      const childEntries = Array.isArray(value) 
        ? value.map((v, i) => [String(i), v] as [string, any])
        : Object.entries(value || {});
      node.childCount = childEntries.length;
      
      // Only parse children if not collapsed
      if (!isCollapsed) {
        // Get nested schema for message fields
        let nestedSchema: MessageSchemaMeta | undefined = undefined;
        
        // Check if this is an array index with an object value
        // In this case, use the current schema (which is the element type schema)
        const isArrayIndex = /^\d+$/.test(key);
        const isObjectValue = valueType === 'object';
        
        if (isArrayIndex && isObjectValue) {
          // For array items that are objects, use the current schema directly
          nestedSchema = schema || undefined;
        } else if (protoField?.messageFqmn) {
          nestedSchema = schemaCache.get(protoField.messageFqmn);
        }
        
        // For repeated fields (arrays), if it's a repeated message type, use the message schema
        // For repeated primitives, nestedSchema will be undefined, which is fine
        // The array items themselves will be processed without schema (they're just indices)
        // But if the array contains objects (repeated message), those objects need the schema
        if (protoField?.cardinality === 'repeated' && protoField?.messageFqmn) {
          nestedSchema = schemaCache.get(protoField.messageFqmn);
        }
        
        node.children = parseJsonToTree(
          value,
          nestedSchema, // Use nested schema if available (for repeated message types or array item objects)
          nodePath,
          node.depth, // Use the node's depth (already incremented)
          collapsedPaths,
          searchQuery,
          matchedPaths,
          schemaCache
        );
      }
    }
    
    nodes.push(node);
  }
  
  return nodes;
}

export function countPopulatedFields(json: any): number {
  if (json === null || typeof json !== 'object') return 0;
  
  let count = 0;
  const entries = Array.isArray(json) 
    ? json.map((v, i) => [String(i), v] as [string, any])
    : Object.entries(json);
  
  for (const [, value] of entries) {
    count++;
    if (typeof value === 'object' && value !== null) {
      count += countPopulatedFields(value);
    }
  }
  
  return count;
}

export function searchJson(nodes: JsonNode[], query: string): string[] {
  if (!query.trim()) return [];
  
  const matches: string[] = [];
  const lowerQuery = query.toLowerCase();
  
  function search(nodes: JsonNode[]) {
    for (const node of nodes) {
      const keyMatch = node.key?.toLowerCase().includes(lowerQuery) || false;
      const valueMatch = typeof node.value === 'string'
        ? node.value.toLowerCase().includes(lowerQuery)
        : String(node.value).toLowerCase().includes(lowerQuery);
      
      if (keyMatch || valueMatch) {
        matches.push(node.path.join('.'));
      }
      
      if (node.children) {
        search(node.children);
      }
    }
  }
  
  search(nodes);
  return matches;
}

export const JsonTreeView: React.FC<JsonTreeViewProps> = ({
  data,
  schema,
  schemaCache = new Map(),
  collapsedPaths,
  searchQuery,
  showTypes,
  formatDates,
  showLineNumbers,
  matchedPaths,
  currentMatchIndex,
  onToggleCollapse,
  onCopyValue,
}) => {
  const treeNodes = useMemo(() => {
    return parseJsonToTree(data, schema, [], 0, collapsedPaths, searchQuery, matchedPaths, schemaCache);
  }, [data, schema, schemaCache, collapsedPaths, searchQuery, matchedPaths]);
  
  let lineNumber = 0;
  
  const renderNode = (node: JsonNode, isLast: boolean = false): React.ReactNode[] => {
    const elements: React.ReactNode[] = [];
    const pathKey = node.path.join('.');
    const isCurrentMatch = matchedPaths.length > 0 && matchedPaths[currentMatchIndex] === pathKey;
    const nodeIsMatch = node.isMatch || isCurrentMatch;
    const isCollapsed = collapsedPaths.has(pathKey);
    
    // Render the node itself
    if (node.type === 'object' || node.type === 'array') {
      // Opening brace/bracket
      lineNumber++;
      elements.push(
        <JsonLine
          key={`${pathKey}-open`}
          node={{
            ...node,
            key: node.key,
            value: node.type === 'array' ? '[' : '{',
            type: 'string' as const,
          }}
          lineNumber={showLineNumbers ? lineNumber : 0}
          showLineNumbers={showLineNumbers}
          showTypes={showTypes}
          formatDates={false}
          isMatch={nodeIsMatch}
          onToggleCollapse={() => onToggleCollapse(node.path)}
          onCopyValue={onCopyValue}
          isOpeningBrace={true}
          isCollapsed={isCollapsed}
          childCount={node.childCount}
          isLast={isLast}
        />
      );
      
      // Render children if not collapsed
      if (!isCollapsed && node.children) {
        node.children.forEach((child, index) => {
          const isLastChild = index === node.children!.length - 1;
          elements.push(...renderNode(child, isLastChild));
        });
      }
      // Note: When collapsed, we don't render a separate collapsed indicator line
      // The comment is shown on the opening brace line instead
      
      // Closing brace/bracket
      lineNumber++;
      elements.push(
        <JsonLine
          key={`${pathKey}-close`}
          node={{
            ...node,
            key: null,
            value: node.type === 'array' ? ']' : '}',
            type: 'string' as const,
          }}
          lineNumber={showLineNumbers ? lineNumber : 0}
          showLineNumbers={showLineNumbers}
          showTypes={false}
          formatDates={false}
          isMatch={false}
          onToggleCollapse={() => {}}
          onCopyValue={onCopyValue}
          isClosingBrace={true}
          isLast={isLast}
        />
      );
    } else {
      // Primitive value
      lineNumber++;
      elements.push(
        <JsonLine
          key={pathKey}
          node={node}
          lineNumber={showLineNumbers ? lineNumber : 0}
          showLineNumbers={showLineNumbers}
          showTypes={showTypes}
          formatDates={formatDates}
          isMatch={nodeIsMatch}
          onToggleCollapse={() => {}}
          onCopyValue={onCopyValue}
          isLast={isLast}
        />
      );
    }
    
    return elements;
  };
  
  // Handle primitive root values (string, number, boolean, null)
  const rootValueType = getValueType(data);
  if (rootValueType !== 'object' && rootValueType !== 'array') {
    // Render primitive root directly without braces
    lineNumber++;
    const rootNode: JsonNode = {
      key: null,
      value: data,
      type: rootValueType,
      path: [],
      depth: 0,
      isCollapsed: false,
    };
    return (
      <div className="font-mono text-xs leading-relaxed">
        <JsonLine
          key="root-primitive"
          node={rootNode}
          lineNumber={showLineNumbers ? lineNumber : 0}
          showLineNumbers={showLineNumbers}
          showTypes={showTypes}
          formatDates={formatDates}
          isMatch={false}
          onToggleCollapse={() => {}}
          onCopyValue={onCopyValue}
          isLast={true}
        />
      </div>
    );
  }
  
  // Render root object/array
  const rootType = Array.isArray(data) ? 'array' : 'object';
  const rootPathKey = '';
  const rootIsCollapsed = collapsedPaths.has(rootPathKey);
  
  const allElements: React.ReactNode[] = [];
  
  // Opening brace/bracket
  lineNumber++;
  allElements.push(
    <JsonLine
      key="root-open"
      node={{
        key: null,
        value: rootType === 'array' ? '[' : '{',
        type: 'string' as const,
        path: [],
        depth: 0,
        isCollapsed: rootIsCollapsed,
        childCount: treeNodes.length,
      }}
      lineNumber={showLineNumbers ? lineNumber : 0}
      showLineNumbers={showLineNumbers}
      showTypes={false}
      formatDates={false}
      isMatch={false}
      onToggleCollapse={() => onToggleCollapse([])}
      onCopyValue={onCopyValue}
      isOpeningBrace={true}
      isCollapsed={rootIsCollapsed}
      childCount={treeNodes.length}
      isLast={false}
    />
  );
  
  // Children
  if (!rootIsCollapsed) {
    treeNodes.forEach((node, index) => {
      const isLast = index === treeNodes.length - 1;
      allElements.push(...renderNode(node, isLast));
    });
  }
  // Note: When root is collapsed, the comment is shown on the opening brace line instead
  
  // Closing brace/bracket
  lineNumber++;
  allElements.push(
    <JsonLine
      key="root-close"
      node={{
        key: null,
        value: rootType === 'array' ? ']' : '}',
        type: 'string' as const,
        path: [],
        depth: 0,
        isCollapsed: false,
      }}
      lineNumber={showLineNumbers ? lineNumber : 0}
      showLineNumbers={showLineNumbers}
      showTypes={false}
      formatDates={false}
      isMatch={false}
      onToggleCollapse={() => {}}
      onCopyValue={onCopyValue}
      isClosingBrace={true}
      isLast={true}
    />
  );
  
  return (
    <div className="font-mono text-xs leading-relaxed">
      {allElements}
    </div>
  );
};
