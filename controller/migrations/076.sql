-- Match the counts predicate even for an already seen coordinating run.
-- Both counts and the latest unread outcome join by conversation.
DROP INDEX task_attention;
CREATE INDEX task_attention ON runs(conversation)
 WHERE status IN ('coordinating','queued','running','writing','review')
    OR seen_status IS DISTINCT FROM status;
