// Fixed destination. Neither the device nor the workspace can choose a webhook.
export function validPush(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,180}\]$/.test(value)
  );
}
export async function alertPhone(token: string, review: boolean, send = fetch) {
  if (!validPush(token)) return "remove";
  const response = await send("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: {
      "content-type": "application/json",
      ...(process.env.PAI_EXPO_ACCESS_TOKEN
        ? { authorization: "Bearer " + process.env.PAI_EXPO_ACCESS_TOKEN }
        : {}),
    },
    body: JSON.stringify({
      to: token,
      title: "Posse",
      body: review ? "A request needs review." : "A reply is ready.",
      ttl: review ? 120 : 900,
    }),
  });
  if (!response.ok) return "failed";
  const { data } = await response.json();
  if (data?.details?.error === "DeviceNotRegistered") return "remove";
  return data?.status === "ok" ? "accepted" : "failed";
}

// Claim the latest eligible event before sending. A lost acknowledgement must not cause duplicates.
export async function deliverAlerts(
  pool: Pick<import("pg").Pool, "query">,
  send: typeof alertPhone,
) {
  const claimed = await pool.query(`WITH fresh AS (
 SELECT d.id,d.push_cursor,e.seq,e.kind FROM devices d JOIN conversations c ON c.id=d.conversation
 CROSS JOIN LATERAL (SELECT e.seq,e.kind FROM events e JOIN runs r ON r.id=e.run
 WHERE r.conversation=d.conversation AND e.seq>d.push_cursor::bigint AND NOT r.restricted AND left(r.prompt,1)<>'/'
 AND ((e.kind='done' AND r.status='done') OR (e.kind='fileReview' AND d.file_approval AND r.status='review' AND r.created>now()-interval '5 minutes'
 AND EXISTS(SELECT FROM file_requests f JOIN runs src ON src.id=f.source WHERE f.run=r.id AND NOT src.restricted AND left(src.prompt,1)<>'/')))
 ORDER BY e.seq DESC LIMIT 1) e
 WHERE d.paired AND d.expires>now() AND d.push_token IS NOT NULL AND c.lifecycle='active' LIMIT 20)
 UPDATE devices d SET push_cursor=f.seq::text FROM fresh f WHERE d.id=f.id AND d.push_cursor=f.push_cursor AND d.push_token IS NOT NULL
 RETURNING d.id,d.push_token,f.kind`);
  await Promise.allSettled(
    claimed.rows.map(async (d) => {
      const result = await send(d.push_token, d.kind === "fileReview");
      if (result === "remove")
        await pool.query(
          "UPDATE devices SET push_token=NULL WHERE id=$1 AND push_token=$2",
          [d.id, d.push_token],
        );
    }),
  );
}
