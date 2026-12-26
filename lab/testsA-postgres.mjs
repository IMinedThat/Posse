import { createServer } from "node:net";
import EmbeddedPostgres from "embedded-postgres";

export async function callDatabase(connection, root) {
  const socket = createServer();
  await new Promise((ok) => socket.listen(0, "127.0.0.1", ok));
  connection.port = socket.address().port;
  await new Promise((ok) => socket.close(ok));
  const database = new EmbeddedPostgres({
    ...connection,
    databaseDir: root + "/postgres",
    authMethod: "scram-sha-256",
    postgresFlags: ["-h", "127.0.0.1", "-k", ""],
    onLog: () => {},
    onError: console.error,
  });
  await database.initialise();
  await database.start();
  return database;
}
