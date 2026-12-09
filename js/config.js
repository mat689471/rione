// Configurazione multigiocatore. Se supabaseUrl e anonKey sono vuoti l'app resta in modalità locale (come la fase 1).
// La anon key di Supabase è PUBBLICA per definizione (la sicurezza la fanno le RLS di supabase/schema.sql).
// NON mettere mai qui la service_role key.
export const CONFIG = {
  supabaseUrl: 'https://btrlvchvdigqfodemzrq.supabase.co',   // es. 'https://abcdefghijkl.supabase.co'
  anonKey: 'sb_publishable_Jrh-GoqKt584Rg-TkGiLOw_P4qtsgKm'        // Project Settings → API → "anon public"
};
