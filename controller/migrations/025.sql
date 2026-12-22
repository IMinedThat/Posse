ALTER TABLE knowledge ADD COLUMN archived boolean NOT NULL DEFAULT false,
 ADD COLUMN expires timestamptz;
