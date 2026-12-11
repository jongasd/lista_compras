/*
 * api.js — toda a camada de dados da lista de compras.
 * A interface (app.js) nunca toca em banco, rede ou localStorage:
 * ela só chama ShoppingAPI.* e recebe a lista pronta em onChange.
 *
 * Backends, escolhidos automaticamente nesta ordem:
 *  1. "claude" — banco em tempo real do runtime de artefatos (window.claude.use("db"))
 *  2. "http"   — server.js (REST + Server-Sent Events) hospedado em outra URL,
 *                definida em config.js (API_URL)
 *  3. "local"  — localStorage, só neste aparelho (fallback)
 */
(function (global) {
  "use strict";

  var LOCAL_KEY = "lista-compras-v1";
  var BASE = String(
    (global.APP_CONFIG && global.APP_CONFIG.API_URL) || "",
  ).replace(/\/+$/, "");
  var items = []; // lista exibida (compartilhada ou local)
  var localItems = []; // itens salvos só neste aparelho
  var backend = "local";
  var col = null; // coleção do banco Claude
  var handlers = {
    change: function () {},
    status: function () {},
    error: function () {},
  };

  /* ---------- utilidades ---------- */
  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function sortItems(list) {
    return list.slice().sort(function (a, b) {
      return (a.ts || 0) - (b.ts || 0);
    });
  }
  function clean(o) {
    return {
      id: o.id,
      name: String(o.name || ""),
      qty: Number(o.qty) || 0,
      price: Number(o.price) || 0,
      done: !!o.done,
      ts: Number(o.ts) || 0,
    };
  }
  function isShared() {
    return backend !== "local";
  }
  function emit() {
    handlers.change(items, {
      shared: isShared(),
      backend: backend,
      localCount: localItems.length,
    });
  }
  function fail(e) {
    var readOnly = e && e.code === "invalid_argument";
    handlers.error(
      readOnly
        ? "Você só pode ver esta lista. Peça acesso de colaborador para editar."
        : "Não foi possível salvar agora. Tente de novo.",
    );
    emit();
  }
  function guard(p) {
    return Promise.resolve(p).catch(fail);
  }

  /* ---------- armazenamento local ---------- */
  function loadLocal() {
    try {
      localItems = JSON.parse(localStorage.getItem(LOCAL_KEY)) || [];
    } catch (e) {
      localItems = [];
    }
  }
  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(localItems));
    } catch (e) {}
  }

  /* ---------- backend: banco do Claude ---------- */
  function connectClaude() {
    if (!(global.claude && global.claude.use)) return Promise.resolve(false);
    return global.claude
      .use("db")
      .then(function (db) {
        if (!db) return false;
        col = db.collection("items");
        col.onSnapshot(
          function (snap) {
            backend = "claude";
            items = sortItems(
              snap.docs.map(function (d) {
                var o = d.data() || {};
                o.id = d.id;
                return clean(o);
              }),
            );
            handlers.status("live");
            emit();
          },
          function () {
            handlers.status("lost");
          },
        );
        return true;
      })
      .catch(function () {
        return false;
      });
  }

  /* ---------- backend: servidor HTTP + SSE ---------- */
  function http(method, path, body) {
    return fetch(BASE + path, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    });
  }
  function connectHttp() {
    if (!global.EventSource || (!BASE && !/^https?:$/.test(location.protocol)))
      return Promise.resolve(false);
    return http("GET", "/api/items")
      .then(function (list) {
        if (!Array.isArray(list)) return false;
        backend = "http";
        items = sortItems(list.map(clean));
        var es = new EventSource(BASE + "/api/events");
        es.onmessage = function (ev) {
          try {
            items = sortItems(JSON.parse(ev.data).map(clean));
          } catch (e) {
            return;
          }
          handlers.status("live");
          emit();
        };
        es.onerror = function () {
          handlers.status("lost");
        }; // EventSource reconecta sozinho
        handlers.status("live");
        return true;
      })
      .catch(function () {
        return false;
      });
  }

  /* ---------- operações públicas ---------- */
  function add(o) {
    o = {
      name: o.name,
      qty: o.qty,
      price: o.price,
      done: !!o.done,
      ts: Date.now(),
    };
    if (backend === "claude") return guard(col.doc(newId()).set(o));
    if (backend === "http") return guard(http("POST", "/api/items", o));
    o.id = newId();
    localItems.push(o);
    items = localItems;
    saveLocal();
    emit();
    return Promise.resolve();
  }

  function update(id, patch) {
    if (backend === "claude") return guard(col.doc(id).update(patch));
    if (backend === "http")
      return guard(
        http("PATCH", "/api/items/" + encodeURIComponent(id), patch),
      );
    localItems.forEach(function (i) {
      if (i.id === id) Object.assign(i, patch);
    });
    saveLocal();
    emit();
    return Promise.resolve();
  }

  function remove(id) {
    if (backend === "claude") return guard(col.doc(id).delete());
    if (backend === "http")
      return guard(http("DELETE", "/api/items/" + encodeURIComponent(id)));
    localItems = localItems.filter(function (i) {
      return i.id !== id;
    });
    items = localItems;
    saveLocal();
    emit();
    return Promise.resolve();
  }

  function removeMany(list) {
    var ids = list.map(function (i) {
      return i.id;
    });
    if (backend === "local") {
      localItems = localItems.filter(function (i) {
        return ids.indexOf(i.id) < 0;
      });
      items = localItems;
      saveLocal();
      emit();
      return Promise.resolve();
    }
    if (backend === "http")
      return guard(http("POST", "/api/items/delete", { ids: ids }));
    var p = Promise.resolve();
    ids.forEach(function (id) {
      p = p.then(function () {
        return col.doc(id).delete();
      });
    });
    return guard(p);
  }

  /* Envia os itens salvos só neste aparelho para a lista compartilhada */
  function importLocal() {
    if (!isShared() || !localItems.length) return Promise.resolve();
    var list = localItems.slice();
    var p = Promise.resolve();
    list.forEach(function (i, k) {
      var o = {
        name: i.name,
        qty: i.qty,
        price: i.price,
        done: !!i.done,
        ts: Date.now() + k,
      };
      p = p.then(function () {
        return backend === "claude"
          ? col.doc(newId()).set(o)
          : http("POST", "/api/items", o);
      });
    });
    return guard(
      p.then(function () {
        localItems = [];
        saveLocal();
        emit();
      }),
    );
  }

  /* init: carrega o local, tenta Claude, depois HTTP, senão fica local */
  function init(h) {
    for (var k in h) if (h[k]) handlers[k] = h[k];
    loadLocal();
    items = localItems;
    emit();
    return connectClaude()
      .then(function (ok) {
        return ok || connectHttp();
      })
      .then(function () {
        emit();
        return backend;
      });
  }

  global.ShoppingAPI = {
    init: init,
    add: add,
    update: update,
    remove: remove,
    removeMany: removeMany,
    importLocal: importLocal,
    isShared: isShared,
  };
})(window);
