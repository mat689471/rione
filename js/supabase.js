// Backend multigiocatore su Supabase (supabase-js v2, in vendor/supabase.js).
// Implementa la stessa interfaccia di localBackend (store.js) + le API di rete usate da mp.js.
// Lo schema del database è in supabase/schema.sql.
import {localBackend} from './store.js';
export {loadLib};

let loading = null;
function loadLib() {
  if (window.supabase && window.supabase.createClient) return Promise.resolve(window.supabase);
  if (!loading) loading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/supabase.js', import.meta.url).href;
    s.onload = () => res(window.supabase); s.onerror = () => rej(new Error('supabase-js non caricato'));
    document.head.appendChild(s);
  });
  return loading;
}
const unwrap = ({data, error}) => { if (error) throw new Error(cleanErr(error.message || String(error))); return data; };
function cleanErr(m) { return String(m || 'Errore di rete').replace(/^.*?ERROR:\s*/, ''); }

export async function createSupabaseBackend(cfg) {
  const lib = await loadLib();
  const sb = lib.createClient(cfg.supabaseUrl, cfg.anonKey, {
    auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'missioni.auth'},
    realtime: {params: {eventsPerSecond: 5}}
  });
  const redirect = () => location.href.split('#')[0].split('?')[0];
  let channel = null;

  const api = {
    name: 'supabase', client: sb,
    // ---- interfaccia store.js: lo stato personale (missioni di coppia, bozze, impostazioni) resta sul dispositivo ----
    loadState: () => localBackend.loadState(),
    saveState: S => localBackend.saveState(S),
    async publishMission() { return null; },
    async recordCompletion() { return true; },                       // i crediti dei posti passano da awardCredits()
    async listSponsored(bbox) { return localBackend.listSponsored(bbox); },     // locali veri: rest.js listVenues()
    async updatePresence(p) { return api.pushLocation(p.lat, p.lng, p.accuracy, p.heading); },
    subscribePlayers(_bbox, cb) { return api.subscribe(cb); },

    // ---- account ----
    async session() { return unwrap(await sb.auth.getSession()).session; },
    onAuth(cb) { const {data} = sb.auth.onAuthStateChange((ev, session) => cb(ev, session)); return () => data.subscription.unsubscribe(); },
    // email: il server manda un CODICE a 6 cifre (e, se il modello email lo prevede, anche un link). Il codice si inserisce nell'app: funziona anche dentro la TWA.
    async signInEmail(email) { return unwrap(await sb.auth.signInWithOtp({email, options: {emailRedirectTo: redirect(), shouldCreateUser: true}})); },
    async signInCode(email, create = false) { return unwrap(await sb.auth.signInWithOtp({email, options: {shouldCreateUser: !!create}})); },   // accesso su un altro telefono
    async verifyCode(email, token) { return unwrap(await sb.auth.verifyOtp({email, token: String(token).trim(), type: 'email'})); },
    async saveEmail(email) { return unwrap(await sb.auth.updateUser({email})); },                                                              // ospite -> account con email (invia il codice)
    async verifySave(email, token) { return unwrap(await sb.auth.verifyOtp({email, token: String(token).trim(), type: 'email_change'})); },
    async linkGoogle() { return unwrap(await sb.auth.linkIdentity({provider: 'google', options: {redirectTo: redirect()}})); },             // ospite -> Google, stesso utente
    async signInAnon() { return unwrap(await sb.auth.signInAnonymously()); },
    async signInGoogle() { return unwrap(await sb.auth.signInWithOAuth({provider: 'google', options: {redirectTo: redirect()}})); },
    async deleteAccount() { unwrap(await sb.rpc('delete_my_account')); try { await sb.auth.signOut(); } catch (_) {} },
    async signOut() { try { await sb.auth.signOut(); } catch (_) {} },
    async myProfile(uid) { return unwrap(await sb.from('profiles').select('*').eq('id', uid).maybeSingle()); },
    async saveProfile(nickname, avatar) { return unwrap(await sb.rpc('save_profile', {p_nickname: nickname, p_avatar: avatar})); },
    async setGhost(on) { return unwrap(await sb.rpc('set_ghost', {p_on: on})); },

    // ---- posizione e gruppi ----
    async pushLocation(lat, lng, accuracy = null, heading = null) {
      return unwrap(await sb.rpc('update_location', {p_lat: lat, p_lng: lng, p_accuracy: accuracy, p_heading: heading}));
    },
    async overview() { return unwrap(await sb.rpc('group_overview')) || []; },
    async createGroup(name) { return (unwrap(await sb.rpc('create_group', {p_name: name})) || [])[0]; },
    async joinGroup(code) { return unwrap(await sb.rpc('join_group_by_code', {p_code: code})); },
    async leaveGroup(id) { return unwrap(await sb.rpc('leave_group', {p_group: id})); },
    async setRole(member, role, custom) { return unwrap(await sb.rpc('set_member_role', {p_member: member, p_role: role, p_custom: custom || null})); },

    // ---- presenza nei posti ----
    async checkin(pl, lat, lng, manual) {
      return unwrap(await sb.rpc('checkin', {p_place_id: pl.id, p_place_name: pl.name, p_cat: pl.cat, p_place_lat: pl.lat, p_place_lng: pl.lng, p_lat: lat, p_lng: lng, p_manual: !!manual}));
    },
    async checkout() { return unwrap(await sb.rpc('checkout')); },
    async whoIsHere() { return unwrap(await sb.rpc('who_is_here')) || []; },
    async awardCredits(placeId, lat, lng) { return unwrap(await sb.rpc('award_credits', {p_place_id: placeId, p_lat: lat, p_lng: lng})); },

    // ---- missioni di gruppo ----
    async groupMissions() {
      return unwrap(await sb.from('missions').select('*').eq('status', 'attiva').gt('expires_at', new Date().toISOString()).order('created_at', {ascending: false}).limit(50));
    },
    async myMissionCompletions(uid) { return unwrap(await sb.from('completions').select('mission_id').eq('user_id', uid).eq('kind', 'gruppo')); },
    async createMission(m) { return unwrap(await sb.from('missions').insert(m).select().single()); },
    async closeMission(id) { return unwrap(await sb.from('missions').update({status: 'chiusa'}).eq('id', id)); },
    async completeMission(id, lat, lng) { return unwrap(await sb.rpc('complete_group_mission', {p_mission: id, p_lat: lat, p_lng: lng})); },

    // ---- novità v2.5 (migrazioni 003-005): se non sono applicate le chiamate falliscono e la UI le nasconde ----
    rpc: async (fn, args) => unwrap(await sb.rpc(fn, args || {})),
    qrCheckin: (t, lat, lng) => api.rpc('qr_checkin', {p_token: t, p_lat: lat, p_lng: lng}),
    claimOffer: (id, lat, lng) => api.rpc('claim_offer', {p_offer: id, p_lat: lat, p_lng: lng}),
    myClaims: () => api.rpc('my_claims'),
    cancelClaim: id => api.rpc('cancel_claim', {p_claim: id}),
    blockUser: (u, h) => api.rpc('block_user', {p_user: u || null, p_handle: h || null}),
    unblockUser: u => api.rpc('unblock_user', {p_user: u}),
    myBlocks: () => api.rpc('my_blocks'),
    report: (u, h, context, reason, details) => api.rpc('report_user', {p_user: u || null, p_handle: h || null, p_context: context, p_reason: reason, p_details: details || null}),
    confirmAdult: on => api.rpc('confirm_adult', {p_confirm: !!on}),
    setOpen: (on, bio, tags) => api.rpc('set_open_mode', {p_on: !!on, p_bio: bio || null, p_tags: tags || []}),
    myOpen: () => api.rpc('my_open'),
    openPeople: () => api.rpc('open_people_here'),
    sendPoke: (h, kind) => api.rpc('send_poke', {p_handle: h, p_kind: kind}),
    myPokes: () => api.rpc('my_pokes'),
    answerPoke: (id, ok) => api.rpc('answer_poke', {p_id: id, p_accept: !!ok}),
    quizCreate: mode => api.rpc('quiz_create', {p_mode: mode}),
    quizJoin: (id, team) => api.rpc('quiz_join', {p_session: id, p_team: team || null}),
    quizAnswer: (id, idx, c) => api.rpc('quiz_answer', {p_session: id, p_idx: idx, p_choice: c}),
    quizState: id => api.rpc('quiz_state', {p_session: id}),
    quizActive: () => api.rpc('quiz_active'),
    quizClaim: id => api.rpc('quiz_claim', {p_session: id}),
    king: place => api.rpc('place_king', {p_place: place}),
    // canale "broadcast" per il quiz: avvisa gli altri di ricaricare lo stato subito (se il realtime non va, c'è il polling)
    quizChannel(id, onPing) {
      let ch = null, ok = false;
      try {
        ch = sb.channel('quiz:' + id, {config: {broadcast: {self: false}}});
        ch.on('broadcast', {event: 'ping'}, () => onPing());
        ch.subscribe(st => { ok = st === 'SUBSCRIBED'; });
      } catch (_) { ch = null; }
      return {
        get live() { return ok; },
        ping() { if (ch && ok) ch.send({type: 'broadcast', event: 'ping', payload: {}}).catch?.(() => {}); },
        close() { if (ch) { try { sb.removeChannel(ch); } catch (_) {} ch = null; } }
      };
    },

    // ---- realtime: cambi su posizioni/presenze/missioni (le RLS filtrano cosa arriva) ----
    subscribe(cb) {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel('rione-live');
      for (const table of ['locations', 'place_presence', 'missions', 'group_members']) {
        channel.on('postgres_changes', {event: '*', schema: 'public', table}, payload => cb({table, payload}));
      }
      channel.subscribe(status => cb({status}));
      return () => { if (channel) { sb.removeChannel(channel); channel = null; } };
    }
  };
  return api;
}
