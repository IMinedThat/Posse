-- What a bot may do with email, beyond waiting for Send. Without a row nothing
-- changes: it can draft to anyone, and every email waits for the person. No rule
-- sends anything. An older version of Posse ignores this table.
CREATE TABLE mail_rules (
 -- A new one after each edit, so an older window can't change what it hasn't seen.
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 -- The mailbox it is about. Only “off” is about the bot in every mailbox.
 account uuid,
 kind text NOT NULL CHECK (kind IN ('off','only','trusted','blocked')),
 address text,
 created timestamptz NOT NULL DEFAULT now(),
 CHECK ((kind='off') = (account IS NULL)),
 CHECK ((kind IN ('trusted','blocked')) = (address IS NOT NULL)),
 -- An address is trusted or blocked, never both.
 UNIQUE NULLS NOT DISTINCT (conversation,account,address)
);
