-- 0010: the catalog master the product screens actually show.
--
-- The product form has always offered price channels, per-unit thresholds, availability
-- flags and a loyalty override, and every one of those lived only in a browser-side
-- collection — saved to nothing, gone on refresh. The baseline's `products` row could hold
-- a price and a reorder point, so the mock carried the rest as fields that had no table.
-- This migration gives each of those facts exactly one home, in the shape the form already
-- uses, so the screen can be pointed at the database without inventing a second vocabulary.
--
-- Money columns are numeric(14,2) like every other price in the schema. Quantities that
-- are counts of a unit are numeric(14,3), matching products.reorder_point.

-- products: the fields the form edits and the pickers filter on.
-- Defaults preserve the pre-migration reading: an absent flag means "on", an absent
-- loyalty mode means "default" — old rows behave exactly as the screens assumed.
ALTER TABLE products ADD COLUMN IF NOT EXISTS name_alt        text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS description     text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS saleable        boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN IF NOT EXISTS purchasable     boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN IF NOT EXISTS raw_material    boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS loyalty_mode    text NOT NULL DEFAULT 'default';
ALTER TABLE products ADD COLUMN IF NOT EXISTS loyalty_points  numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_loyalty_mode_check;
ALTER TABLE products ADD CONSTRAINT products_loyalty_mode_check
  CHECK (loyalty_mode IN ('default', 'fixed', 'none'));

-- A "fixed" override that earns zero is indistinguishable from "none", and a mis-keyed
-- mode is only caught here because nothing in application code is trusted to remember it.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_fixed_loyalty_needs_points;
ALTER TABLE products ADD CONSTRAINT products_fixed_loyalty_needs_points
  CHECK (loyalty_mode <> 'fixed' OR loyalty_points > 0);

-- Price channels: the chain's list master (RETAIL, WHOLESALE, VIP…). The code, not the id,
-- is what products and customers name: it is the stable human key that survives a rename
-- of the display name, and it is what already sits on sale history in the mock's model.
CREATE TABLE IF NOT EXISTS price_channels (
  id          uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  code        text NOT NULL,
  name        text NOT NULL,
  note        text,
  is_default  boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT price_channels_code_key UNIQUE (code),
  CONSTRAINT price_channels_status_check CHECK (status IN ('active', 'archived'))
);

-- "The shelf price" is one channel's definition, not every screen's guess. A second
-- default would give pricing.ts two answers to "what does an unassigned customer pay".
CREATE UNIQUE INDEX IF NOT EXISTS price_channels_one_default_idx
  ON price_channels ((1)) WHERE is_default AND status = 'active';

-- Per-product channel prices. Keyed by unit because the form prices a carton in the
-- wholesale list separately from a piece — a single-channel price column would collapse
-- those into one wrong number. `discount` is a percentage the shop typed; pricing.ts
-- applies it at quote time so the stored row is exactly what the form showed.
CREATE TABLE IF NOT EXISTS product_channel_prices (
  product_id   uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  channel_code text NOT NULL REFERENCES price_channels(code),
  unit_id      uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  price        numeric(14,2) NOT NULL CHECK (price >= 0),
  discount     numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount <= 100),
  PRIMARY KEY (product_id, channel_code, unit_id)
);

CREATE INDEX IF NOT EXISTS product_channel_prices_channel_idx
  ON product_channel_prices (channel_code);

-- Per-unit min/max/reorder-alert. Stored in the unit the shop types (unit_id names it),
-- which is why every comparison against on_hand converts with toBase first — the same
-- rule AGENTS.md states for reorder_point. A threshold with no unit is a number nobody
-- can defend at a stock review.
CREATE TABLE IF NOT EXISTS product_thresholds (
  product_id    uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_id       uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  min           numeric(14,3) NOT NULL DEFAULT 0 CHECK (min >= 0),
  max           numeric(14,3) CHECK (max IS NULL OR max >= min),
  reorder_alert numeric(14,3) CHECK (reorder_alert IS NULL OR reorder_alert >= 0),
  PRIMARY KEY (product_id, unit_id)
);

-- The shelf channel must exist before any product can be priced "at shelf". Seed RETAIL
-- as the default; on a live shop the first import renames it, and the unique-default
-- index keeps it the only one.
INSERT INTO price_channels (code, name, note, is_default)
VALUES ('RETAIL', 'Walk-in retail', 'The base sale price. Anyone without a channel pays this.', true)
ON CONFLICT (code) DO NOTHING;

-- Search already walks `products_name_trgm_idx` (baseline) and the barcode UNIQUE; sku
-- was the one partial-match path with nothing to use. The created_at key is the list's
-- keyset cursor, so page one at 650k rows must not sort.
CREATE INDEX IF NOT EXISTS products_sku_trgm_idx
  ON products USING gin (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_created_at_id_idx
  ON products (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS products_category_idx
  ON products (category_id);
CREATE INDEX IF NOT EXISTS products_brand_idx
  ON products (brand_id);
