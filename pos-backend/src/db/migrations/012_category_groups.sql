-- 012_category_groups.sql
-- Category groups: a way to bundle several categories (brands) of one kind of product.
--   Categories : Meezan Oil, Dalda Oil, Sufi Oil     ->  Group: Oils
--   Categories : Super Kernel, Guard Rice            ->  Group: Rice
-- A category belongs to at most ONE group (or none). Groups are only for browsing and
-- filtering: no stock, price or report number is changed by this migration.

CREATE TABLE category_groups (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  sync_seq   BIGINT NOT NULL DEFAULT nextval('sync_seq_gen')
);
CREATE UNIQUE INDEX uq_category_groups_name ON category_groups (lower(name)) WHERE deleted_at IS NULL;

ALTER TABLE categories ADD COLUMN group_id UUID REFERENCES category_groups(id);
CREATE INDEX idx_categories_group ON categories (group_id);

-- Same sync / no-hard-delete behaviour as every other synced table (see 001, section 9a).
CREATE TRIGGER trg_touch BEFORE INSERT OR UPDATE ON category_groups
  FOR EACH ROW EXECUTE FUNCTION trg_touch();
CREATE TRIGGER trg_no_hard_delete BEFORE DELETE ON category_groups
  FOR EACH ROW EXECUTE FUNCTION trg_no_hard_delete();
CREATE INDEX idx_category_groups_sync ON category_groups (sync_seq);
