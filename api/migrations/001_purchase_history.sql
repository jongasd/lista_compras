CREATE TABLE IF NOT EXISTS shopping_history (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty DOUBLE PRECISION NOT NULL,
  price DOUBLE PRECISION NOT NULL,
  purchased_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS shopping_history_purchased_at_idx
  ON shopping_history (purchased_at DESC);