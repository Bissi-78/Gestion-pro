/* GESTION PRO — inscription, catégories, fournisseurs et produits branchés sur Supabase */
(function () {
  var NUM = {}, CID = {}, SID = {}, busy = false;
  function num(u) { return NUM[u] || (NUM[u] = S.id++); }
  function check(r) { if (r.error) throw r.error; return r.data; }
  function fail(e) {
    var m = (e && e.message) || String(e);
    if (/duplicate key/i.test(m)) m = "Ce nom existe déjà.";
    else if (/row-level security/i.test(m)) m = "Vous n’avez pas le droit de faire cette action.";
    alert(fr({ message: m }));
  }
  S.prods = []; S.cats = []; S.sup = []; S.cart = [];

  var oldRender = render;
  render = function (k) {
    if (k == "stocks" && !S.prods.length) return '<div class="card">Ajoutez d’abord un produit.</div>';
    return oldRender(k);
  };
  var oldForm = pForm;
  pForm = function () {
    return oldForm().replace('<select id="f_c">', '<select id="f_c"><option value="">— Aucune —</option>');
  };

  async function loadCat() {
    try {
      var r = await Promise.all([
        SB.from("categories").select("id,name").order("name"),
        SB.from("suppliers").select("id,name").eq("active", true).order("name"),
        SB.from("products").select("*").eq("active", true).order("name"),
        SB.from("product_units").select("*")
      ]);
      var c = check(r[0]), s = check(r[1]), p = check(r[2]), u = check(r[3]), cn = {}, sn = {};
      CID = {}; SID = {};
      c.forEach(function (x) { CID[x.name] = x.id; cn[x.id] = x.name; });
      s.forEach(function (x) { SID[x.name] = x.id; sn[x.id] = x.name; });
      S.cats = c.map(function (x) { return x.name; });
      S.sup = s.map(function (x) { return x.name; });
      S.prods = p.map(function (x) {
        return {
          id: num(x.id), uid: x.id, n: x.name, c: cn[x.category_id] || "", s: sn[x.supplier_id] || "",
          u: x.unit, pa: +x.cost_price, pv: +x.sale_price, q: +x.stock_qty, t: +x.low_stock_threshold,
          cv: u.filter(function (y) { return y.product_id == x.id; }).map(function (y) {
            return { id: y.id, n: y.name, f: +y.factor, p: y.sale_price == null ? null : +y.sale_price };
          })
        };
      });
            await Promise.all([
        loadStock(),
        loadSales().then(function () { return Promise.all([loadCash(), loadClients()]); }),
        loadTeam()
      ]);
      REP = {};
      draw();
    } catch (e) { fail(e); }
  }

  /* Inscription : l’établissement est créé même après confirmation de l’e-mail */
  var oldEnter = enter;
  enter = async function () {
    var user = (await SB.auth.getUser()).data.user; if (!user) return;
    var p = await profile(user.id), m = user.user_metadata || {};
    if (!p.error && !p.data && (await SB.rpc("gp_join")).data === true) p = await profile(user.id);
    if (!p.error && !p.data && m.p_name) {
      var q = await SB.rpc("register_business", { p_name: m.p_name, p_city: m.p_city, p_full_name: m.p_full_name });
      if (q.error && !/déjà rattaché/.test(q.error.message)) return aerr(fr(q.error));
    }
    await oldEnter();
    if (!(await SB.auth.getSession()).data.session) return;
    document.querySelector(".demo").textContent =
      "Version en test : les saisies sont enregistrées pour de bon.";
    await loadCat();
  };

  submitAuth = async function () {
    var em = $("a_e").value.trim(), pw = $("a_p").value, b = $("go"); aerr("");
    if (!em || !pw) return aerr("E-mail et mot de passe obligatoires.");
    var d = { p_name: $("r_b").value.trim(), p_full_name: $("r_f").value.trim(), p_city: $("r_c").value.trim() };
    if (MODE && (pw.length < 6 || !d.p_full_name))
      return aerr("Nom complet et mot de passe (6 caractères) obligatoires.");
    b.disabled = true;
    try {
      var r = await SB.auth.signInWithPassword({ email: em, password: pw });
      if (r.error) {
        if (!MODE || !/Invalid login/i.test(r.error.message)) throw r.error;
        r = await SB.auth.signUp({ email: em, password: pw, options: { data: d, emailRedirectTo: location.origin + "/" } });
        if (r.error) throw r.error;
        if (!r.data.session) {
          var ids = r.data.user && r.data.user.identities;
          throw new Error(ids && !ids.length ? "Cet e-mail est déjà utilisé : vérifiez le mot de passe."
            : "Compte créé. Ouvrez l’e-mail de confirmation, puis connectez-vous.");
        }
      } else if (MODE) {
        var p = await profile(r.data.user.id);
        if (!p.error && !p.data && check(await SB.rpc("gp_join")) !== true && d.p_name) check(await SB.rpc("register_business", d));
      }
      await enter();
    } catch (e) { aerr(fr(e)); }
    b.disabled = false;
  };

  async function addName(table, input) {
    var v = $(input).value.trim(); if (!v || busy) return;
    busy = true;
    try { check(await SB.from(table).insert({ name: v })); await loadCat(); } catch (e) { fail(e); }
    busy = false;
  }
  addC = function () { addName("categories", "c_n"); };
  addS = function () { addName("suppliers", "s_n"); };

  saveP = async function () {
    if (busy) return;
    var n = $("f_n").value.trim(); if (!n) return alert("Le nom est obligatoire.");
    var cv = [];
    $("f_v").value.split(";").forEach(function (x) {
      var a = x.split("="), f = parseFloat((a[1] || "").replace(",", "."));
      if (a[0].trim() && f > 0) cv.push({ name: a[0].trim(), factor: f });
    });
    var row = {
      name: n, category_id: CID[$("f_c").value] || null, supplier_id: SID[$("f_s").value] || null,
      unit: $("f_u").value.trim() || "unité", cost_price: +$("f_a").value || 0,
      sale_price: +$("f_p").value || 0, low_stock_threshold: +$("f_t").value || 0
    };
    var old = S.fe ? gp(S.fe) : null, q0 = old ? 0 : +$("f_q").value || 0, created = false;
    busy = true;
    try {
      var uid = old ? old.uid : null;
      if (old) check(await SB.from("products").update(row).eq("id", uid).select("id").single());
      else { uid = check(await SB.from("products").insert(row).select("id").single()).id; created = true; S.fe = num(uid); }
      if (q0 > 0) check(await SB.rpc("record_stock_movement", { p_product: uid, p_type: "entree", p_qty: q0, p_reason: "Stock initial" }));
      var had = old ? old.cv : [];
      for (var e of had) if (!cv.some(function (x) { return x.name == e.n; }))
        check(await SB.from("product_units").delete().eq("id", e.id));
      for (var x of cv) {
        var ex = had.find(function (y) { return y.n == x.name; });
        check(ex ? await SB.from("product_units").update({ factor: x.factor }).eq("id", ex.id)
          : await SB.from("product_units").insert({ product_id: uid, name: x.name, factor: x.factor }));
      }
      S.fe = null; S.msg = "✅ Produit enregistré.";
      await loadCat();
    } catch (err) { fail(err); if (created) await loadCat(); }
    busy = false;
  };

  /* Stocks : historique, mouvements et inventaire */
  async function loadStock() {
    var m = check(await SB.from("stock_movements").select("*").order("created_at", { ascending: false }).limit(20));
    var by = {}; S.prods.forEach(function (p) { by[p.uid] = p; });
    S.mv = m.map(function (x) {
      var p = by[x.product_id] || { n: "Produit archivé", u: "" };
      return { d: new Date(x.created_at).toLocaleString("fr-FR"), p: p.n, t: x.type, q: +x.quantity, u: p.u, r: x.reason || "" };
    });
    var open = check(await SB.from("inventories").select("id").eq("status", "en_cours").order("created_at", { ascending: false }).limit(1));
    if (!open.length) { S.inv = null; return; }
    var lines = check(await SB.from("inventory_lines").select("*").eq("inventory_id", open[0].id));
    S.invId = open[0].id;
    S.inv = lines.filter(function (l) { return by[l.product_id]; }).map(function (l) {
      return { lid: l.id, id: by[l.product_id].id, e: +l.expected_qty, c: l.counted_qty == null ? null : +l.counted_qty };
    });
  }

  async function run(job) {
    if (busy) return;
    busy = true;
    try { await job(); await loadCat(); } catch (e) { fail(e); }
    busy = false;
  }

  saveM = function () {
    var p = gp($("m_p").value), t = $("m_t").value, q = parseFloat($("m_q").value), r = $("m_r").value.trim();
    if (!p || !q) return alert("Saisissez une quantité.");
    if (t != "entree" && !r) return alert("Le motif est obligatoire.");
    var unit = $("m_u").value;
    run(async function () {
      check(await SB.rpc("record_stock_movement", { p_product: p.uid, p_type: t, p_qty: q, p_unit: unit, p_reason: r || null }));
      S.msg = "✅ Mouvement enregistré.";
    });
  };

  startInv = function () {
    run(async function () { check(await SB.rpc("start_inventory")); S.msg = ""; });
  };

  async function closeInv(lines, message) {
    for (var l of lines)
      check(await SB.from("inventory_lines").update({ counted_qty: l.c }).eq("id", l.lid).select("id").single());
    check(await SB.rpc("close_inventory", { p_id: S.invId }));
    S.tab = "mov"; S.msg = message;
  }
  endInv = function () {
    if (!confirm("Valider l’inventaire et corriger le stock ?")) return;
    var lines = S.inv.map(function (l) { return { lid: l.lid, c: l.c == null || isNaN(l.c) ? null : l.c }; });
    run(function () { return closeInv(lines, "✅ Inventaire clôturé, stock corrigé."); });
  };
  cancelInv = function () {
    if (!confirm("Abandonner cet inventaire sans corriger le stock ?")) return;
    var lines = S.inv.map(function (l) { return { lid: l.lid, c: null }; });
    run(function () { return closeInv(lines, "Inventaire abandonné, stock inchangé."); });
  };
  var oldInv = pInv;
  pInv = function () { return oldInv().replace('onclick="S.inv=null;draw()"', 'onclick="cancelInv()"'); };

  /* Ventes : comptant (espèces et Mobile Money) */
  var REG = {};
  async function loadSales() {
    var day = new Date(); day.setHours(0, 0, 0, 0);
    var reg = check(await SB.from("cash_registers").select("id,kind").eq("active", true));
    reg.forEach(function (x) { REG[x.kind] = x.id; });
    var v = check(await SB.from("sales").select("*").gte("created_at", day.toISOString()).order("created_at"));
    var ids = v.map(function (x) { return x.id; }), it = [], pay = [];
    if (ids.length) {
      it = check(await SB.from("sale_items").select("sale_id,product_id,quantity").in("sale_id", ids));
      pay = check(await SB.from("payments").select("sale_id,method").in("sale_id", ids));
    }
    var by = {}; S.prods.forEach(function (p) { by[p.uid] = p; });
    S.sl = v.map(function (x, i) {
      var m = pay.find(function (y) { return y.sale_id == x.id; });
      return {
        sid: x.id, cid: x.customer_id, n: i + 1, d: new Date(x.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
        t: +x.total_amount, cr: +x.credit_amount, pm: m ? m.method : "credit", cu: "",
        st: x.status == "validee" ? "validée" : "annulée", why: x.cancel_reason || "",
        it: it.filter(function (y) { return y.sale_id == x.id && by[y.product_id]; })
          .map(function (y) { return { id: by[y.product_id].id, b: +y.quantity }; })
      };
    }).reverse();
  }

  valV = function () {
    if (!S.cart.length) return alert("Panier vide.");
    var cli = S.pm == "credit" ? S.cu[S.cust] : null;
    if (S.pm == "credit" && !cli) return alert("Choisissez un client pour une vente à crédit.");
    var total = cartT(), method = S.pm;
    var items = S.cart.map(function (l) { return { product_id: gp(l.id).uid, qty: l.q, unit: l.u }; });
    run(async function () {
      check(await SB.rpc("create_sale", cli ? { p_items: items, p_payments: [], p_customer: cli.id }
        : { p_items: items, p_payments: [{ register_id: REG[method], method: method, amount: total }] }));
      S.cart = []; S.msg = "✅ Vente enregistrée : " + f(total) + (cli ? " (à crédit)." : ".");
    });
  };
  annV = function (n) {
    var why = $("cm_r").value.trim(), sale = S.sl.find(function (x) { return x.n == n; });
    if (!why) return alert("Un motif d’annulation est obligatoire.");
    run(async function () {
      check(await SB.from("sales").update({ status: "annulee", cancel_reason: why }).eq("id", sale.sid).select("id").single());
      S.cm = null; S.msg = "✅ Vente annulée, stock rétabli.";
    });
  };
  var oldVentes = pVentes;
  pVentes = function () {
    var h = oldVentes();
    if (ME.r == "caissier") h = h.replace(/<button class="ib" style="padding:0 10px" onclick="S\.cm=\d+;draw\(\)">Annuler<\/button>/g, '');
    return h;
  };

  /* Caisse et dépenses */
  var BAL = {}, MOV = [], OPEN = null;
  var KIND = { encaissement_vente: "Vente", annulation: "Annulation vente", depense: "Dépense",
    remboursement_client: "Remboursement client", reglement_creance: "Règlement créance", depot: "Dépôt", retrait: "Retrait" };
  function hhmm(d) { return new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); }
  async function loadCash() {
    var day = new Date(); day.setHours(0, 0, 0, 0); var from = day.toISOString(), kindOf = {};
    Object.keys(REG).forEach(function (k) { kindOf[REG[k]] = k; });
    var b = check(await SB.from("register_balances").select("register_id,balance"));
    BAL = {}; b.forEach(function (x) { BAL[kindOf[x.register_id]] = +x.balance; });
    var m = check(await SB.from("cash_movements").select("*").gte("created_at", from).order("created_at", { ascending: false }));
    MOV = m.map(function (x) {
      return { d: hhmm(x.created_at), r: kindOf[x.register_id], s: x.direction == "in" ? 1 : -1, a: +x.amount,
        k: (KIND[x.kind] || x.kind) + (x.note ? " : " + x.note : "") };
    }).filter(function (x) { return x.r; });
    var e = check(await SB.from("expenses").select("*").gte("created_at", from).order("created_at", { ascending: false }));
    S.ex = e.map(function (x) { return { d: hhmm(x.created_at), l: x.label, c: x.category || "", r: kindOf[x.register_id], a: +x.amount }; });
    var c = check(await SB.from("cash_sessions").select("*").eq("register_id", REG.especes).order("opened_at", { ascending: false }).limit(5));
    OPEN = c.find(function (x) { return x.status == "ouverte"; }) || null;
    S.cs = OPEN ? { open: 1, t: new Date(OPEN.opened_at).toLocaleString("fr-FR") } : { open: 0, t: "" };
    S.cl = [];
    c.forEach(function (x) {
      if (x.closed_at) S.cl.push({ d: new Date(x.closed_at).toLocaleString("fr-FR"), t: "clôture", e: +x.closing_expected, c: +x.closing_counted, g: +x.closing_gap, m: x.closing_note || "" });
      S.cl.push({ d: new Date(x.opened_at).toLocaleString("fr-FR"), t: "ouverture", e: +x.opening_expected, c: +x.opening_counted, g: +x.opening_gap, m: x.opening_note || "" });
    });
  }
  led = function () { return MOV; };
  bal = function (r) { return BAL[r] || 0; };

  function session(open) {
    var raw = $("o_a").value, a = +raw, note = $("o_m").value.trim() || null;
    if (raw === "" || !(a >= 0)) return alert("Saisissez le montant compté.");
    run(async function () {
      check(open ? await SB.rpc("open_cash_session", { p_register: REG.especes, p_counted: a, p_note: note })
        : await SB.rpc("close_cash_session", { p_session: OPEN.id, p_counted: a, p_note: note }));
      S.msg = open ? "✅ Caisse ouverte." : "✅ Caisse clôturée.";
    });
  }
  openK = function () { session(true); };
  closeK = function () { session(false); };

  saveK = function () {
    var reg = REG[$("k_r").value], sign = +$("k_t").value, a = +$("k_a").value, note = $("k_m").value.trim();
    if (!(a > 0) || !note) return alert("Montant et motif obligatoires.");
    run(async function () {
      check(await SB.from("cash_movements").insert({ register_id: reg, kind: sign > 0 ? "depot" : "retrait", direction: sign > 0 ? "in" : "out", amount: a, note: note }));
      S.msg = "✅ Opération enregistrée.";
    });
  };
  saveX = function () {
    var row = { label: $("x_l").value.trim(), category: $("x_c").value, amount: +$("x_a").value, register_id: REG[$("x_r").value] };
    if (!row.label || !(row.amount > 0)) return alert("Libellé et montant obligatoires.");
    run(async function () {
      check(await SB.from("expenses").insert(row));
      S.msg = "✅ Dépense enregistrée.";
    });
  };
  var oldCaisse = pCaisse2;
  pCaisse2 = function () {
    var h = oldCaisse();
    if (S.cs.open) h = h.replace(/(Caisse principale \(espèces\)<\/div><div class="v">)[^<]*/, "$1Masqué");
    return h;
  };

  /* Clients, crédit, règlements et remboursements */
  var OPS = [];
  async function loadClients() {
    var c = check(await SB.from("customers").select("id,full_name,credit_limit").eq("active", true).order("full_name"));
    var b = check(await SB.rpc("gp_customer_balances")), due = {}, names = {};
    b.forEach(function (x) { due[x.customer_id] = +x.balance_due; });
    S.cu = c.map(function (x) { names[x.id] = x.full_name; return { id: x.id, n: x.full_name, lim: +x.credit_limit, bal: due[x.id] || 0 }; });
    S.sl.forEach(function (x) { x.cu = names[x.cid] || ""; });
    S.cust = "";
    function last(t) { return SB.from(t).select("*").not("customer_id", "is", null).order("created_at", { ascending: false }).limit(100); }
    var v = check(await last("sales")), r = check(await last("payments")), rf = check(await last("refunds"));
    OPS = [];
    v.forEach(function (x) { if (+x.credit_amount > 0) OPS.push({ u: x.customer_id, at: x.created_at,
      k: "Vente à crédit" + (x.status == "validee" ? "" : " (annulée)"), a: "+" + nf(x.credit_amount), c: "dn" }); });
    r.forEach(function (x) { if (x.kind == "reglement_creance") OPS.push({ u: x.customer_id, at: x.created_at, k: "Règlement", a: "−" + nf(x.amount), c: "up" }); });
    rf.forEach(function (x) { OPS.push({ u: x.customer_id, at: x.created_at, k: "Remboursement : " + x.reason, a: nf(x.amount), c: "" }); });
    OPS.sort(function (p, q) { return p.at < q.at ? 1 : -1; });
  }
  pCli2 = function () {
    var h = pCli().replace('id="r_c"', 'id="reg_cli"'), c = S.cu[S.hc];
    if (ME.r == "caissier") h = h.replace(/<div class="card" style="margin-bottom:12px"><h2>Remboursement à un client<\/h2>[\s\S]*?Enregistrer le remboursement<\/button><\/div>/, "");
    h += '<div class="card" style="margin-top:12px"><h2>Historique d’un client</h2><select onchange="S.hc=this.value;draw()"><option value="">— Choisir un client —</option>'
      + S.cu.map(function (x, i) { return '<option value="' + i + '"' + (S.hc !== "" && S.hc == i ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join("") + '</select>';
    if (c) h += '<div class="row"><b>Reste dû</b><b>' + f(c.bal) + '</b></div><div class="tw"><table><tr><th>Date</th><th>Opération</th><th>Montant</th></tr>'
      + OPS.filter(function (o) { return o.u == c.id; }).map(function (o) {
        return '<tr><td>' + new Date(o.at).toLocaleDateString("fr-FR") + '</td><td>' + esc(o.k) + '</td><td><b class="' + o.c + '">' + o.a + '</b></td></tr>';
      }).join("") + '</table></div>';
    return h + '</div>';
  };
  saveC = function () {
    var name = $("n_n").value.trim(), lim = +$("n_l").value || 0;
    if (!name) return alert("Le nom est obligatoire.");
    run(async function () {
      check(await SB.from("customers").insert({ full_name: name, credit_limit: lim }));
      S.msg = "✅ Client ajouté.";
    });
  };
  saveR = function () {
    var c = S.cu[$("reg_cli").value], a = +$("r_a").value, m = $("r_r").value;
    if (!c || !(a > 0)) return alert("Choisissez un client et saisissez le montant.");
    if (a > c.bal) return alert("Le règlement dépasse la dette (" + f(c.bal) + ").");
    run(async function () {
      check(await SB.from("payments").insert({ kind: "reglement_creance", method: m, register_id: REG[m], customer_id: c.id, amount: a }));
      S.msg = "✅ Règlement encaissé.";
    });
  };
  saveF = function () {
    var c = S.cu[$("f_c2").value], a = +$("f_a2").value, why = $("f_m2").value.trim(), reg = REG[$("f_r2").value];
    if (!c || !(a > 0) || !why) return alert("Client, montant et motif obligatoires.");
    if (!confirm("Vous allez RENDRE " + f(a) + " à " + c.n + " : cet argent sort de la caisse et sa dette ne change pas. Si le client vous paie, touchez Annuler et utilisez « Règlement d’une créance ». Continuer ?")) return;
    run(async function () {
      check(await SB.from("refunds").insert({ customer_id: c.id, amount: a, reason: why, register_id: reg }));
      S.msg = "✅ Remboursement enregistré.";
    });
  };

  /* Rapports : calculés par Supabase (financial_report) */
  var REP = {};
  async function loadReport(key) {
    var from = new Date(); from.setHours(0, 0, 0, 0);
    var to = new Date(from); to.setDate(to.getDate() + 1);
    from.setDate(from.getDate() - { j: 0, s: 6, m: 29 }[key]);
    var r = await SB.rpc("financial_report", { p_from: from.toISOString(), p_to: to.toISOString() });
    REP[key] = r.error ? { error: fr(r.error) } : r.data;
    if (cur == "rapports") draw();
  }
  pRap3 = function () {
    if (ME.adv === false && S.rp != "j") { S.rp = "j"; S.msg = "🔒 Les rapports sur 7 et 30 jours sont réservés aux formules Business et Premium."; }
    var k = S.rp, d = REP[k];
    var h = msg() + '<div class="tabs">' + [["j", "Jour"], ["s", "7 jours"], ["m", "30 jours"]].map(function (t) {
      return '<button class="' + (k == t[0] ? "on" : "") + '" onclick="S.rp=\'' + t[0] + '\';S.msg=\'\';draw()">' + t[1] + '</button>';
    }).join("") + '</div>';
    if (!d) { REP[k] = { wait: 1 }; loadReport(k); }
    if (!d || d.wait) return h + '<div class="card">Chargement…</div>';
    if (d.error) return h + '<div class="card">⚠ ' + esc(d.error) + '</div>';
    function row(l, v) { return '<div class="row"><span>' + l + '</span><b>' + v + '</b></div>'; }
    return h + '<div class="kpis">' + kc("Chiffre d’affaires", +d.chiffre_affaires) + kc("Encaissé sur ventes", +d.encaisse)
      + kc("Vendu à crédit", +d.vendu_a_credit) + kc("Marge brute", +d.marge_brute) + kc("Dépenses", +d.depenses)
      + kc("Résultat", +d.resultat, d.resultat < 0 ? "dn" : "up") + '</div><div class="card" style="margin-top:12px"><h2>Situation</h2>'
      + row("Trésorerie totale", f(+d.tresorerie)) + row("Créances clients", f(+d.creances_clients))
      + row("Valeur du stock (prix d’achat)", f(+d.valeur_stock)) + row("Règlements de créances", f(+d.reglements_creances))
      + row("Remboursements clients", f(+d.remboursements)) + row("Ventes annulées", d.ventes_annulees + " (" + f(+d.montant_annule) + ")")
      + '</div><div class="card" style="margin-top:12px"><h2>Quantités vendues</h2>'
      + (d.top_produits.length ? d.top_produits.map(function (p) { return row(esc(p.name), nf(p.quantite) + " " + esc(p.unit)); }).join("") : "Aucune vente.")
      + '</div>';
  };
  var oldDash = dash2;
  dash2 = function () {
    var h = oldDash();
    return ME.r == "caissier" ? h.replace(/<div class="kpis">[\s\S]*?<div class="grid">/, '<div class="grid">') : h;
  };

  /* Employés et paramètres */
  var BIZ = null;
  async function loadTeam() {
    var b = check(await SB.from("businesses").select("id,name,city,allow_negative_stock").single());
    BIZ = b.id; S.set = { n: b.name, v: b.city || "", neg: b.allow_negative_stock };
    S.em = [];
    if (ME.r != "proprietaire") return;
    var e = check(await SB.from("employees").select("*").order("full_name"));
    S.em = e.map(function (x) {
      return { id: x.id, n: x.full_name, r: (x.job_title || "Caissier") + (x.user_id ? "" : " · pas encore inscrit"),
        t: [x.phone, x.email].filter(Boolean).join(" · "), a: x.active ? 1 : 0 };
    });
  }
  var oldEmp = pEmp;
  pEmp = function () {
    return oldEmp().replace('<label>Rôle</label>', '<label>E-mail (il servira à sa connexion)</label><input id="e_m" type="email"><label>Rôle</label>');
  };
  saveE = function () {
    var row = { full_name: $("e_n").value.trim(), email: $("e_m").value.trim().toLowerCase(), job_title: $("e_r").value, phone: $("e_t").value.trim() || null };
    if (!row.full_name || !row.email) return alert("Nom et e-mail obligatoires.");
    run(async function () {
      check(await SB.from("employees").insert(row));
      S.msg = "✅ Employé ajouté. Il doit maintenant s’inscrire avec cet e-mail, sans remplir le nom de l’établissement.";
    });
  };
  togE = function (i) {
    var e = S.em[i];
    run(async function () {
      check(await SB.from("employees").update({ active: !e.a }).eq("id", e.id).select("id").single());
      S.msg = "✅ Accès " + (e.a ? "désactivé." : "réactivé.");
    });
  };
  savePar = function () {
    var row = { name: $("p_n").value.trim(), city: $("p_v").value.trim(), allow_negative_stock: $("p_g").checked };
    if (!row.name) return alert("Le nom est obligatoire.");
    run(async function () {
      check(await SB.from("businesses").update(row).eq("id", BIZ).select("id").single());
      ME.b = row.name; ME.c = row.city; build(); S.msg = "✅ Paramètres enregistrés.";
    });
  };

  out = async function () { await SB.auth.signOut(); location.hash = ""; location.reload(); };

  /* Si une session était déjà ouverte avant le chargement de ce fichier */
  SB.auth.getSession().then(function (r) { if (r.data.session) enter(); });
})();
/* Caissier : accès à la caisse, ouverture et clôture seulement */
ALLOW.caissier = ["dash","ventes","caisse","clients"];
(function () {
  var avant = pCaisse2;
  pCaisse2 = function () {
    var h = avant();
    if (ME.r == "caissier") h = h.replace(/<div class="card"[^>]*><h2>Sessions de caisse[\s\S]*$/, "");
    return h;
  };
})();  
/* Ventes : stock du casier affiché en casiers */
(function () {
  var avant = pVentes;
  pVentes = function () {
    return avant().replace(/(<button class="nav" data-u="([^"]*)"[^>]*addL\((\d+),[\s\S]*?<small style="color:var\(--muted\)">)stock [^<]*/g,
      function (tout, debut, u, id) {
        var p = gp(+id), c = p && p.cv.find(function (x) { return x.n == u; });
        if (!c || c.f <= 1 || p.q < 0) return tout;
        var n = Math.floor(p.q / c.f), r = +(p.q - n * c.f).toFixed(3);
        return debut + "stock " + n + " " + u + (r ? " + " + nf(r) + " " + esc(p.u) : "");
      });
  };
})();
/* Clients : relances WhatsApp */
(function () {
  var avant = pCli2;
  pCli2 = function () {
    var dus = S.cu.filter(function (c) { return c.bal > 0; });
    var carte = '<div class="card" style="margin-bottom:12px"><h2>Relances WhatsApp</h2>' + (dus.length ? dus.map(function (c) {
      var t = "Bonjour " + c.n + ", sauf erreur de notre part, il reste " + f(c.bal) + " à régler à " + ME.b + ". Merci de passer quand vous le pourrez.";
      return '<div class="row"><span><b>' + esc(c.n) + '</b><br>' + f(c.bal) + '</span><a class="tag t-ok" style="padding:12px 16px;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(t) + '">Relancer</a></div>';
    }).join("") : "Aucune dette à relancer.") + '</div>';
    var m = msg();
    return m + carte + avant().replace(m, "");
  };
})();
/* Clients : numéro WhatsApp */
(function () {
  var TEL = null, charge = false;
  async function lire() {
    charge = true;
    var r = await SB.from("customers").select("id,phone");
    charge = false;
    if (r.error) return alert(fr(r.error));
    TEL = {};
    r.data.forEach(function (x) { TEL[x.id] = x.phone || ""; });
    if (cur == "clients") draw();
  }
  saveTel = async function () {
    var c = S.cu[$("tel_c").value], n = $("tel_n").value.replace(/\D/g, "").replace(/^00/, "");
    if (n.length == 9 && n[0] == "6") n = "237" + n;
    if (!c || n.length < 10) return alert("Choisissez un client et saisissez un numéro complet.");
    var r = await SB.from("customers").update({ phone: n }).eq("id", c.id).select("id").single();
    if (r.error) return alert("Numéro non enregistré : " + r.error.message);
    TEL = TEL || {}; TEL[c.id] = n; S.msg = "✅ Numéro enregistré."; draw();
  };
  var avant = pCli2;
  pCli2 = function () {
    if (!TEL && !charge) lire();
    var dus = S.cu.filter(function (c) { return c.bal > 0; }), k = 0;
    var h = avant().replace(/https:\/\/wa\.me\/\?text=/g, function () {
      var c = dus[k++];
      return "https://wa.me/" + ((TEL && c && TEL[c.id]) || "") + "?text=";
    });
    if (ME.r == "caissier") return h;
    return h + '<div class="card" style="margin-top:12px"><h2>Numéro WhatsApp d’un client</h2><select id="tel_c">'
      + S.cu.map(function (c, i) { return '<option value="' + i + '">' + esc(c.n) + (TEL && TEL[c.id] ? ' · ' + esc(TEL[c.id]) : '') + '</option>'; }).join("")
      + '</select><label>Numéro</label><input id="tel_n" type="tel" placeholder="6XX XX XX XX"><button class="btn" onclick="saveTel()">Enregistrer le numéro</button></div>';
  };
})();
/* Rapports : résumé du jour sur WhatsApp */
(function () {
  var lien = "";
  preparerResume = async function () {
    var de = new Date(); de.setHours(0, 0, 0, 0);
    var a = new Date(de); a.setDate(a.getDate() + 1);
    var r = await SB.rpc("financial_report", { p_from: de.toISOString(), p_to: a.toISOString() });
    if (r.error) return alert(fr(r.error));
    var d = r.data, m = new Date();
    var t = [
      ME.b + " : résumé du " + m.toLocaleDateString("fr-FR") + " à " + m.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
      "Chiffre d’affaires : " + f(+d.chiffre_affaires),
      "Encaissé sur ventes : " + f(+d.encaisse),
      "Vendu à crédit : " + f(+d.vendu_a_credit),
      "Règlements de créances : " + f(+d.reglements_creances),
      "Achats de marchandises : " + f(+d.achats),
      "Dépenses : " + f(+d.depenses),
      "Trésorerie : " + f(+d.tresorerie),
      "Créances clients : " + f(+d.creances_clients)
    ].join("\n");
    lien = "https://wa.me/?text=" + encodeURIComponent(t);
    draw();
  };
  var avant = pRap3;
  pRap3 = function () {
    return '<div class="card" style="margin-bottom:12px"><h2>Résumé du jour</h2><button class="btn" onclick="preparerResume()">Préparer le résumé</button>'
      + (lien ? '<a class="btn" style="display:block;text-align:center;text-decoration:none" target="_blank" rel="noopener" href="' + lien + '">Envoyer sur WhatsApp</a>' : '')
      + '</div>' + avant();
  };
})();
/* Stock : achat payé depuis la caisse */
(function () {
  var enCours = false;
  var rendu = render;
  render = function (k) {
    var h = rendu(k);
    if (k != "stocks") return h;
    var bloc = '<label><input type="checkbox" id="m_cash" style="width:auto"> Payé depuis la caisse (espèces)</label>'
      + '<label>Montant total payé (si payé par la caisse)</label><input id="m_total" type="number" inputmode="numeric">';
    return h.replace(/<button[^>]*onclick="saveM\(\)"/, function (b) { return bloc + b; });
  };
  var ancien = saveM;
  saveM = async function () {
    var box = $("m_cash");ÿ
    if (!box || !box.checked) return ancien();
    if (enCours) return;
    var p = gp($("m_p").value), q = parseFloat($("m_q").value), total = +$("m_total").value, u = $("m_u").value;
    if ($("m_t").value != "entree") return alert("Un achat doit être une entrée en stock.");
    if (!p || !(q > 0) || !(total > 0)) return alert("Saisissez la quantité et le montant payé.");
    if (!confirm("Achat de " + q + " " + u + " payé " + f(total) + " depuis la caisse ?")) return;
    enCours = true;
    var c = await SB.from("cash_registers").select("id").eq("kind", "especes").eq("active", true).limit(1).single();
    var r = c.error ? c : await SB.rpc("buy_stock", {
      p_product: p.uid, p_qty: q, p_total: total, p_register: c.data.id, p_unit: u });
    if (r.error) { enCours = false; return alert(fr(r.error)); }
    alert("✅ Achat enregistré.");
    location.reload();
  };
})();
/* Démarrage : bandeau d’aide pour les nouveaux commerces */
(function () {
  var avantEnter = enter, avantDash = dash2;
  enter = async function () {
    await avantEnter();
    if (typeof ME !== "undefined" && ME && ME.r) { S.pret = true; draw(); }
  };
  dash2 = function () {
    var h = avantDash();
    if (!S.pret || ME.r == "caissier" || S.prods.length) return h;
    return '<div class="card" style="margin-bottom:12px;border:1px solid #c9a227"><h2>Démarrer avec GESTION PRO</h2>'
      + '<p style="color:var(--muted)">Créez vos catégories, ajoutez vos produits et ouvrez la caisse : l’assistant vous guide pas à pas.</p>'
      + '<a class="btn" style="display:block;text-align:center;text-decoration:none" href="/demarrer.html">Ouvrir l’assistant de démarrage</a></div>' + h;
  };
})();

/* Tableau de bord : alerte de stock bas */
(function () {
  var avant = dash2;
  dash2 = function () {
    var h = avant();
    var bas = S.prods.filter(function (p) { return p.t > 0 && p.q <= p.t; })
      .sort(function (a, b) { return a.q / a.t - b.q / b.t; });
    if (!bas.length) return h;
    var lignes = bas.slice(0, 8).map(function (p) {
      return '<div class="row"><span>' + esc(p.n) + '</span><b>' + nf(p.q) + ' ' + esc(p.u) + '</b></div>';
    }).join("");
    var reste = bas.length > 8 ? '<p style="color:var(--muted)">et ' + (bas.length - 8) + ' autre(s) produit(s).</p>' : '';
    return '<div class="card" style="margin-bottom:12px;border:1px solid #e0584a"><h2>Stock à réapprovisionner</h2>'
      + '<p style="color:var(--muted)">Ces produits ont atteint leur seuil d’alerte.</p>' + lignes + reste + '</div>' + h;
  };
})();

/* Tableau de bord : alertes de stock (liste complète) et liste de courses */
(function () {
  var COEF = 2; // niveau visé après réapprovisionnement = 2 fois le seuil d’alerte
  var avant = dash2;

  function bas() {
    return S.prods.filter(function (p) { return p.t > 0 && p.q <= p.t; })
      .sort(function (a, b) { return a.q / a.t - b.q / b.t; });
  }
  function colis(p) {
    var best = null;
    (p.cv || []).forEach(function (c) { if (c.f > 1 && (!best || c.f > best.f)) best = c; });
    return best;
  }
  function achat(p) {
    var manque = Math.max(p.t * COEF - p.q, 0), c = colis(p), fac = c ? c.f : 1;
    var n = Math.ceil(manque / fac - 1e-9);
    return { n: n, nom: c ? c.n : p.u, cout: n * fac * (p.pa || 0) };
  }
  function pluriel(nom, n) { return nom + (n > 1 && !/s$/.test(nom) ? "s" : ""); }

  window.alertesBasculer = function () { S.alertesTout = !S.alertesTout; draw(); };
  window.coursesBasculer = function () { S.courses = !S.courses; draw(); };

  function courses(liste) {
    var tot = 0, rows = [], txt = [ME.b + " : liste de courses du " + new Date().toLocaleDateString("fr-FR")];
    liste.forEach(function (p) {
      var a = achat(p); if (a.n <= 0) return;
      var nom = pluriel(a.nom, a.n); tot += a.cout;
      rows.push('<div class="row"><span><b>' + esc(p.n) + '</b><br><small style="color:var(--muted)">stock ' + nf(p.q) + ', visé ' + nf(p.t * COEF) + '</small></span>'
        + '<span style="text-align:right"><b>' + a.n + ' ' + esc(nom) + '</b><br><small style="color:var(--muted)">' + (a.cout ? f(a.cout) : "prix d’achat inconnu") + '</small></span></div>');
      txt.push("- " + p.n + " : " + a.n + " " + nom + (a.cout ? " (" + f(a.cout) + ")" : ""));
    });
    if (!rows.length) return '<div class="card" style="margin-bottom:12px"><h2>Liste de courses</h2><p style="color:var(--muted)">Rien à acheter.</p></div>';
    txt.push("Total estimé : " + f(tot));
    return '<div class="card" style="margin-bottom:12px"><h2>Liste de courses</h2>'
      + '<p style="color:var(--muted)">Quantités pour revenir à 2 fois le seuil d’alerte, arrondies au casier. Prix d’achat indicatifs.</p>'
      + rows.join("") + '<div class="row"><b>Total estimé</b><b>' + f(tot) + '</b></div>'
      + '<a class="btn" style="display:block;text-align:center;text-decoration:none;margin-top:12px" target="_blank" rel="noopener" href="https://wa.me/?text='
      + encodeURIComponent(txt.join("\n")) + '">Envoyer la liste sur WhatsApp</a></div>';
  }

  dash2 = function () {
    var h = avant();
    /* retire la première version de l’alerte (limitée à 8 produits), remplacée ci-dessous */
    h = h.replace(/^<div class="card"[^>]*><h2>Stock à réapprovisionner<\/h2><p[^>]*>[^<]*<\/p>(?:<div class="row">.*?<\/div>)*(?:<p[^>]*>[^<]*<\/p>)?<\/div>/, "");
    var b = bas();
    if (!b.length) return h;
    var gestion = ME.r != "caissier";
    var liste = S.alertesTout ? b : b.slice(0, 8);
    var lignes = liste.map(function (p) {
      return '<div class="row"><span>' + esc(p.n) + '</span><b>' + nf(p.q) + ' ' + esc(p.u) + '</b></div>';
    }).join("");
    var boutons = '<div style="display:flex;gap:8px;margin-top:12px">'
      + (b.length > 8 ? '<button class="btn" style="flex:1" onclick="alertesBasculer()">' + (S.alertesTout ? "Réduire" : "Voir tout (" + b.length + ")") + '</button>' : "")
      + (gestion ? '<button class="btn" style="flex:1" onclick="coursesBasculer()">' + (S.courses ? "Masquer la liste" : "Liste de courses") + '</button>' : "")
      + '</div>';
    var carte = '<div class="card" style="margin-bottom:12px;border:1px solid #e0584a"><h2>Stock à réapprovisionner</h2>'
      + '<p style="color:var(--muted)">' + b.length + ' produit(s) ont atteint leur seuil d’alerte.</p>' + lignes
      + (b.length > 8 || gestion ? boutons : "") + '</div>';
    return carte + (gestion && S.courses ? courses(b) : "") + h;
  };
})();
/* Rapports : export CSV (ventes, rapport, stock, dettes clients) */
(function () {
  var enCours = false;
  var PERIODES = { j: "le jour", s: "les 7 derniers jours", m: "les 30 derniers jours" };
  var METH = { especes: "Espèces", mobile_money: "Mobile Money", carte: "Carte", virement: "Virement" };

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function jour(d) { return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear(); }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function heure(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function nombre(v) { return String(Math.round((+v || 0) * 100) / 100).replace(".", ","); }
  function cell(v) {
    if (typeof v === "number") return nombre(v);
    var s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function slug() { return (ME.b || "commerce").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_"); }
  function periode() {
    var k = S.rp || "j", from = new Date(); from.setHours(0, 0, 0, 0);
    var to = new Date(from); to.setDate(to.getDate() + 1);
    from.setDate(from.getDate() - { j: 0, s: 6, m: 29 }[k]);
    var fin = new Date(to); fin.setDate(fin.getDate() - 1);
    return { k: k, from: from, to: to, debut: iso(from), fin: iso(fin), dj: jour(from), fj: jour(fin) };
  }
  function nomFichier(type, p) { return slug() + "_" + type + "_" + p.debut + (p.debut == p.fin ? "" : "_" + p.fin) + ".csv"; }

  async function pages(make) {
    var out = [], i = 0, pas = 1000;
    for (;;) {
      var r = await make(i, i + pas - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data);
      if (r.data.length < pas) return out;
      i += pas;
    }
  }
  async function parLots(ids, taille, make) {
    var out = [];
    for (var i = 0; i < ids.length; i += taille) {
      var r = await make(ids.slice(i, i + taille));
      if (r.error) throw r.error;
      out = out.concat(r.data);
    }
    return out;
  }

  async function csvVentes() {
    var p = periode();
    var ventes = await pages(function (a, b) {
      return SB.from("sales").select("*").gte("created_at", p.from.toISOString()).lt("created_at", p.to.toISOString())
        .order("created_at").range(a, b);
    });
    var ids = ventes.map(function (v) { return v.id; });
    var items = await parLots(ids, 50, function (lot) {
      return SB.from("sale_items").select("sale_id,product_id,quantity,unit_price,unit_cost").in("sale_id", lot);
    });
    var pays = await parLots(ids, 50, function (lot) {
      return SB.from("payments").select("sale_id,method").in("sale_id", lot);
    });
    var prod = {}, cli = {}, parVente = {}, parPaiement = {};
    S.prods.forEach(function (x) { prod[x.uid] = x; });
    S.cu.forEach(function (x) { cli[x.id] = x.n; });
    items.forEach(function (x) { (parVente[x.sale_id] = parVente[x.sale_id] || []).push(x); });
    pays.forEach(function (x) { (parPaiement[x.sale_id] = parPaiement[x.sale_id] || []).push(x.method); });
    var rows = [["Date", "Heure", "Réf. vente", "Client", "Mode de paiement", "Statut", "Motif d’annulation", "Produit", "Unité",
      "Quantité", "Prix unitaire", "Total ligne", "Coût unitaire", "Marge ligne", "Total vente", "Dont crédit"]];
    ventes.forEach(function (v) {
      var d = new Date(v.created_at), modes = [];
      (parPaiement[v.id] || []).forEach(function (m) { var l = METH[m] || m; if (modes.indexOf(l) < 0) modes.push(l); });
      if (+v.credit_amount > 0) modes.push("Crédit");
      var base = [jour(d), heure(d), String(v.id).slice(0, 8), cli[v.customer_id] || "", modes.join(" + "),
        v.status == "validee" ? "validée" : "annulée", v.cancel_reason || ""];
      var fin = [+v.total_amount, +v.credit_amount];
      var lignes = parVente[v.id] || [];
      if (!lignes.length) rows.push(base.concat(["", "", "", "", "", "", ""], fin));
      lignes.forEach(function (l) {
        var pr = prod[l.product_id], q = +l.quantity, pu = +l.unit_price, cu = +l.unit_cost;
        rows.push(base.concat([pr ? pr.n : "Produit archivé", pr ? pr.u : "", q, pu, Math.round(q * pu * 100) / 100,
          cu, Math.round(q * (pu - cu) * 100) / 100], fin));
      });
    });
    return { nom: nomFichier("ventes", p), lignes: rows };
  }

  async function csvRapport() {
    var p = periode();
    var r = await SB.rpc("financial_report", { p_from: p.from.toISOString(), p_to: p.to.toISOString() });
    if (r.error) throw r.error;
    var d = r.data, rows = [["Rapport", ME.b], ["Période", "du " + p.dj + " au " + p.fj], [], ["Indicateur", "Valeur (FCFA)"],
      ["Chiffre d’affaires", +d.chiffre_affaires], ["Encaissé sur ventes", +d.encaisse], ["Vendu à crédit", +d.vendu_a_credit],
      ["Marge brute", +d.marge_brute], ["Achats de marchandises", +d.achats || 0], ["Dépenses", +d.depenses], ["Résultat", +d.resultat],
      ["Trésorerie totale", +d.tresorerie], ["Créances clients", +d.creances_clients], ["Valeur du stock (prix d’achat)", +d.valeur_stock],
      ["Règlements de créances", +d.reglements_creances], ["Remboursements clients", +d.remboursements],
      ["Ventes annulées (nombre)", +d.ventes_annulees], ["Ventes annulées (montant)", +d.montant_annule],
      [], ["Quantités vendues"], ["Produit", "Quantité", "Unité"]];
    (d.top_produits || []).forEach(function (t) { rows.push([t.name, +t.quantite, t.unit]); });
    return { nom: nomFichier("rapport", p), lignes: rows };
  }

  function csvStock() {
    var rows = [["Produit", "Catégorie", "Fournisseur", "Unité", "Stock", "Seuil d’alerte", "Prix d’achat", "Prix de vente",
      "Valeur d’achat du stock", "Valeur de vente du stock", "À réapprovisionner"]], va = 0, vv = 0;
    S.prods.slice().sort(function (a, b) { return a.n.localeCompare(b.n, "fr"); }).forEach(function (x) {
      va += x.q * x.pa; vv += x.q * x.pv;
      rows.push([x.n, x.c, x.s, x.u, x.q, x.t, x.pa, x.pv, x.q * x.pa, x.q * x.pv, x.t > 0 && x.q <= x.t ? "Oui" : "Non"]);
    });
    rows.push(["Total", "", "", "", "", "", "", "", va, vv, ""]);
    return { nom: slug() + "_stock_" + iso(new Date()) + ".csv", lignes: rows };
  }

  function csvDettes() {
    var rows = [["Client", "Plafond de crédit", "Reste dû"]], tot = 0;
    S.cu.slice().sort(function (a, b) { return b.bal - a.bal; }).forEach(function (c) { tot += c.bal; rows.push([c.n, c.lim, c.bal]); });
    rows.push(["Total", "", tot]);
    return { nom: slug() + "_dettes_clients_" + iso(new Date()) + ".csv", lignes: rows };
  }

  function telecharger(nom, lignes) {
    var csv = "\uFEFF" + lignes.map(function (l) { return l.map(cell).join(";"); }).join("\r\n");
    var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
    a.href = url; a.download = nom; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }
  async function lancer(fabrique) {
    if (enCours) return;
    enCours = true;
    try {
      var f = await fabrique();
      telecharger(f.nom, f.lignes);
      S.msg = "✅ Fichier « " + f.nom + " » préparé : " + (f.lignes.length - 1) + " ligne(s).";
    } catch (e) { alert(fr(e)); }
    enCours = false;
    draw();
  }
  window.exporterVentes = function () { lancer(csvVentes); };
  window.exporterRapport = function () { lancer(csvRapport); };
  window.exporterStock = function () { lancer(async function () { return csvStock(); }); };
  window.exporterDettes = function () { lancer(async function () { return csvDettes(); }); };

  var avant = pRap3;
  pRap3 = function () {
    var h = avant();
    var b = 'class="btn" style="margin-bottom:8px"';
    return h + '<div class="card" style="margin-top:12px"><h2>Exporter en CSV</h2>'
      + '<p style="color:var(--muted)">Fichiers pour Excel ou Google Sheets. Ventes et rapport couvrent ' + PERIODES[S.rp || "j"] + ' (voir les onglets ci-dessus).</p>'
      + '<button ' + b + ' onclick="exporterVentes()">Ventes, détail par produit</button>'
      + '<button ' + b + ' onclick="exporterRapport()">Rapport de la période</button>'
      + '<button ' + b + ' onclick="exporterStock()">État du stock</button>'
      + '<button ' + b + ' onclick="exporterDettes()">Dettes des clients</button></div>';
  };
})();

/* Ventes : reçu à envoyer sur WhatsApp après chaque vente */
(function () {
  var MODES = { especes: "Espèces", mobile_money: "Mobile Money", credit: "À crédit" };

  function prix(p, u) {
    if (u == p.u) return p.pv;
    var c = (p.cv || []).find(function (x) { return x.n == u; });
    return c ? (c.p == null ? Math.round(p.pv * c.f * 100) / 100 : c.p) : p.pv;
  }
  function recu() {
    var d = new Date(), total = 0, lignes = [];
    S.cart.forEach(function (l) {
      var p = gp(l.id); if (!p) return;
      var t = Math.round(l.q * prix(p, l.u) * 100) / 100; total += t;
      lignes.push("- " + p.n + " : " + l.q + " " + l.u + " = " + f(t));
    });
    var cli = S.pm == "credit" ? S.cu[S.cust] : null;
    var txt = ["*" + ME.b + "*", "Reçu du " + d.toLocaleDateString("fr-FR") + " à " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })]
      .concat(lignes, ["Total : " + f(total), "Paiement : " + (MODES[S.pm] || S.pm) + (cli ? " (" + cli.n + ")" : ""), "Merci de votre visite !"]);
    return { total: total, texte: txt.join("\n") };
  }

  var avantV = valV;
  valV = function () {
    S.msg = "";
    S.attente = S.cart.length ? recu() : null;
    avantV();
  };
  window.recuFermer = function () { S.dernier = null; draw(); };

  var avantP = pVentes;
  pVentes = function () {
    if (S.attente && /Vente enregistrée/.test(S.msg || "") && !S.cart.length) { S.dernier = S.attente; S.attente = null; }
    var h = avantP();
    if (!S.dernier) return h;
    return '<div class="card" style="margin-bottom:12px;border:1px solid #2fb67c"><h2>Reçu de la dernière vente</h2>'
      + '<p style="color:var(--muted)">Total : ' + f(S.dernier.total) + '. Envoyez le reçu au client sur WhatsApp.</p>'
      + '<a class="btn" style="display:block;text-align:center;text-decoration:none;margin-bottom:8px" target="_blank" rel="noopener" href="https://wa.me/?text='
      + encodeURIComponent(S.dernier.texte) + '">Envoyer le reçu sur WhatsApp</a>'
      + '<button class="btn" style="width:100%" onclick="recuFermer()">Fermer</button></div>' + h;
  };
})();

/* Gestio237 : nom du produit, lien « Démarrer » dans le menu, confort sur ordinateur */
(function () {
  document.title = "Gestio237";
  var lg = document.querySelector("#login .logo");
  if (lg) lg.innerHTML = 'Gestio<b>237</b>';

  /* menu latéral : nom du produit et lien vers l’assistant de démarrage */
  var avantBuild = build;
  build = function () {
    avantBuild();
    var side = $("side"), logo = side.querySelector(".logo");
    if (logo) logo.innerHTML = 'Gestio<b style="color:var(--gold)">237</b>';
    if (ME.r != "caissier") {
      var sortie = side.querySelector('.nav[onclick="out()"]');
      if (sortie) sortie.insertAdjacentHTML("beforebegin", '<a class="nav" href="demarrer.html" style="text-decoration:none"><span class="i">🚀</span>Démarrer</a>');
    }
  };

  /* bandeau « Démarrer » : nouveau nom */
  var avantDash = dash2;
  dash2 = function () { return avantDash().replace("Démarrer avec GESTION PRO", "Démarrer avec Gestio237"); };

  /* paramètres : explication d’installation à la place du texte provisoire */
  var avantPar = pPar;
  pPar = function () {
    return avantPar()
      .replace("Application mobile (PWA)", "Installer l’application")
      .replace("L’installation sur l’écran d’accueil sera activée à l’étape de mise en ligne.",
        "Android (Chrome) : menu du navigateur, puis « Installer l’application ». iPhone (Safari) : Partager, puis « Sur l’écran d’accueil ».");
  };

  /* ordinateur : formulaires moins étirés, contours de focus, touche Entrée pour se connecter */
  var st = document.createElement("style");
  st.textContent = "@media (min-width:901px){"
    + ".card>label,.card>input,.card>select{max-width:560px}"
    + ".card>input,.card>select{display:block}"
    + ".card>.btn{max-width:360px}"
    + ".wrap{max-width:1320px}"
    + "button:focus-visible,input:focus-visible,select:focus-visible,a.nav:focus-visible{outline:3px solid var(--gold);outline-offset:2px}"
    + "}";
  document.head.appendChild(st);
  var zone = $("login");
  if (zone) zone.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submitAuth(); }
  });
})();
/* Hors connexion, étape 1 : l’application s’ouvre sans réseau (consultation) */
(function () {
  var CLE = "gestio237_hors_ligne";
  var PAGES = ["produits", "cats", "stocks", "ventes"];
  var invite = null;

  function lire() { try { return JSON.parse(localStorage.getItem(CLE) || "null"); } catch (e) { return null; } }
  function sessionLocale() {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (/^sb-.+-auth-token$/.test(k)) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) {} }
    }
    return null;
  }
  function uidLocal() { var s = sessionLocale(); return s && s.user ? s.user.id : null; }
  function date(t) { return new Date(t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }

  /* sauvegarde d’un instantané des données, à chaque affichage réussi en ligne */
  var minuteur = null;
  function sauver() {
    var main = $("main");
    if (S.off || !navigator.onLine || !ME.r || !main || main.classList.contains("hide")) return;
    var uid = uidLocal(); if (!uid) return;
    try {
      localStorage.setItem(CLE, JSON.stringify({ t: Date.now(), uid: uid, ME: ME, sub: S.sub, prods: S.prods, cats: S.cats, sup: S.sup,
        cu: S.cu, sl: S.sl, mv: S.mv, set: S.set, inv: S.inv, invId: S.invId }));
    } catch (e) {}
  }
  var avantDraw = draw;
  draw = function () { avantDraw(); clearTimeout(minuteur); minuteur = setTimeout(sauver, 1500); };

  /* bandeau d’état */
  var bandeau = document.createElement("div");
  bandeau.id = "hl"; bandeau.className = "demo hide";
  bandeau.style.cssText = "background:#FFE9C7;color:#7A4B00;border-color:#E8C27A";
  if ($("sb")) $("sb").insertAdjacentElement("afterend", bandeau);
  function bandeauMaj() {
    var c = lire(), hors = S.off || !navigator.onLine;
    bandeau.classList.toggle("hide", !hors);
    bandeau.textContent = S.off
      ? "📡 Hors connexion : données du " + (c ? date(c.t) : "dernier affichage") + ". Reconnexion automatique au retour du réseau."
      : "📡 Hors connexion : les opérations nécessitent le réseau.";
  }

  /* entrée sans réseau, à partir du dernier instantané */
  function entrerHorsLigne(c) {
    S.off = true;
    ME = c.ME; S.sub = c.sub; S.prods = c.prods || []; S.cats = c.cats || []; S.sup = c.sup || []; S.cu = c.cu || [];
    S.sl = c.sl || []; S.mv = c.mv || []; S.set = c.set || S.set; S.inv = c.inv || null; S.invId = c.invId || null; S.cart = []; S.msg = "";
    $("u_n").textContent = ME.n; $("u_r").textContent = ROLES[ME.r] || ME.r;
    $("u_i").textContent = ME.n.split(" ").map(function (x) { return x[0] || ""; }).join("").slice(0, 2).toUpperCase();
    subBanner(); showApp(); bandeauMaj();
  }
  function peutEntrer() { var c = lire(); return c && c.uid && c.uid === uidLocal() ? c : null; }

  async function reconnecter() {
    var r = await SB.auth.getSession();
    if (!r.data.session) { out(); aerr("Reconnexion impossible : connectez-vous de nouveau."); return; }
    S.off = false; await enter(); bandeauMaj();
  }
  window.addEventListener("offline", bandeauMaj);
  window.addEventListener("online", function () { if (S.off) reconnecter(); else bandeauMaj(); });

  /* affichage des pages en mode sans réseau */
  var avantRender = render;
  render = function (k) {
    if (!S.off) return avantRender(k);
    var note = '<div class="card" style="margin-bottom:12px"><b>Hors connexion.</b> La validation des ventes sans réseau arrive à l’étape suivante.</div>';
    if (k == "ventes") return note + avantRender(k);
    if (PAGES.indexOf(k) >= 0) return avantRender(k);
    if (k == "dash") {
      var bas = S.prods.filter(function (p) { return p.t > 0 && p.q <= p.t; });
      var tot = S.sl.filter(function (s) { return s.st == "validée"; }).reduce(function (t, s) { return t + s.t; }, 0), c = lire();
      return '<div class="card" style="border:1px solid #c9a227"><h2>Hors connexion</h2><p style="color:var(--muted)">Dernières données : ' + (c ? date(c.t) : "—") + '.</p>'
        + '<div class="row"><span>Ventes de la journée (à cette heure-là)</span><b>' + f(tot) + '</b></div>'
        + '<div class="row"><span>Produits à réapprovisionner</span><b>' + bas.length + '</b></div>'
        + '<p style="color:var(--muted);margin:12px 0 0">Ouvrez Produits, Stocks ou Ventes. Les autres pages nécessitent le réseau.</p></div>';
    }
    return '<div class="card soon"><div class="big">📡</div><h2>Hors connexion</h2><p style="color:var(--muted)">Cette page nécessite le réseau.</p></div>';
  };

  /* pas de validation de vente sans réseau pour l’instant */
  var avantV = valV;
  valV = function () {
    if (S.off || !navigator.onLine) { alert("Hors connexion : l’enregistrement des ventes sans réseau arrive à l’étape suivante."); return; }
    avantV();
  };

  /* déconnexion : on efface l’instantané */
  var avantOut = out;
  out = function () { try { localStorage.removeItem(CLE); } catch (e) {} return avantOut(); };

  /* écran de connexion : bouton « Continuer hors connexion » */
  var bouton = document.createElement("button");
  bouton.className = "btn"; bouton.style.cssText = "background:var(--line);color:var(--text);display:none";
  bouton.textContent = "Continuer hors connexion";
  bouton.onclick = function () { var c = peutEntrer(); if (c) entrerHorsLigne(c); };
  if ($("go")) $("go").insertAdjacentElement("afterend", bouton);
  var avantAerr = aerr;
  aerr = function (t) { avantAerr(t); if (/Connexion impossible/.test(t || "") && peutEntrer()) bouton.style.display = "block"; };

  /* installation : bouton dans les Paramètres quand le navigateur le permet */
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); invite = e; });
  window.installer = function () { if (invite) { invite.prompt(); invite = null; draw(); } };
  var avantPar = pPar;
  pPar = function () {
    return (invite ? '<div class="card" style="margin-bottom:12px"><h2>Installer sur cet appareil</h2><button class="btn" onclick="installer()">Installer l’application</button></div>' : "") + avantPar();
  };

  /* au chargement : sans réseau, on ouvre l’application avec le dernier instantané */
  if (!navigator.onLine) { var c0 = peutEntrer(); if (c0) entrerHorsLigne(c0); else bouton.style.display = "none"; }
})();

