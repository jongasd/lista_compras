// server.js — backend em tempo real para duas (ou mais) máquinas. Sem dependências.
// Uso: node server.js   (porta padrão 3000; PORT=8080 node server.js)
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
// URL(s) do front permitidas, separadas por vírgula. Ex.: ALLOWED_ORIGIN=https://minha-lista.exemplo.com
// Sem a variável, aceita qualquer origem ("*").
const ALLOWED = (process.env.ALLOWED_ORIGIN || "*")
  .split(",")
  .map((s) => s.trim());
// Em hosts com disco efêmero, aponte para um volume persistente: DATA_FILE=/data/items.json
const DB = process.env.DATA_FILE || path.join(__dirname, "items.json");
const STATIC = {
  "/": "index.html",
  "/index.html": "index.html",
  "/style.css": "style.css",
  "/app.js": "app.js",
  "/api.js": "api.js",
};
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

let items = [];
try {
  items = JSON.parse(fs.readFileSync(DB, "utf8"));
} catch (e) {}
const clients = new Set();

function persist() {
  fs.writeFile(DB, JSON.stringify(items), () => {});
  const msg = "data: " + JSON.stringify(items) + "\n\n";
  clients.forEach((res) => res.write(msg));
}
function body(req) {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(s || "{}"));
      } catch (e) {
        resolve({});
      }
    });
  });
}
function cors(req, res) {
  const origin = req.headers.origin;
  const allow = ALLOWED.includes("*")
    ? "*"
    : ALLOWED.includes(origin)
      ? origin
      : ALLOWED[0];
  res.setHeader("Access-Control-Allow-Origin", allow);
  if (allow !== "*") res.setHeader("Vary", "Origin");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET,POST,PATCH,DELETE,OPTIONS",
  );
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function send(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}
function pick(o) {
  const r = {};
  if (o.name !== undefined) r.name = String(o.name).slice(0, 200);
  if (o.qty !== undefined) r.qty = Number(o.qty) || 0;
  if (o.price !== undefined) r.price = Number(o.price) || 0;
  if (o.done !== undefined) r.done = !!o.done;
  if (o.ts !== undefined) r.ts = Number(o.ts) || Date.now();
  return r;
}

http
  .createServer(async (req, res) => {
    const url = req.url.split("?")[0];
    cors(req, res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    if (url === "/health") return send(res, 200, { ok: true });

    if (url === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write("data: " + JSON.stringify(items) + "\n\n");
      clients.add(res);
      const ka = setInterval(() => res.write(": ping\n\n"), 25000);
      req.on("close", () => {
        clearInterval(ka);
        clients.delete(res);
      });
      return;
    }
    if (url === "/api/items" && req.method === "GET")
      return send(res, 200, items);
    if (url === "/api/items" && req.method === "POST") {
      const o = pick(await body(req));
      const item = Object.assign(
        { name: "", qty: 1, price: 0, done: false, ts: Date.now() },
        o,
        {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        },
      );
      items.push(item);
      persist();
      return send(res, 200, item);
    }
    if (url === "/api/items/delete" && req.method === "POST") {
      const ids = (await body(req)).ids || [];
      items = items.filter((i) => ids.indexOf(i.id) < 0);
      persist();
      return send(res, 200, { ok: true });
    }
    const m = url.match(/^\/api\/items\/([^/]+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (req.method === "PATCH") {
        const patch = pick(await body(req));
        items = items.map((i) => (i.id === id ? Object.assign(i, patch) : i));
        persist();
        return send(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        items = items.filter((i) => i.id !== id);
        persist();
        return send(res, 200, { ok: true });
      }
    }
    if (STATIC[url]) {
      const f = STATIC[url];
      return fs.readFile(path.join(__dirname, f), (err, data) => {
        if (err) return send(res, 404, { error: "not found" });
        res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] });
        res.end(data);
      });
    }
    send(res, 404, { error: "not found" });
  })
  .listen(PORT, "0.0.0.0", () =>
    console.log("API da lista de compras na porta " + PORT),
  );
