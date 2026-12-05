/* =====================================================================
   CONFIGURAZIONE — QUESTA È L'UNICA PARTE CHE DEVI MODIFICARE
   ===================================================================== */
const CONFIG = {
  // Da Supabase: pulsante "Connect" in alto, oppure Project Settings -> API
  SUPABASE_URL: "https://honeaqdrffkovbhhunbv.supabase.co",          // es. "https://abcdefgh.supabase.co"
  SUPABASE_KEY: "sb_publishable_GRGvp17nhGcjEggTu36BLA_R86w0aXL",      // la chiave "publishable" (o "anon public")

  NOME_RISTORANTE: "Dispensa dei Raccomandati",

  // Orari prenotabili (formato 24h, tra virgolette)
  ORARI: ["12:30", "13:00", "13:30", "14:00", "19:30", "20:00", "20:30", "21:00", "21:30", "22:00"],

  // Giorni di chiusura settimanale: 0 = domenica, 1 = lunedì, 2 = martedì ... 6 = sabato
  GIORNI_CHIUSURA: [1],

  // Chiusure straordinarie (ferie, festività) in formato "AAAA-MM-GG"
  DATE_CHIUSURA: ["2026-12-25", "2027-01-01"],

  // Fino a quanti giorni nel futuro si può prenotare
  GIORNI_PRENOTABILI: 60,

  // Minuti minimi di anticipo per prenotare in giornata
  ANTICIPO_MINUTI: 60,
};
/* ===================================================================== */