/* Hors connexion, étape 1 : l’application s’ouvre sans réseau (consultation) */
(function () {
  var CLE = "gestio237_hors_ligne";
  var PAGES = ["produits", "cats", "stocks", "ventes"];
  var invite = null;

  function lire() { try { return JSON.parse(localStorage.getItem(CLE) || "null"); } catch (e) { return null; } }
  function sessionLocale() {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (/^sb-.+-auth-token$/.test(k)) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) {} }
    }
    return null;
  }
  function uidLocal() { var s = sessionLocale(); return s && s.user ? s.user.id : null; }
  function date(t) { return new Date(t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }

  /* sauvegarde d’un instantané des données, à chaque affichage réussi en ligne */
  var minuteur = null;
  function sauver() {
    var main = $("main");
    if (S.off || !navigator.onLine || !ME.r || !main || main.classList.contains("hide")) return;
    var uid = uidLocal(); if (!uid) return;
    try {
      localStorage.setItem(CLE, JSON.stringify({ t: Date.now(), uid: uid, ME: ME, sub: S.sub, prods: S.prods, cats: S.cats, sup: S.sup,
        cu: S.cu, sl: S.sl, mv: S.mv, set: S.set, inv: S.inv, invId: S.invId }));
    } catch (e) {}
  }
  var avantDraw = draw;
  draw = function () { avantDraw(); clearTimeout(minuteur); minuteur = setTimeout(sauver, 1500); };

  /* bandeau d’état */
  var bandeau = document.createElement("div");
  bandeau.id = "hl"; bandeau.className = "demo hide";
  bandeau.style.cssText = "background:#FFE9C7;color:#7A4B00;border-color:#E8C27A";
  if ($("sb")) $("sb").insertAdjacentElement("afterend", bandeau);
  function bandeauMaj() {
    var c = lire(), hors = S.off || !navigator.onLine;
    bandeau.classList.toggle("hide", !hors);
    bandeau.textContent = S.off
      ? "📡 Hors connexion : données du " + (c ? date(c.t) : "dernier affichage") + ". Reconnexion automatique au retour du réseau."
      : "📡 Hors connexion : les opérations nécessitent le réseau.";
  }

  /* entrée sans réseau, à partir du dernier instantané */
  function entrerHorsLigne(c) {
    S.off = true;
    ME = c.ME; S.sub = c.sub; S.prods = c.prods || []; S.cats = c.cats || []; S.sup = c.sup || []; S.cu = c.cu || [];
    S.sl = c.sl || []; S.mv = c.mv || []; S.set = c.set || S.set; S.inv = c.inv || null; S.invId = c.invId || null; S.cart = []; S.msg = "";
    $("u_n").textContent = ME.n; $("u_r").textContent = ROLES[ME.r] || ME.r;
    $("u_i").textContent = ME.n.split(" ").map(function (x) { return x[0] || ""; }).join("").slice(0, 2).toUpperCase();
    subBanner(); showApp(); bandeauMaj();
  }
  function peutEntrer() { var c = lire(); return c && c.uid && c.uid === uidLocal() ? c : null; }

  async function reconnecter() {
    var r = await SB.auth.getSession();
    if (!r.data.session) { out(); aerr("Reconnexion impossible : connectez-vous de nouveau."); return; }
    S.off = false; await enter(); bandeauMaj();
  }
  window.addEventListener("offline", bandeauMaj);
  window.addEventListener("online", function () { if (S.off) reconnecter(); else bandeauMaj(); });

  /* affichage des pages en mode sans réseau */
  var avantRender = render;
  render = function (k) {
    if (!S.off) return avantRender(k);
    var note = '<div class="card" style="margin-bottom:12px"><b>Hors connexion.</b> La validation des ventes sans réseau arrive à l’étape suivante.</div>';
    if (k == "ventes") return note + avantRender(k);
    if (PAGES.indexOf(k) >= 0) return avantRender(k);
    if (k == "dash") {
      var bas = S.prods.filter(function (p) { return p.t > 0 && p.q <= p.t; });
      var tot = S.sl.filter(function (s) { return s.st == "validée"; }).reduce(function (t, s) { return t + s.t; }, 0), c = lire();
      return '<div class="card" style="border:1px solid #c9a227"><h2>Hors connexion</h2><p style="color:var(--muted)">Dernières données : ' + (c ? date(c.t) : "—") + '.</p>'
        + '<div class="row"><span>Ventes de la journée (à cette heure-là)</span><b>' + f(tot) + '</b></div>'
        + '<div class="row"><span>Produits à réapprovisionner</span><b>' + bas.length + '</b></div>'
        + '<p style="color:var(--muted);margin:12px 0 0">Ouvrez Produits, Stocks ou Ventes. Les autres pages nécessitent le réseau.</p></div>';
    }
    return '<div class="card soon"><div class="big">📡</div><h2>Hors connexion</h2><p style="color:var(--muted)">Cette page nécessite le réseau.</p></div>';
  };

  /* pas de validation de vente sans réseau pour l’instant */
  var avantV = valV;
  valV = function () {
    if (S.off || !navigator.onLine) { alert("Hors connexion : l’enregistrement des ventes sans réseau arrive à l’étape suivante."); return; }
    avantV();
  };

  /* déconnexion : on efface l’instantané */
  var avantOut = out;
  out = function () { try { localStorage.removeItem(CLE); } catch (e) {} return avantOut(); };

  /* écran de connexion : bouton « Continuer hors connexion » */
  var bouton = document.createElement("button");
  bouton.className = "btn"; bouton.style.cssText = "background:var(--line);color:var(--text);display:none";
  bouton.textContent = "Continuer hors connexion";
  bouton.onclick = function () { var c = peutEntrer(); if (c) entrerHorsLigne(c); };
  if ($("go")) $("go").insertAdjacentElement("afterend", bouton);
  var avantAerr = aerr;
  aerr = function (t) { avantAerr(t); if (/Connexion impossible/.test(t || "") && peutEntrer()) bouton.style.display = "block"; };

  /* installation : bouton dans les Paramètres quand le navigateur le permet */
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); invite = e; });
  window.installer = function () { if (invite) { invite.prompt(); invite = null; draw(); } };
  var avantPar = pPar;
  pPar = function () {
    return (invite ? '<div class="card" style="margin-bottom:12px"><h2>Installer sur cet appareil</h2><button class="btn" onclick="installer()">Installer l’application</button></div>' : "") + avantPar();
  };

  /* au chargement : sans réseau, on ouvre l’application avec le dernier instantané */
  if (!navigator.onLine) { var c0 = peutEntrer(); if (c0) entrerHorsLigne(c0); else bouton.style.display = "none"; }
})();
