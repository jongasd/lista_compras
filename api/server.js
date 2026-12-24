// server.js — API REST e atualizações em tempo real da lista compartilhada.
// Uso: node server.js   (porta padrão 3000; PORT=8080 node server.js)
const http = require("http");
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env.local") });
const { Pool } = require("pg");

const PORT = process.env.PORT || 3000;
// URL(s) do front permitidas, separadas por vírgula. Ex.: ALLOWED_ORIGIN=https://minha-lista.exemplo.com
// Sem a variável, aceita qualquer origem ("*").
const ALLOWED ="https://listacomprasja-web.vercel.app"
// Configure DATABASE_URL para usar PostgreSQL; DATA_FILE é o fallback local.
const DB = process.env.DATA_FILE || path.join(__dirname, "items.json");
const HISTORY_MIGRATION = path.join(
  __dirname,
  "migrations",
  "001_purchase_history.sql",
);
const databaseUrl = (process.env.DATABASE_URL || "").replace(
  /([?&])sslmode=require(?=&|$)/,
  "$1sslmode=verify-full",
);
const pool = databaseUrl
  ? new Pool({ connectionString: databaseUrl })
  : null;
if (pool) {
  pool.on("error", (error) =>
    console.error("Erro inesperado na conexão com PostgreSQL:", error.message),
  );
}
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
let history = [];
try {
  const stored = JSON.parse(fs.readFileSync(DB, "utf8"));
  items = Array.isArray(stored) ? stored : stored.items || [];
  history = Array.isArray(stored.history) ? stored.history : [];
} catch (e) {}
const clients = new Set();
let writeQueue = Promise.resolve();