{
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const fmtDate = (s) => parseYmd(s).toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" });
  const fmtStamp = (s) => new Date(s).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });
  const STATI = {
    in_attesa: "In attesa", confermata: "Confermata", rifiutata: "Rifiutata", annullata: "Annullata",
    completata: "Completata", da_ritirare: "Da ritirare", consegnato: "Consegnato", annullato: "Annullato",
  };
  const badge = (s) => `<span class="badge ${esc(s)}">${esc(STATI[s] || s)}</span>`;

  let toastTimer;
  function toast(msg, isErr) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (isErr ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = "toast"), 3800);
  }
  // Traduce i messaggi di errore più comuni di Supabase
  function errMsg(e) {
    const m = (e && e.message) || String(e);
    if (/Invalid login credentials/i.test(m)) return "Email o password non corretti.";
    if (/Email not confirmed/i.test(m)) return "Conferma prima la tua email: controlla la posta.";
    if (/already registered/i.test(m)) return "Questa email è già registrata. Prova ad accedere.";
    if (/Password should be/i.test(m)) return "La password deve avere almeno 6 caratteri.";
    if (/rate limit/i.test(m)) return "Troppi tentativi, riprova tra qualche minuto.";
    if (/Failed to fetch/i.test(m)) return "Connessione assente. Controlla internet e riprova.";
    return m;
  }
  function busy(btn, on) { if (btn) btn.disabled = on; }

  document.title = CONFIG.NOME_RISTORANTE;
  $("#brand").textContent = CONFIG.NOME_RISTORANTE;
  $("#cBrand").textContent = CONFIG.NOME_RISTORANTE;

  if (CONFIG.SUPABASE_URL.startsWith("INCOLLA") || !window.supabase) {
    $("#loading").hidden = true;
    $("#setup").hidden = false;
    throw new Error("Configura SUPABASE_URL e SUPABASE_KEY in app.js");
  }

  const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);
  let me = null;        // profilo dell'utente collegato
  let email = "";
  let settings = { points_per_euro: 1, welcome_bonus: 50, reservation_bonus: 20, max_seats_per_slot: 40, max_people_per_booking: 10 };
  let selectedTime = null;
  let bookedByTime = {};
  let rewardsCache = [];

  // ---------- Viste ----------
  function show(view) {
    $("#loading").hidden = true;
    for (const v of ["auth", "recovery", "app"]) $("#view-" + v).hidden = v !== view;
    $("#nav").hidden = view !== "app";
    $("#pointsPill").hidden = view !== "app";
  }
  function openTab(name) {
    $$(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + name));
    $$("#nav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
    window.scrollTo(0, 0);
    if (name === "prenota") loadMyReservations();
    if (name === "carta") renderCard();
    if (name === "premi") loadRewards();
    if (name === "staff") openStaff(document.querySelector("#staffSeg .on").dataset.sp);
  }
  $("#nav").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) openTab(b.dataset.tab); });
  $("#pointsPill").addEventListener("click", () => openTab("carta"));

  async function loadSettings() {
    const { data } = await sb.from("settings").select("*").eq("id", 1).maybeSingle();
    if (data) settings = data;
    $("#welcomeTxt").textContent = settings.welcome_bonus;
  }

  async function loadProfile() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) { me = null; return null; }
    email = user.email || "";
    const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).single();
    if (error) { toast(errMsg(error), true); return null; }
    me = data;
    $("#pointsPill").textContent = me.points + " punti";
    $("#pPoints").textContent = me.points;
    $("#cPoints").textContent = me.points;
    $("#navStaff").hidden = !me.is_admin;
    return me;
  }

  // ---------- Accesso ----------
  $("#authSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $$("#authSeg button").forEach((x) => x.classList.toggle("on", x === b));
    $("#loginForm").hidden = b.dataset.auth !== "login";
    $("#signupForm").hidden = b.dataset.auth !== "signup";
  });

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector(".btn");
    busy(btn, true);
    const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
    busy(btn, false);
    if (error) toast(errMsg(error), true);
  });

  $("#signupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector(".btn");
    busy(btn, true);
    const { data, error } = await sb.auth.signUp({
      email: f.email.value.trim(),
      password: f.password.value,
      options: {
        data: { full_name: f.full_name.value.trim(), phone: f.phone.value.trim() },
        emailRedirectTo: location.origin + location.pathname,
      },
    });
    busy(btn, false);
    if (error) return toast(errMsg(error), true);
    if (!data.session) {
      toast("Ti abbiamo inviato un'email: clicca il link per attivare l'account.");
      f.reset();
    }
  });

  $("#forgotBtn").addEventListener("click", async () => {
    const em = $("#loginForm").email.value.trim();
    if (!em) return toast("Scrivi prima la tua email nel campo qui sopra.", true);
    const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname });
    toast(error ? errMsg(error) : "Ti abbiamo inviato un'email per reimpostare la password.", !!error);
  });

  $("#recoveryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: e.target.password.value });
    if (error) return toast(errMsg(error), true);
    toast("Password aggiornata.");
    recovering = false;
    history.replaceState(null, "", location.pathname);
    enterApp();
  });

  $("#logoutBtn").addEventListener("click", async () => { await sb.auth.signOut(); });

  async function enterApp() {
    if (recovering) return show("recovery");
    const p = await loadProfile();
    if (!p) return show("auth");
    show("app");
    openTab("prenota");
  }

  // Se l'utente arriva dal link "reimposta password", mostra subito il modulo giusto
  let recovering = /type=recovery/.test(location.hash);
  sb.auth.onAuthStateChange((event, session) => {
    // setTimeout evita blocchi: Supabase sconsiglia chiamate dentro questo callback
    setTimeout(() => {
      if (event === "PASSWORD_RECOVERY") { recovering = true; return show("recovery"); }
      if (recovering && event !== "SIGNED_OUT") return;
      if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        session ? (me && event === "SIGNED_IN" ? null : enterApp()) : show("auth");
      }
      if (event === "SIGNED_OUT") { me = null; recovering = false; show("auth"); }
    }, 0);
  });

  // ---------- Prenotazioni (cliente) ----------
  const bDate = $("#bDate"), bPeople = $("#bPeople");
  {
    const today = new Date(), max = new Date();
    max.setDate(max.getDate() + CONFIG.GIORNI_PRENOTABILI);
    bDate.min = ymd(today);
    bDate.max = ymd(max);
  }
  function fillPeople() {
    const cur = +bPeople.value || 2;
    bPeople.innerHTML = Array.from({ length: settings.max_people_per_booking }, (_, i) =>
      `<option value="${i + 1}">${i + 1} ${i ? "persone" : "persona"}</option>`).join("");
    bPeople.value = Math.min(cur, settings.max_people_per_booking);
  }

  async function loadSlots() {
    selectedTime = null;
    const v = bDate.value, box = $("#slots");
    if (!v) { box.innerHTML = '<p class="muted">Scegli prima una data.</p>'; return; }
    const d = parseYmd(v);
    if (CONFIG.GIORNI_CHIUSURA.includes(d.getDay()) || CONFIG.DATE_CHIUSURA.includes(v)) {
      box.innerHTML = '<p class="muted">Siamo chiusi in questo giorno. Scegli un\'altra data.</p>'; return;
    }
    box.innerHTML = '<p class="muted">Controllo i posti liberi…</p>';
    const { data, error } = await sb.rpc("slot_availability", { p_date: v });
    if (error) { box.innerHTML = ""; return toast(errMsg(error), true); }
    bookedByTime = {};
    (data || []).forEach((x) => (bookedByTime[String(x.res_time).slice(0, 5)] = x.booked));
    drawSlots();
  }
  function drawSlots() {
    const v = bDate.value; if (!v) return;
    const now = new Date();
    const limit = new Date(now.getTime() + CONFIG.ANTICIPO_MINUTI * 60000);
    const limitHM = v === ymd(now) ? pad(limit.getHours()) + ":" + pad(limit.getMinutes()) : "";
    const people = +bPeople.value;
    $("#slots").innerHTML = CONFIG.ORARI.map((t) => {
      const left = settings.max_seats_per_slot - (bookedByTime[t] || 0);
      const past = limitHM && (t < limitHM || limit.getDate() !== now.getDate());
      const full = left < people;
      const note = past ? "non disponibile" : full ? "completo" : left <= 8 ? `ultimi ${left}` : "";
      return `<button type="button" class="slot${selectedTime === t ? " on" : ""}" data-t="${t}" ${past || full ? "disabled" : ""}>${t}<small>${note || "&nbsp;"}</small></button>`;
    }).join("");
  }
  bDate.addEventListener("change", loadSlots);
  bPeople.addEventListener("change", () => { selectedTime = null; drawSlots(); });
  $("#slots").addEventListener("click", (e) => {
    const b = e.target.closest(".slot"); if (!b || b.disabled) return;
    selectedTime = b.dataset.t; drawSlots();
  });

  $("#bookForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!selectedTime) return toast("Scegli un orario.", true);
    const btn = $("#bSubmit"); busy(btn, true);
    const { error } = await sb.from("reservations").insert({
      user_id: me.id, res_date: bDate.value, res_time: selectedTime,
      people: +bPeople.value, notes: $("#bNotes").value.trim(),
    });
    busy(btn, false);
    if (error) { toast(errMsg(error), true); return loadSlots(); }
    toast("Prenotazione inviata! Ti avviseremo qui quando sarà confermata.");
    $("#bNotes").value = ""; bDate.value = ""; selectedTime = null;
    $("#slots").innerHTML = '<p class="muted">Scegli prima una data.</p>';
    loadMyReservations();
  });

  async function loadMyReservations() {
    fillPeople();
    const box = $("#myRes");
    const { data, error } = await sb.from("reservations").select("*").eq("user_id", me.id)
      .order("res_date", { ascending: false }).order("res_time", { ascending: false }).limit(30);
    if (error) return toast(errMsg(error), true);
    if (!data.length) { box.innerHTML = '<div class="empty">Non hai ancora prenotazioni.</div>'; return; }
    const today = ymd(new Date());
    box.innerHTML = data.map((r) => {
      const canCancel = r.res_date >= today && (r.status === "in_attesa" || r.status === "confermata");
      return `<div class="item">
        <div class="t"><b>${esc(fmtDate(r.res_date))} · ${esc(String(r.res_time).slice(0, 5))}</b>${badge(r.status)}</div>
        <div class="meta">${r.people} ${r.people > 1 ? "persone" : "persona"}${r.notes ? " · " + esc(r.notes) : ""}</div>
        ${canCancel ? `<div class="acts"><button type="button" class="neg" data-cancel="${r.id}">Annulla prenotazione</button></div>` : ""}
      </div>`;
    }).join("");
  }
  $("#myRes").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-cancel]"); if (!b) return;
    if (!confirm("Vuoi davvero annullare questa prenotazione?")) return;
    const { error } = await sb.rpc("cancel_reservation", { p_id: +b.dataset.cancel });
    if (error) return toast(errMsg(error), true);
    toast("Prenotazione annullata.");
    loadMyReservations();
  });

  // ---------- Carta punti ----------
  let qr = null;
  async function renderCard() {
    await loadProfile();
    $("#cName").textContent = me.full_name;
    $("#cCode").textContent = me.member_code;
    if (window.QRCode) {
      if (!qr) qr = new QRCode($("#qr"), { text: me.member_code, width: 150, height: 150 });
      else { qr.clear(); qr.makeCode(me.member_code); }
    }
    const r = settings;
    $("#howTo").innerHTML = [
      `<li><b>${esc(r.points_per_euro)}</b> ${+r.points_per_euro === 1 ? "punto" : "punti"} per ogni euro speso</li>`,
      r.reservation_bonus > 0 ? `<li><b>${esc(r.reservation_bonus)}</b> punti extra se prenoti dall'app</li>` : "",
      r.welcome_bonus > 0 ? `<li><b>${esc(r.welcome_bonus)}</b> punti di benvenuto all'iscrizione</li>` : "",
    ].join("");
    const { data } = await sb.from("points_log").select("*").eq("user_id", me.id).order("created_at", { ascending: false }).limit(40);
    $("#log").innerHTML = (data || []).length ? data.map((l) => `<div class="item"><div class="t">
        <span>${esc(l.reason)}</span><span class="${l.delta > 0 ? "plus" : "minus"}">${l.delta > 0 ? "+" : ""}${l.delta}</span></div>
        <div class="meta">${esc(fmtStamp(l.created_at))}</div></div>`).join("")
      : '<div class="empty">Nessun movimento.</div>';
  }

  // ---------- Premi (cliente) ----------
  async function loadRewards() {
    await loadProfile();
    const { data, error } = await sb.from("rewards").select("*").eq("active", true).order("cost");
    if (error) return toast(errMsg(error), true);
    rewardsCache = data;
    $("#rewards").innerHTML = data.length ? data.map((r) => {
      const out = r.stock !== null && r.stock <= 0;
      const pct = Math.min(100, Math.round((me.points / r.cost) * 100));
      const label = out ? "Esaurito" : me.points >= r.cost ? "Riscatta" : `Ti mancano ${r.cost - me.points} punti`;
      return `<div class="rw">
        <b>${esc(r.name)}</b>
        <div class="cost">${r.cost} punti</div>
        <div class="desc">${esc(r.description)}</div>
        ${r.stock !== null ? `<div class="stock">${out ? "Esaurito" : r.stock + " disponibili"}</div>` : ""}
        <div class="bar"><i style="width:${pct}%"></i></div>
        <button type="button" class="btn" data-redeem="${r.id}" ${out || me.points < r.cost ? "disabled" : ""}>${label}</button>
      </div>`;
    }).join("") : '<div class="empty">Presto nuovi premi!</div>';

    const { data: red } = await sb.from("redemptions").select("*, rewards(name)").eq("user_id", me.id).order("created_at", { ascending: false }).limit(30);
    $("#myRed").innerHTML = (red || []).length ? red.map((x) => `<div class="item">
        <div class="t"><b>${esc(x.rewards?.name || "Premio")}</b>${badge(x.status)}</div>
        <div class="meta">${x.cost} punti · ${esc(fmtStamp(x.created_at))}${x.status === "da_ritirare" ? " · Ritiralo al ristorante mostrando la tua carta" : ""}</div>
      </div>`).join("") : '<div class="empty">Non hai ancora riscattato premi.</div>';
  }
  $("#rewards").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-redeem]"); if (!b) return;
    const r = rewardsCache.find((x) => x.id === +b.dataset.redeem);
    if (!confirm(`Riscattare "${r.name}" per ${r.cost} punti?`)) return;
    busy(b, true);
    const { error } = await sb.rpc("redeem_reward", { p_reward_id: r.id });
    if (error) { busy(b, false); return toast(errMsg(error), true); }
    toast("Premio riscattato! Ritiralo al ristorante mostrando la tua carta.");
    loadRewards();
  });

  // ---------- Profilo ----------
  $$("#nav button").forEach((b) => b.dataset.tab === "profilo" && b.addEventListener("click", () => {
    $("#prName").value = me.full_name; $("#prPhone").value = me.phone; $("#prEmail").value = email;
  }));
  $("#profForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { error } = await sb.from("profiles").update({ full_name: $("#prName").value.trim(), phone: $("#prPhone").value.trim() }).eq("id", me.id);
    if (error) return toast(errMsg(error), true);
    toast("Profilo salvato."); loadProfile();
  });

  // =====================================================================
  //  AREA STAFF
  // =====================================================================
  $("#staffSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $$("#staffSeg button").forEach((x) => x.classList.toggle("on", x === b));
    openStaff(b.dataset.sp);
  });
  function openStaff(sp) {
    $$(".sp").forEach((p) => (p.hidden = p.id !== "sp-" + sp));
    if (sp === "pren") loadStaffRes();
    if (sp === "ritiri") loadStaffRed();
    if (sp === "premi") loadStaffRewards();
    if (sp === "imp") fillSettings();
  }

  // Prenotazioni
  $("#sDate").value = ymd(new Date());
  $("#sMode").addEventListener("change", () => { $("#sDate").hidden = $("#sMode").value !== "day"; loadStaffRes(); });
  $("#sDate").addEventListener("change", loadStaffRes);
  $("#sRefresh").addEventListener("click", loadStaffRes);

  async function loadStaffRes() {
    let q = sb.from("reservations").select("*, profiles(full_name, phone, member_code)");
    if ($("#sMode").value === "pending") q = q.eq("status", "in_attesa").gte("res_date", ymd(new Date()));
    else q = q.eq("res_date", $("#sDate").value);
    const { data, error } = await q.order("res_date").order("res_time");
    if (error) return toast(errMsg(error), true);
    const active = data.filter((r) => r.status === "in_attesa" || r.status === "confermata" || r.status === "completata");
    const covers = active.reduce((s, r) => s + r.people, 0);
    $("#sSummary").textContent = `${data.length} prenotazioni · ${covers} coperti`;
    $("#sRes").innerHTML = data.length ? data.map((r) => {
      const p = r.profiles || {};
      const acts = [];
      if (r.status === "in_attesa") acts.push(`<button type="button" class="pos" data-rs="confermata" data-id="${r.id}">Conferma</button>`, `<button type="button" class="neg" data-rs="rifiutata" data-id="${r.id}">Rifiuta</button>`);
      if (r.status === "confermata") acts.push(`<button type="button" class="pos" data-rs="completata" data-id="${r.id}">Cliente arrivato${settings.reservation_bonus > 0 ? ` (+${settings.reservation_bonus} punti)` : ""}</button>`, `<button type="button" class="neg" data-rs="annullata" data-id="${r.id}">Annulla</button>`);
      return `<div class="item">
        <div class="t"><b>${esc(String(r.res_time).slice(0, 5))} · ${esc(p.full_name || "Cliente")} · ${r.people} pers.</b>${badge(r.status)}</div>
        <div class="meta">${esc(fmtDate(r.res_date))} · Tel. ${esc(p.phone || "—")}${r.notes ? " · " + esc(r.notes) : ""}</div>
        ${acts.length ? `<div class="acts">${acts.join("")}</div>` : ""}
      </div>`;
    }).join("") : '<div class="empty">Nessuna prenotazione.</div>';
  }
  $("#sRes").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rs]"); if (!b) return;
    busy(b, true);
    const { error } = await sb.rpc("admin_set_reservation_status", { p_id: +b.dataset.id, p_status: b.dataset.rs });
    if (error) { busy(b, false); return toast(errMsg(error), true); }
    toast("Prenotazione: " + STATI[b.dataset.rs].toLowerCase());
    loadStaffRes();
  });

  // Punti
  $("#ptsEuro").addEventListener("input", () => {
    const v = parseFloat($("#ptsEuro").value);
    $("#ptsPreview").textContent = v > 0 ? `Il cliente riceverà ${Math.floor(v * settings.points_per_euro)} punti.` : "";
  });
  $("#ptsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector(".btn"); busy(btn, true);
    const { data, error } = await sb.rpc("admin_add_points", { p_code: $("#ptsCode").value, p_euro: parseFloat($("#ptsEuro").value) });
    busy(btn, false);
    if (error) return toast(errMsg(error), true);
    toast(`+${data.points} punti a ${data.name || "cliente"} (totale ${data.total})`);
    e.target.reset(); $("#ptsPreview").textContent = "";
  });

  // Ritiri premi
  async function loadStaffRed() {
    const { data, error } = await sb.from("redemptions").select("*, rewards(name), profiles(full_name, member_code)")
      .eq("status", "da_ritirare").order("created_at");
    if (error) return toast(errMsg(error), true);
    $("#sRed").innerHTML = data.length ? data.map((x) => `<div class="item">
        <div class="t"><b>${esc(x.rewards?.name || "Premio")}</b>${badge(x.status)}</div>
        <div class="meta">${esc(x.profiles?.full_name || "Cliente")} · codice ${esc(x.profiles?.member_code || "")} · ${esc(fmtStamp(x.created_at))}</div>
        <div class="acts"><button type="button" class="pos" data-red="consegnato" data-id="${x.id}">Consegnato</button>
        <button type="button" class="neg" data-red="annullato" data-id="${x.id}">Annulla e rimborsa</button></div>
      </div>`).join("") : '<div class="empty">Nessun premio da consegnare.</div>';
  }
  $("#sRed").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-red]"); if (!b) return;
    if (b.dataset.red === "annullato" && !confirm("Annullare e restituire i punti al cliente?")) return;
    const { error } = await sb.rpc("admin_set_redemption_status", { p_id: +b.dataset.id, p_status: b.dataset.red });
    if (error) return toast(errMsg(error), true);
    toast(b.dataset.red === "consegnato" ? "Premio consegnato." : "Annullato, punti restituiti.");
    loadStaffRed();
  });

  // Gestione premi
  async function loadStaffRewards() {
    const { data, error } = await sb.from("rewards").select("*").order("active", { ascending: false }).order("cost");
    if (error) return toast(errMsg(error), true);
    $("#sRw").innerHTML = data.map((r) => `<div class="item">
        <div class="t"><b>${esc(r.name)} · ${r.cost} punti</b><span class="badge ${r.active ? "confermata" : "annullata"}">${r.active ? "Visibile" : "Nascosto"}</span></div>
        <div class="meta">${r.stock === null ? "Pezzi illimitati" : r.stock + " pezzi"}${r.description ? " · " + esc(r.description) : ""}</div>
        <div class="acts">
          <button type="button" data-rw="toggle" data-id="${r.id}" data-on="${r.active}">${r.active ? "Nascondi" : "Mostra"}</button>
          <button type="button" data-rw="stock" data-id="${r.id}">Cambia pezzi</button>
          <button type="button" data-rw="cost" data-id="${r.id}">Cambia costo</button>
        </div></div>`).join("") || '<div class="empty">Nessun premio.</div>';
  }
  $("#rwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const stock = $("#rwStock").value;
    const { error } = await sb.from("rewards").insert({
      name: $("#rwName").value.trim(), description: $("#rwDesc").value.trim(),
      cost: +$("#rwCost").value, stock: stock === "" ? null : +stock,
    });
    if (error) return toast(errMsg(error), true);
    toast("Premio aggiunto."); e.target.reset(); loadStaffRewards();
  });
  $("#sRw").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rw]"); if (!b) return;
    const id = +b.dataset.id; let patch;
    if (b.dataset.rw === "toggle") patch = { active: b.dataset.on !== "true" };
    if (b.dataset.rw === "stock") {
      const v = prompt("Pezzi disponibili (lascia vuoto per illimitati):");
      if (v === null) return;
      if (v.trim() !== "" && !(+v >= 0)) return toast("Numero non valido.", true);
      patch = { stock: v.trim() === "" ? null : Math.floor(+v) };
    }
    if (b.dataset.rw === "cost") {
      const v = prompt("Nuovo costo in punti:");
      if (v === null) return;
      if (!(+v > 0)) return toast("Numero non valido.", true);
      patch = { cost: Math.floor(+v) };
    }
    const { error } = await sb.from("rewards").update(patch).eq("id", id);
    if (error) return toast(errMsg(error), true);
    toast("Premio aggiornato."); loadStaffRewards();
  });

  // Impostazioni
  function fillSettings() {
    $("#stRate").value = settings.points_per_euro; $("#stWelcome").value = settings.welcome_bonus;
    $("#stRes").value = settings.reservation_bonus; $("#stSeats").value = settings.max_seats_per_slot;
    $("#stMaxP").value = settings.max_people_per_booking;
  }
  $("#setForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const patch = {
      points_per_euro: +$("#stRate").value, welcome_bonus: +$("#stWelcome").value,
      reservation_bonus: +$("#stRes").value, max_seats_per_slot: +$("#stSeats").value,
      max_people_per_booking: +$("#stMaxP").value,
    };
    const { error } = await sb.from("settings").update(patch).eq("id", 1);
    if (error) return toast(errMsg(error), true);
    await loadSettings(); fillPeople();
    toast("Impostazioni salvate.");
  });

  // ---------- Avvio ----------
  loadSettings();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
