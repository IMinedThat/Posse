CREATE TABLE recall_sources(
 run uuid REFERENCES runs ON DELETE CASCADE,
 fact uuid REFERENCES knowledge ON DELETE CASCADE,
 matches integer NOT NULL,
 PRIMARY KEY(run,fact)
);
ALTER TABLE runs ADD COLUMN selection text;
ALTER TABLE bots ADD COLUMN usage_alert numeric CHECK(usage_alert>0 AND usage_alert<=1000000);
