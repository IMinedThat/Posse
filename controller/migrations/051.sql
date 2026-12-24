ALTER TABLE bots DROP CONSTRAINT bots_avatar_check;
ALTER TABLE bots ADD CONSTRAINT bots_avatar_check CHECK (avatar IN (0,1,2,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24));
