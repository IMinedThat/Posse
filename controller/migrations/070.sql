-- What a person decides about one paired device, and when it was last here.
ALTER TABLE devices
 ADD COLUMN name text NOT NULL DEFAULT '' CHECK(length(name)<=60),
 ADD COLUMN kind text NOT NULL DEFAULT '' CHECK(length(kind)<=40),
 ADD COLUMN can_send boolean NOT NULL DEFAULT true,
 ADD COLUMN paired_at timestamptz,
 ADD COLUMN last_seen timestamptz;
