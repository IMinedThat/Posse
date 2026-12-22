ALTER TABLE skill_versions ADD COLUMN origin text NOT NULL DEFAULT 'Personal'
  CHECK (origin IN ('Personal','Imported','Shared copy')),
  ADD COLUMN source_version integer CHECK (source_version > 0);
-- A recipient gets an independent ID. One version-one row prevents duplicates
-- even after the recipient edits the copy.
ALTER TABLE skill_versions ADD COLUMN copied_from uuid;
CREATE UNIQUE INDEX one_task_copy ON skill_versions(conversation,copied_from)
 WHERE copied_from IS NOT NULL;
