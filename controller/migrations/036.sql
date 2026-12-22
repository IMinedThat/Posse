ALTER TABLE routines ADD COLUMN mail_binding text;
ALTER TABLE inbox ADD COLUMN source_revision uuid;
CREATE TABLE routine_mail (
 routine uuid REFERENCES routines ON DELETE CASCADE,
 item uuid REFERENCES inbox ON DELETE CASCADE,
 PRIMARY KEY (routine,item)
);
