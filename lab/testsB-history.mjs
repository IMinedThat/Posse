// Both performance runs use the same event ordering and question numbering.
export async function seedHistory(db, id, count, answer) {
  await db.query(
    `WITH made AS (
       INSERT INTO runs(id,conversation,prompt,status,seen_status,auth,model,created,changed)
       SELECT gen_random_uuid(),$1,'Question '||n,'done','done','none','qwen-0.5b',at,at
       FROM (SELECT n,now()-interval '9 days'+n*interval '20 minutes' AS at FROM generate_series(1,$2::int) n) s
       RETURNING id,prompt,created)
     INSERT INTO events(run,kind,value)
     SELECT id,kind,CASE kind WHEN 'user' THEN prompt WHEN 'text' THEN replace($3,'%n',split_part(prompt,' ',2)) ELSE 'completed' END
     FROM made CROSS JOIN (VALUES(1,'user'),(2,'text'),(3,'done')) k(o,kind) ORDER BY created,o`,
    [id, count, answer],
  );
}
