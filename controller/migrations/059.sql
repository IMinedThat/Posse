-- What the bot wrote, once the person changed an email on its card. A newer
-- version can then keep their changes. An older version of Posse ignores this.
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS written jsonb;
