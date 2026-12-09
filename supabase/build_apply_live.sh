#!/bin/bash
# Crea APPLY_LIVE.sql = tutte le migrazioni (002 in poi) in un file unico, idempotente, da incollare nel SQL Editor di Supabase.
cd "$(dirname "$0")"
python3 gen_quiz_seed.py >/dev/null
{
  echo "-- ====================================================================="
  echo "-- MISSIONI — APPLY_LIVE.sql (generato $(date '+%Y-%m-%d %H:%M'))"
  echo "-- Da eseguire UNA volta nel SQL Editor di Supabase (progetto missioni) DOPO schema.sql (già applicato)."
  echo "-- Idempotente: rieseguirlo non fa danni. Contiene: 002 cancellazione account, 003 locali e QR,"
  echo "-- 004 sicurezza (Blocca/Segnala, Aperto a conoscere), 005 quiz e Re del locale, 005b domande."
  echo "-- Dopo: per diventare admin esegui (con il TUO id utente, da Authentication > Users):"
  echo "--   insert into public.admins(user_id) values ('IL-TUO-UUID') on conflict do nothing;"
  echo "-- ====================================================================="
  for f in migrations/0*.sql; do echo; echo "-- >>>>> $f"; cat "$f"; done
  echo; echo "select public.app_features();"
} > APPLY_LIVE.sql
echo "APPLY_LIVE.sql: $(wc -l < APPLY_LIVE.sql) righe"
