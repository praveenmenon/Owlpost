#!/bin/bash
# Creates an isolated database for INTEGRATION_DB=1 tests (never truncates dev datahopper).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	SELECT 'CREATE DATABASE datahopper_test OWNER datahopper'
	WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'datahopper_test')\gexec
EOSQL
