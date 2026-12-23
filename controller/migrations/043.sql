-- A voice call keeps its own words and jobs. Its row in side_threads already
-- keeps those jobs out of the chat, its history, search and unread marks.
CREATE TABLE calls(
 id uuid PRIMARY KEY,
 conversation text NOT NULL,
 started timestamptz NOT NULL DEFAULT now(),
 seen timestamptz NOT NULL DEFAULT now(),
 ended timestamptz,
 title text NOT NULL DEFAULT '',
 -- Something read back to the person that waits for a yes.
 asking jsonb,
 -- The note left in the chat after the call.
 card uuid REFERENCES runs ON DELETE CASCADE,
 FOREIGN KEY(conversation,id) REFERENCES side_threads(conversation,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_call ON calls((true)) WHERE ended IS NULL;
CREATE INDEX call_history ON calls(conversation,started);
CREATE TABLE call_jobs(
 id uuid PRIMARY KEY,
 call uuid NOT NULL REFERENCES calls ON DELETE CASCADE,
 prompt text NOT NULL,
 label text NOT NULL,
 state text NOT NULL CHECK(state IN ('approval','after','waiting','working','done','failed','cancelled')),
 posted boolean NOT NULL DEFAULT false,
 told boolean NOT NULL DEFAULT false,
 generation integer NOT NULL,
 revision integer NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX open_call_jobs ON call_jobs(call) WHERE state IN ('waiting','working');
CREATE TABLE call_lines(
 seq bigserial PRIMARY KEY,
 call uuid NOT NULL REFERENCES calls ON DELETE CASCADE,
 speaker text NOT NULL CHECK(speaker IN ('person','bot')),
 value text NOT NULL,
 -- Whether anything came of it: an answer, a job, a reminder.
 handled boolean NOT NULL DEFAULT true,
 said timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX call_words ON call_lines(call,seq);
