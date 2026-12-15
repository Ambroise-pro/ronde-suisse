/* Intégration « Carnet de bord EPS » : contexte (classe + présents), envoi automatique
 * et idempotent des résultats, statut discret. Sans effet hors du carnet. */
(function () {
  const embedded = !!(window.Carnet && window.Carnet.embedded);
  const S = {
    ctx: null, builder: null, refreshCb: null, timer: null, sending: false, again: false,
    lastJson: null, status: { kind: 'idle', text: '' }, el: null,
  };

  // Nom normalisé (casse, accents, espaces, ordre des mots) pour relier des élèves
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ');
  const clamp = (v, n) => String(v == null ? '' : v).slice(0, n);
  const hhmm = () => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  const render = () => {
    if (!S.el) return;
    const st = S.status;
    const color = st.kind === 'error' ? '#b91c1c' : st.kind === 'warn' ? '#b45309' : '#15803d';
    S.el.querySelector('[data-st]').style.color = color;
    S.el.querySelector('[data-st]').textContent = st.text;
  };
  const setStatus = (kind, text) => { S.status = { kind, text }; render(); };

  const mountUi = () => {
    const bar = document.createElement('div');
    bar.id = 'carnet-bar';
    bar.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:60;display:flex;flex-wrap:wrap;gap:6px;align-items:center;' +
      'background:rgba(255,255,255,.95);border:1px solid #e2e8f0;border-radius:12px;padding:6px 10px;font:600 11px Inter,system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.12);max-width:calc(100vw - 16px)';
    const btn = 'border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:3px 8px;font:600 11px inherit;cursor:pointer;color:#334155';
    bar.innerHTML = `<span data-st style="margin-right:4px">Carnet : connexion…</span>
      <button data-act="refresh" style="${btn}">Actualiser l'appel</button>
      <button data-act="resend" style="${btn}">Renvoyer maintenant</button>
      <button data-act="close" style="${btn}">← Retour au carnet</button>`;
    bar.addEventListener('click', (e) => {
      const a = e.target && e.target.dataset && e.target.dataset.act;
      if (a === 'refresh') API.refresh();
      else if (a === 'resend') API.flush(true);
      else if (a === 'close') window.Carnet.close().catch(() => {});
    });
    document.body.appendChild(bar);
    S.el = bar; render();
  };

  const API = {
    embedded, norm,
    hasContext: () => !!S.ctx,
    context: () => S.ctx,
    // élèves présents uniquement (les absents sont exclus)
    presents: () => ((S.ctx && S.ctx.students) || []).filter((s) => s.present),
    setBuilder(fn) { S.builder = fn; },
    onRefresh(fn) { S.refreshCb = fn; },

    async loadContext() {
      if (!embedded) return null;
      const ctx = await window.Carnet.context();
      S.ctx = ctx;
      if (ctx && ctx.attendanceSaved === false) {
        setStatus('warn', '⚠ Appel non enregistré dans le carnet : tous les élèves sont comptés présents');
      } else if (S.status.kind !== 'ok') {
        setStatus('ok', `Carnet connecté · ${API.presents().length} présents`);
      }
      return ctx;
    },
    // relit l'appel (bouton, retour sur l'application)
    async refresh() {
      try {
        await API.loadContext();
        if (S.refreshCb) await S.refreshCb();
        API.schedule();
      } catch (e) { setStatus('error', '✗ ' + e.message); }
    },
    // anti-rebond : regroupe les modifications rapprochées en un seul envoi
    schedule() {
      if (!embedded || !S.ctx) return;
      clearTimeout(S.timer);
      S.timer = setTimeout(() => API.flush(false), 700);
    },
    async flush(force) {
      if (!embedded || !S.ctx || !S.builder) return;
      if (S.sending) { S.again = true; return; }
      let session;
      try { session = S.builder(S.ctx); } catch (e) { setStatus('error', '✗ ' + e.message); return; }
      const entries = ((session && session.entries) || []).filter((e) => e && e.studentId).map((e) => ({
        studentId: e.studentId,
        summary: clamp(e.summary, 300),
        badges: (e.badges || []).filter(Boolean).slice(0, 6).map((b) => clamp(b, 40)),
        details: (e.details || []).slice(0, 40).map((d) => ({ group: clamp(d.group, 40), label: clamp(d.label, 80), value: clamp(d.value, 300) })),
      }));
      if (!entries.length) {
        if (S.status.kind !== 'warn') setStatus('ok', `Carnet connecté · ${API.presents().length} présents · aucun résultat à envoyer`);
        return;
      }
      const payload = { id: session.id, title: clamp(session.title, 100), activity: clamp(session.activity, 80), date: session.date, entries };
      const json = JSON.stringify(payload);
      if (!force && json === S.lastJson) return;
      S.sending = true;
      try {
        await window.Carnet.saveSession(payload);
        S.lastJson = json;
        setStatus('ok', `✓ Carnet à jour · ${entries.length} élève${entries.length > 1 ? 's' : ''} · ${hhmm()}`);
      } catch (e) {
        setStatus('error', '✗ Envoi au carnet impossible : ' + e.message + ' (nouvel essai à la prochaine saisie)');
      } finally {
        S.sending = false;
        if (S.again) { S.again = false; API.schedule(); }
      }
    },
    init() {
      if (!embedded) return;
      const start = () => {
        mountUi();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) API.refresh(); });
        window.addEventListener('focus', () => API.refresh());
      };
      if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    },
  };
  window.CarnetSync = API;
  API.init();
})();
