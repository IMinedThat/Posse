CREATE TABLE retired_profiles (
 conversation text NOT NULL REFERENCES conversations,
 generation integer NOT NULL,
 PRIMARY KEY (conversation, generation)
);
