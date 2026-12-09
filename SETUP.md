# Rione (ex Missioni): come accendere il multigiocatore (Supabase)

Senza questi passi l'app funziona lo stesso, **in modalità locale** come prima: niente scheda «Gruppo», nessun dato inviato a nessuno.
Il multigiocatore si accende da solo quando `js/config.js` contiene l'indirizzo del progetto e la chiave pubblica.

Costo: **0 €**. Il piano Free di Supabase basta (2 progetti gratis; un progetto Free inattivo per 7 giorni viene messo in pausa e si riattiva dal pannello).

---

## 1. Crea il progetto (5 minuti)
1. Vai su <https://supabase.com> → **Start your project** → accedi (va bene con GitHub).
2. **New project**:
   - Organization: la tua (piano **Free**)
   - Name: `missioni`
   - Database password: generala e salvala nel tuo gestore di password (non serve all'app, **non mandarla in chat**)
   - Region: **Central EU (Frankfurt)** – `eu-central-1`
3. **Create new project** e aspetta 1–2 minuti.

## 2. Crea tabelle, regole di privacy e funzioni
1. Menu a sinistra → **SQL Editor** → **New query**.
2. Apri il file `supabase/schema.sql`, copia **tutto** e incollalo.
3. **Run**. Deve finire con *Success. No rows returned*.
   Lo script si può rieseguire senza danni (ad esempio dopo un aggiornamento).

## 3. Accesso degli utenti (account che restano salvati)
L'app fa entrare **subito come ospite** (accesso anonimo). Appena si guadagna il primo credito o si entra in un gruppo propone **«Salva il tuo account»** con Google o con l'email + **codice a 6 cifre** (niente link: funziona anche nell'app Android). Su un nuovo telefono si accede con lo stesso metodo e si ritrova tutto.

**Authentication → Sign In / Providers** (tutte da attivare nel pannello)
- **Allow anonymous sign-ins**: ON (è l'ingresso come ospite).
- **Allow manual linking**: ON (serve a «Continua con Google» per collegare l'ospite senza perdere crediti e gruppi).
- **Email**: attiva, *Confirm email* acceso.

**Authentication → Emails → Templates**: nei modelli **«Confirm email change»** (salvataggio dell'ospite) e **«Magic Link»** (accesso su un nuovo telefono) aggiungi il codice, ad esempio: `Il tuo codice Rione: <b>{{ .Token }}</b>` (puoi lasciare anche il link). Senza `{{ .Token }}` l'email arriva ma il codice non c'è.

**Authentication → URL Configuration**
- **Site URL**: `https://mat689471.github.io/rione/`
- **Redirect URLs** → *Add URL*: `https://mat689471.github.io/rione/` e `https://mat689471.github.io/rione/**`

## 4. ⚠️ Email: il limite da conoscere
Il servizio email incluso in Supabase **manda i link solo agli indirizzi dei membri del team del progetto** (cioè il tuo) e al massimo **2 email all'ora**. Per tutti gli altri (Giulia, famiglia, amici) l'email con il link **non parte** (errore «Email address not authorized»).
Puoi scegliere una di queste strade, tutte gratuite:
- **A. Ospite** (accesso anonimo, punto 3): funziona subito, per chiunque, ma non manda email. Il salvataggio dell'account però richiede l'email (o Google): con il servizio incluso i codici arrivano solo ai membri del team e ~2 all'ora.
- **B. SMTP personale**: **Authentication → Emails → SMTP Settings** → *Enable custom SMTP*. Per esempio:
  - Gmail con una «password per le app» (host `smtp.gmail.com`, porta 465, utente = il tuo Gmail, ~500 email al giorno);
  - oppure Brevo, piano gratuito (300 email al giorno).

  La password SMTP la scrivi **tu direttamente nel pannello**, non in chat.
- **C. Google** (punto 5): chi ha un account Google entra con un tocco.

## 5. (Facoltativo) Accesso con Google
1. <https://console.cloud.google.com> → crea un progetto → **APIs & Services → OAuth consent screen** (External, nome app «Rione»).
2. **Credentials → Create credentials → OAuth client ID** → *Web application*.
   - Authorized JavaScript origins: `https://mat689471.github.io`
   - Authorized redirect URIs: quello che Supabase mostra in **Authentication → Sign In / Providers → Google** (è del tipo `https://<id-progetto>.supabase.co/auth/v1/callback`).
3. Copia Client ID e Client Secret in **Supabase → Google** → *Enable* → Save. Il pulsante «Continua con Google» compare da solo nell'app appena il provider è attivo (finché è spento resta nascosto). **Callback da inserire in Google Cloud**: `https://btrlvchvdigqfodemzrq.supabase.co/auth/v1/callback`; poi, su Supabase, ricorda «Allow manual linking» (punto 3).

## 6. (Facoltativo) Pulizia automatica delle presenze
Le presenze scadute (oltre 30 minuti) sono già ignorate da tutte le funzioni. Se vuoi anche cancellarle fisicamente:
**Database → Extensions** → attiva **pg_cron**, poi riesegui `supabase/schema.sql` (programma da solo un job ogni 10 minuti).

## 7. Realtime
Lo script aggiunge da solo le tabelle alla pubblicazione `supabase_realtime`. Puoi controllarle in **Database → Publications → supabase_realtime**: devono esserci `locations`, `place_presence`, `missions` e `group_members`.
Se il realtime non va, l'app si aggiorna comunque ogni 15 secondi.

## 8. Collega l'app
**Project Settings → API Keys** (o **Data API**):
- **Project URL**: `https://xxxxxxxx.supabase.co`
- **chiave pubblica**: la `anon` *public*, oppure la nuova *publishable* `sb_publishable_…`. Vanno bene entrambe.

Mettile in `js/config.js`:
```js
export const CONFIG = {
  supabaseUrl: 'https://xxxxxxxx.supabase.co',
  anonKey: 'eyJ…oppure sb_publishable_…'
};
```
La chiave pubblica **può** stare nel sito: è fatta per questo, e i dati li proteggono le regole RLS dello schema.
**MAI** usare la chiave `service_role` / `secret`: scavalca tutte le regole di privacy.

## 9. Pubblica
1. In `sw.js` alza la versione: `const VER = 'rione-v3-1';` (un numero nuovo **a ogni** pubblicazione, altrimenti i telefoni tengono i file vecchi in cache).
2. Copia nel repo pubblicato ed esegui il push:
```bash
cd /workspace/missioni/v2
tar --exclude=./media --exclude=./tests --exclude=./README.md --exclude=./supabase/test -cf - . | (cd /workspace/pub-rione && tar -xf -)
cd /workspace/pub-rione && git add -A && git commit -m "Multigiocatore: gruppi, presenze, crediti lato server" && git push
```
3. Apri <https://mat689471.github.io/rione/> → scheda **Gruppo** → accedi → nickname e avatar → **Crea gruppo** → **Invita**. Il link `…/rione/#g=CODICE` fa entrare gli altri.

## 10. Sponsor demo
Il «Caffè Neon (DEMO)» è finto. Per toglierlo: SQL Editor → `update sponsored_places set active = false where demo;`
Gli sponsor veri si aggiungono nella tabella `sponsored_places` (**Table Editor**), con `demo = false`.

---

### Cosa vede chi
| Chi | Cosa vede |
|---|---|
| Membri del tuo gruppo | Posizione live sulla mappa (solo con l'app aperta, circa ogni 12 s o 25 m), nickname, avatar, il ruolo che **tu** gli hai dato, «online» o «visto N min fa», in quale posto si trova |
| Altri giocatori (estranei) | Solo nickname e avatar, e **solo** se siete dentro lo stesso posto nello stesso momento. Mai coordinate, mai marker sulla mappa |
| Modalità Fantasma attiva | Nessuno vede né la tua posizione né in quale posto sei |

I ruoli sono **personali**: Giulia è «moglie» per te, e tu sei «marito» per lei; per vostro figlio sareste «padre» e «madre». Ognuno etichetta gli altri come vuole.
