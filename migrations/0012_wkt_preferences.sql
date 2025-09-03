-- WKT-related preferences (global scope for now)
INSERT INTO preferences(key, bool_value)
VALUES ('proto_use_builtin_wkts', TRUE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO preferences(key, bool_value)
VALUES ('proto_wkt_strict', TRUE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO preferences(key, text_value)
VALUES ('proto_wkt_version', 'v25.1')
ON CONFLICT (key) DO NOTHING;


