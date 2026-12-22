ALTER TABLE bots DROP CONSTRAINT bots_avatar_check;
ALTER TABLE bots ADD CONSTRAINT bots_avatar_check CHECK (avatar IN (0,1,2,6,7,8,9,10,11,12));

-- Retry filesystem cleanup on restart if interrupted after committing deletion.
CREATE TABLE retired_bots (id uuid PRIMARY KEY, generation integer NOT NULL);
