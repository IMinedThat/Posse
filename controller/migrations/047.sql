-- A question a call couldn't answer by itself. Its answer is said aloud.
ALTER TABLE call_jobs ADD COLUMN aloud boolean NOT NULL DEFAULT false;
-- A plan costs nothing extra, so its bots may talk in a group. A key is billed
-- for every message, so it still may not.
ALTER TABLE runs DROP CONSTRAINT room_privacy,
 ADD CONSTRAINT room_privacy CHECK(round_id IS NULL OR (restricted AND auth IN ('none','chatgpt','claude') AND speaker IS NOT NULL));
