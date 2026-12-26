-- Why a reply ended without an answer. An older version ignores this.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS reason text;
