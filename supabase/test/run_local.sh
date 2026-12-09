#!/bin/bash
# Valida schema.sql + RLS su un Postgres locale (porta 54329). Uso: bash supabase/test/run_local.sh
set -e
cd "$(dirname "$0")/.."
P="psql -h 127.0.0.1 -p 54329 -U postgres -q"
$P -c "drop database if exists missioni" -c "create database missioni" >/dev/null
$P -d missioni -v ON_ERROR_STOP=1 -f test/00_supabase_stub.sql >/dev/null 2>&1
$P -d missioni -v ON_ERROR_STOP=1 -f schema.sql 2>&1 | grep -v NOTICE || true
$P -d missioni -v ON_ERROR_STOP=1 -f schema.sql 2>&1 | grep -v NOTICE || true   # seconda volta: idempotenza
for f in migrations/0*.sql; do $P -d missioni -v ON_ERROR_STOP=1 -f $f 2>&1 | grep -v NOTICE || true; done
for f in migrations/0*.sql; do $P -d missioni -v ON_ERROR_STOP=1 -f $f 2>&1 | grep -v NOTICE || true; done   # idempotenza
$P -d missioni -f test/10_rls_test.sql 2>&1 | grep -E "NOTICE|SUPERATI|ERROR|FALLITO|^---" | sed 's/^psql:[^:]*:[0-9]*: //; s/^NOTICE:  //'
$P -d missioni -f test/20_new_features_test.sql 2>&1 | grep -E "NOTICE|SUPERATI|ERROR|FALLITO|^---" | sed 's/^psql:[^:]*:[0-9]*: //; s/^NOTICE:  //'
$P -d missioni -f test/30_redeem_test.sql 2>&1 | grep -E "NOTICE|SUPERATI|ERROR|FALLITO|^---" | sed 's/^psql:[^:]*:[0-9]*: //; s/^NOTICE:  //'
