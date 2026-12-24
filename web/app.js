/* app.js — somente interface. Dados vêm e vão por ShoppingAPI (api.js). */
(function () {
  "use strict";
  var items = [],
    history = [],
    state = { shared: false, localCount: 0 };
  var editId = null,
    armed = false;

  var $ = function (id) {
    return document.getElementById(id);
  };
  var brl = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  var qtyFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

  function num(v) {
    v = String(v).trim().replace(/\s/g, "").replace(/^R\$/, "");
    if (v.indexOf(",") > -1) v = v.replace(/\./g, "").replace(",", ".");
    var n = parseFloat(v);
    return isFinite(n) ? n : NaN;
  }
  function sub(i) {
    return i.qty * i.price;
  }

  /* ---------- renderização ---------- */
  function row(i) {
    var li = document.createElement("li");
    if (i.done) li.className = "done";

    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!i.done;
    cb.setAttribute("aria-label", "Marcar “" + i.name + "” como comprado");
    cb.onchange = function () {
      ShoppingAPI.update(i.id, { done: cb.checked });
    };

    var mid = document.createElement("div");
    var n = document.createElement("div");
    n.className = "name";
    n.textContent = i.name;
    var d = document.createElement("div");
    d.className = "detail";
    d.textContent = qtyFmt.format(i.qty) + " × " + brl.format(i.price);
    mid.appendChild(n);
    mid.appendChild(d);

    var sb = document.createElement("div");
    sb.className = "sub";
    sb.textContent = brl.format(sub(i));

    var a = document.createElement("div");
    a.className = "acts";
    var e = document.createElement("button");
    e.type = "button";
    e.textContent = "Editar";
    e.onclick = function () {
      startEdit(i);
    };
    var x = document.createElement("button");
    x.type = "button";
    x.className = "del";
    x.textContent = "Excluir";
    x.onclick = function () {
      if (editId === i.id) resetForm();
      ShoppingAPI.remove(i.id);
    };
    a.appendChild(e);
    a.appendChild(x);

    li.appendChild(cb);
    li.appendChild(mid);
    li.appendChild(sb);
    li.appendChild(a);
    return li;
  }

  function fill(ul, list, msg) {
    ul.innerHTML = "";
    if (!list.length) {
      var p = document.createElement("li");
      p.className = "empty";
      p.textContent = msg;
      ul.appendChild(p);
      return;
    }
    list.forEach(function (i) {
      ul.appendChild(row(i));
    });
  }

  function render() {
    var todo = items.filter(function (i) {
      return !i.done;
    });
    var done = items.filter(function (i) {
      return i.done;
    });
    fill(
      $("todo"),
      todo,
      items.length
        ? "Tudo comprado."
        : "Sua lista está vazia. Adicione o primeiro produto acima.",
    );
    fill($("done"), done, "Nada marcado como comprado ainda.");

    var t = 0,
      b = 0;
    items.forEach(function (i) {
      var v = sub(i);
      t += v;
      if (i.done) b += v;
    });
    $("total").textContent = brl.format(t);
    $("bought").textContent = brl.format(b);
    $("left").textContent = brl.format(t - b);
    $("prog").style.width = (t > 0 ? Math.round((b / t) * 100) : 0) + "%";
    $("h-todo").textContent = "Não comprados (" + todo.length + ")";
    $("h-done").textContent = "Comprados (" + done.length + ")";

    var showImp = state.shared && state.localCount > 0;
    $("imp").hidden = !showImp;
    if (showImp)
      $("imptxt").textContent =
        "Há " + state.localCount + " item(ns) salvo(s) só neste aparelho.";
    $("note").hidden = !state.shared;
    renderHistory();
  }

  function renderHistory() {
    var list = $("historyList");
    list.innerHTML = "";
    if (!history.length) {
      var empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = "As compras arquivadas aparecerão aqui.";
      list.appendChild(empty);
      return;
    }

    var groups = [];
    history.forEach(function (item) {
      var date = new Date(item.purchasedAt);
      var key = isFinite(date.getTime())
        ? date.getFullYear() + "-" + date.getMonth() + "-" + date.getDate()
        : "unknown";
      var group = groups[groups.length - 1];
      if (!group || group.key !== key) {
        group = { key: key, date: date, items: [], total: 0 };
        groups.push(group);
      }
      group.items.push(item);
      group.total += item.qty * item.price;
    });

    groups.forEach(function (group) {
      var section = document.createElement("section");
      section.className = "history-day";
      var heading = document.createElement("div");
      heading.className = "history-heading";
      var dateLabel = document.createElement("h3");
      dateLabel.textContent = isFinite(group.date.getTime())
        ? group.date.toLocaleDateString("pt-BR", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })
        : "Data desconhecida";
      var total = document.createElement("strong");
      total.textContent = brl.format(group.total);
      heading.appendChild(dateLabel);
      heading.appendChild(total);
      section.appendChild(heading);

      var ul = document.createElement("ul");
      group.items.forEach(function (item) {
        var li = document.createElement("li");
        li.className = "history-row";
        var detail = document.createElement("div");
        var name = document.createElement("div");
        name.className = "name";
        name.textContent = item.name;
        var quantity = document.createElement("div");
        quantity.className = "detail";
        quantity.textContent =
          qtyFmt.format(item.qty) + " × " + brl.format(item.price);
        detail.appendChild(name);
        detail.appendChild(quantity);
        var subtotal = document.createElement("strong");
        subtotal.className = "history-subtotal";
        subtotal.textContent = brl.format(item.qty * item.price);
        li.appendChild(detail);
        li.appendChild(subtotal);
        ul.appendChild(li);
      });
      section.appendChild(ul);
      list.appendChild(section);
    });
  }

  function setStatus(s) {
    var m = $("mode");
    if (s === "live") {
      m.textContent = "Lista compartilhada";
      m.className = "mode live";
      $("err").textContent = "";
    } else if (s === "lost") {
      m.textContent = "Conexão perdida";
      m.className = "mode";
    } else if (s === "local") {
      m.textContent = "Só neste aparelho";
      m.className = "mode";
    }
  }

  /* ---------- formulário ---------- */
  function resetForm() {
    editId = null;
    $("f").reset();
    $("qty").value = "1";
    $("btn").textContent = "Adicionar";
    $("err").textContent = "";
  }
  function startEdit(i) {
    editId = i.id;
    $("name").value = i.name;
    $("qty").value = String(i.qty).replace(".", ",");
    $("price").value = i.price.toFixed(2).replace(".", ",");
    $("btn").textContent = "Salvar alterações";
    $("name").focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  $("f").onsubmit = function (ev) {
    ev.preventDefault();
    var name = $("name").value.trim(),
      q = num($("qty").value),
      p = num($("price").value);
    if (!name) {
      $("err").textContent = "Digite o nome do produto.";
      return;
    }
    if (!(q > 0)) {
      $("err").textContent = "Informe uma quantidade maior que zero.";
      return;
    }
    if (!(p >= 0)) {
      $("err").textContent = "Informe o preço unitário, por exemplo 12,90.";
      return;
    }
    $("err").textContent = "";
    if (editId) ShoppingAPI.update(editId, { name: name, qty: q, price: p });
    else ShoppingAPI.add({ name: name, qty: q, price: p, done: false });
    resetForm();
    $("name").focus();
  };

  $("clearDone").onclick = function () {
    ShoppingAPI.archiveDone(
      items.filter(function (i) {
        return i.done;
      }),
    );
  };
  $("clearAll").onclick = function () {
    var b = $("clearAll");
    if (!armed) {
      armed = true;
      b.textContent = "Toque de novo para limpar tudo";
      setTimeout(function () {
        armed = false;
        b.textContent = "Limpar lista";
      }, 3000);
      return;
    }
    armed = false;
    b.textContent = "Limpar lista";
    resetForm();
    var doneItems = items.filter(function (item) {
      return item.done;
    });
    var todoItems = items.filter(function (item) {
      return !item.done;
    });
    ShoppingAPI.archiveDone(doneItems).then(function () {
      ShoppingAPI.removeMany(todoItems);
    });
  };
  $("historyToggle").onclick = function () {
    var panel = $("historyPanel");
    panel.hidden = !panel.hidden;
    $("historyToggle").setAttribute("aria-expanded", String(!panel.hidden));
    $("historyToggle").textContent = panel.hidden
      ? "Ver histórico"
      : "Ocultar histórico";
  };
  $("impbtn").onclick = function () {
    ShoppingAPI.importLocal();
  };

  /* ---------- compartilhar como texto ---------- */
  function listText() {
    var t = 0,
      l = ["Lista de compras", ""];
    items.forEach(function (i) {
      t += sub(i);
      l.push(
        (i.done ? "✅ " : "⬜ ") +
          i.name +
          " — " +
          qtyFmt.format(i.qty) +
          " × " +
          brl.format(i.price) +
          " = " +
          brl.format(sub(i)),
      );
    });
    l.push("", "Total: " + brl.format(t));
    return l.join("\n");
  }
  function showBox(txt) {
    $("sharetxt").value = txt;
    $("box").hidden = false;
    $("sharetxt").focus();
    $("sharetxt").select();
  }
  $("share").onclick = function () {
    if (!items.length) {
      $("err").textContent = "Adicione itens antes de compartilhar.";
      return;
    }
    var txt = listText();
    if (navigator.share) {
      navigator
        .share({ title: "Lista de compras", text: txt })
        .catch(function (e) {
          if (!e || e.name !== "AbortError") showBox(txt);
        });
    } else showBox(txt);
  };
  $("copybtn").onclick = function () {
    var ta = $("sharetxt"),
      b = $("copybtn");
    ta.focus();
    ta.select();
    function done(good) {
      b.textContent = good ? "Copiado" : "Selecione o texto e copie";
      setTimeout(function () {
        b.textContent = "Copiar texto";
      }, 2000);
    }
    function legacy() {
      try {
        done(document.execCommand("copy"));
      } catch (e) {
        done(false);
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(function () {
        done(true);
      }, legacy);
    } else legacy();
  };
  $("closebox").onclick = function () {
    $("box").hidden = true;
  };

  /* ---------- início ---------- */
  ShoppingAPI.init({
    change: function (list, st, past) {
      items = list;
      state = st;
      history = past || [];
      render();
    },
    status: setStatus,
    error: function (msg) {
      $("err").textContent = msg;
    },
  });
})();