function persist(change) {
  const operation = writeQueue.then(async () => {
    const result = typeof change === "function" ? change(items) : change;
    const snapshot = result.items.map((item) => ({ ...item }));
    const archivedItems = result.archived || [];
    const nextHistory = history.concat(archivedItems);
    try {
      if (pool) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("DELETE FROM shopping_items");
          for (const item of snapshot) {
            await client.query(
              "INSERT INTO shopping_items (id, name, qty, price, done, ts) VALUES ($1, $2, $3, $4, $5, $6)",
              [item.id, item.name, item.qty, item.price, item.done, item.ts],
            );
          }
          for (const item of archivedItems || []) {
            await client.query(
              "INSERT INTO shopping_history (id, source_item_id, name, qty, price, purchased_at) VALUES ($1, $2, $3, $4, $5, $6)",
              [
                item.id,
                item.sourceItemId,
                item.name,
                item.qty,
                item.price,
                item.purchasedAt,
              ],
            );
          }
          await client.query("COMMIT");
        } catch (e) {
          await client.query("ROLLBACK");
          throw e;
        } finally {
          client.release();
        }
      } else {
        fs.mkdirSync(path.dirname(DB), { recursive: true });
        fs.writeFileSync(
          DB + ".tmp",
          JSON.stringify({ items: snapshot, history: nextHistory }),
        );
        fs.renameSync(DB + ".tmp", DB);
      }
    } catch (e) {
      console.error("Não foi possível persistir a lista:", e.message);
      return false;
    }
    items = snapshot;
    history = nextHistory;
    const msg = "data: " + JSON.stringify(snapshot) + "\n\n";
    clients.forEach((res) => res.write(msg));
    if (archivedItems.length) {
      const historyMessage =
        "event: history\ndata: " + JSON.stringify(history) + "\n\n";
      clients.forEach((res) => res.write(historyMessage));
    }
    return true;
  });
  writeQueue = operation.then(() => {}, () => {});
  return operation;
}
async function initializeStore() {
  if (!pool) return;
  await pool.query(fs.readFileSync(HISTORY_MIGRATION, "utf8"));
  await pool.query(
    "CREATE TABLE IF NOT EXISTS shopping_items (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', qty DOUBLE PRECISION NOT NULL DEFAULT 1, price DOUBLE PRECISION NOT NULL DEFAULT 0, done BOOLEAN NOT NULL DEFAULT false, ts BIGINT NOT NULL DEFAULT 0)",
  );
  const localItems = items;
  const localHistory = history;
  const result = await pool.query(
    "SELECT id, name, qty, price, done, ts FROM shopping_items ORDER BY ts ASC",
  );
  const storedHistory = await pool.query(
    "SELECT id, source_item_id, name, qty, price, purchased_at FROM shopping_history ORDER BY purchased_at DESC",
  );
  items = result.rows.length
    ? result.rows.map((item) => ({
      ...item,
      qty: Number(item.qty),
      price: Number(item.price),
      ts: Number(item.ts),
    }))
    : [];
  history = storedHistory.rows.map((item) => ({
    id: item.id,
    sourceItemId: item.source_item_id,
    name: item.name,
    qty: Number(item.qty),
    price: Number(item.price),
    purchasedAt: item.purchased_at,
  }));
  if ((!items.length && localItems.length) || (!history.length && localHistory.length)) {
    if (
      !(await persist({
        items: items.length ? items : localItems,
        archived: history.length ? [] : localHistory,
      }))
    ) {
      throw new Error("Não foi possível migrar os dados locais para PostgreSQL.");
    }
  }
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

const server = http.createServer(async (req, res) => {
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
      res.write("event: history\ndata: " + JSON.stringify(history) + "\n\n");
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
    if (url === "/api/history" && req.method === "GET")
      return send(res, 200, history);
    if (url === "/api/items" && req.method === "POST") {
      const o = pick(await body(req));
      const item = Object.assign(
        { name: "", qty: 1, price: 0, done: false, ts: Date.now() },
        o,
        {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        },
      );
      if (!(await persist((current) => ({ items: current.concat(item) }))))
        return send(res, 500, { error: "persistence_failed" });
      return send(res, 200, item);
    }
    if (url === "/api/items/archive" && req.method === "POST") {
      const ids = (await body(req)).ids || [];
      let archivedCount = 0;
      if (
        !(await persist((current) => {
          const archived = current
            .filter((item) => item.done && ids.includes(item.id))
            .map((item, index) => ({
              id:
                Date.now().toString(36) +
                Math.random().toString(36).slice(2, 8),
              sourceItemId: item.id,
              name: item.name,
              qty: item.qty,
              price: item.price,
              purchasedAt: new Date(Date.now() + index).toISOString(),
            }));
          const archivedIds = archived.map((item) => item.sourceItemId);
          archivedCount = archived.length;
          return {
            items: current.filter((item) => !archivedIds.includes(item.id)),
            archived: archived,
          };
        }))
      )
        return send(res, 500, { error: "persistence_failed" });
      return send(res, 200, { ok: true, archived: archivedCount });
    }
    if (url === "/api/items/delete" && req.method === "POST") {
      const ids = (await body(req)).ids || [];
      if (
        !(await persist((current) => ({
          items: current.filter((item) => !ids.includes(item.id)),
        })))
      )
        return send(res, 500, { error: "persistence_failed" });
      return send(res, 200, { ok: true });
    }
    const m = url.match(/^\/api\/items\/([^/]+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (req.method === "PATCH") {
        const patch = pick(await body(req));
        if (
          !(await persist((current) => ({
            items: current.map((item) =>
              item.id === id ? Object.assign({}, item, patch) : item,
            ),
          })))
        )
          return send(res, 500, { error: "persistence_failed" });
        return send(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        if (
          !(await persist((current) => ({
            items: current.filter((item) => item.id !== id),
          })))
        )
          return send(res, 500, { error: "persistence_failed" });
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
});

initializeStore()
  .then(() =>
    server.listen(PORT, "0.0.0.0", () =>
      console.log("API da lista de compras na porta " + PORT),
    ),
  )
  .catch((error) => {
    console.error("Falha ao inicializar armazenamento:", error.message);
    process.exit(1);
  });
