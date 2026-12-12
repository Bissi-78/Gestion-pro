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
      draw();
    } catch (e) { fail(e); }
  }

  /* Inscription : l’établissement est créé même après confirmation de l’e-mail */
  var oldEnter = enter;
  enter = async function () {
    var user = (await SB.auth.getUser()).data.user; if (!user) return;
    var p = await profile(user.id), m = user.user_metadata || {};
    if (!p.error && !p.data && m.p_name) {
      var q = await SB.rpc("register_business", { p_name: m.p_name, p_city: m.p_city, p_full_name: m.p_full_name });
      if (q.error && !/déjà rattaché/.test(q.error.message)) return aerr(fr(q.error));
    }
    await oldEnter();
    if (!(await SB.auth.getSession()).data.session) return;
    document.querySelector(".demo").textContent =
      "Catégories et Produits : données réelles. Ventes, stocks, caisse, clients : encore fictifs.";
    await loadCat();
  };

  submitAuth = async function () {
    var em = $("a_e").value.trim(), pw = $("a_p").value, b = $("go"); aerr("");
    if (!em || !pw) return aerr("E-mail et mot de passe obligatoires.");
    var d = { p_name: $("r_b").value.trim(), p_full_name: $("r_f").value.trim(), p_city: $("r_c").value.trim() };
    if (MODE && (pw.length < 6 || !d.p_name || !d.p_full_name))
      return aerr("Établissement, nom complet et mot de passe (6 caractères) obligatoires.");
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
        if (!p.error && !p.data) check(await SB.rpc("register_business", d));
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

  out = async function () { await SB.auth.signOut(); location.hash = ""; location.reload(); };

  /* Si une session était déjà ouverte avant le chargement de ce fichier */
  SB.auth.getSession().then(function (r) { if (r.data.session) enter(); });
})();
