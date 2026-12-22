CREATE TABLE document_edits(
 upload uuid REFERENCES uploads ON DELETE CASCADE,
 version integer NOT NULL CHECK(version>0), body text NOT NULL,
 comment text NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(upload,version)
);
