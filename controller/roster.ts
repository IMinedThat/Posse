import { isHello } from "./hello.ts";

// Each nonempty chunk contributes at least one character. If all text
// chunks are empty the reply is '', but no text at all means NULL.
const reply = `coalesce(
  (SELECT left(string_agg(left(value,120),'' ORDER BY seq),120)
   FROM (SELECT seq,value FROM events
         WHERE run=r.id AND kind='text' AND value<>''
         ORDER BY seq LIMIT 120) chunks),
  (SELECT '' FROM events WHERE run=r.id AND kind='text' LIMIT 1))`;

export const rosterQuery = `
  SELECT c.id,c.generation,b.identity_revision,b.name,b.color,b.role_label,
         c.private_display,c.lifecycle,s.featured,s.welcomed,s.folders,s.workspace_id,
         s.revision AS layout_revision,b.avatar,b.engine,b.category,b.auth,b.model,
         b.remote_model,b.auto_model,latest.created,latest.preview
  FROM conversations c JOIN bots b ON c.bot=b.id CROSS JOIN roster_settings s
  LEFT JOIN LATERAL (
    SELECT r.created,
           CASE WHEN ${isHello} THEN ${reply}
                WHEN r.restricted AND r.status<>'schedule' THEN 'Inbox message'
                ELSE coalesce(${reply},left(r.prompt,120)) END AS preview
    FROM runs r WHERE r.conversation=c.id AND r.round_id IS NULL AND r.side_id IS NULL
    ORDER BY r.created DESC,r.id DESC LIMIT 1
  ) latest ON true
  ORDER BY (s.featured=c.id) DESC,coalesce(c.placement,c.position),c.id`;
