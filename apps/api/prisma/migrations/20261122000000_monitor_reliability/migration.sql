BEGIN TRANSACTION;
ALTER TABLE Notification ADD COLUMN monitorId TEXT;
ALTER TABLE Notification ADD COLUMN batchEndsAt DATETIME;
ALTER TABLE Notification ADD COLUMN readAt DATETIME;
ALTER TABLE Notification ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE Notification ADD COLUMN nextAttemptAt DATETIME;
UPDATE Notification SET readAt = createdAt WHERE status = 'read';

-- Keep history, attaching one existing delivery per unambiguous monitor/item/channel.
WITH owners AS (
 SELECT n.id, n.relatedItemId, n.type, n.channel, MIN(m.id) AS owner, n.createdAt
 FROM Notification n JOIN MonitorKeyword m ON
   (n.type = 'keyword_hit' AND n.channel = 'in_app' AND substr(n.batchId, 1, length(m.id)+1) = m.id || '-')
   OR (n.type = 'risk_alert' AND n.title = 'Risk alert: ' || m.keyword
       AND EXISTS (SELECT 1 FROM AiAnalysis a WHERE a.keywordId = m.id AND a.itemId = n.relatedItemId))
 WHERE n.relatedItemId IS NOT NULL
 GROUP BY n.id HAVING COUNT(*) = 1
), ranked AS (
 SELECT *, row_number() OVER (PARTITION BY owner, relatedItemId, type, channel ORDER BY createdAt DESC, id DESC) AS rn FROM owners
)
UPDATE Notification SET monitorId = ranked.owner FROM ranked WHERE Notification.id = ranked.id AND rn = 1;
CREATE UNIQUE INDEX Notification_monitorId_relatedItemId_type_channel_key ON Notification(monitorId, relatedItemId, type, channel);
CREATE INDEX Notification_channel_status_nextAttemptAt_idx ON Notification(channel,status,nextAttemptAt);

CREATE TABLE AiUsage (
 id TEXT PRIMARY KEY NOT NULL, promptTokens INTEGER NOT NULL, completionTokens INTEGER NOT NULL,
 totalTokens INTEGER NOT NULL, createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO AiUsage SELECT id,promptTokens,completionTokens,totalTokens,createdAt FROM AiAnalysis;
CREATE INDEX AiUsage_createdAt_idx ON AiUsage(createdAt);

-- Resolve legacy display-name aliases only when there is one possible configured source.
CREATE TEMP TABLE source_alias AS
SELECT a.id AS alias, MIN(s.id) AS canonical FROM Source a JOIN Source s ON s.type = a.type AND s.id <> a.id
 AND (s.name = a.name OR (a.type = 'x' AND s.url = 'builtin:x-recent-search'))
 AND (s.url LIKE 'http://%' OR s.url LIKE 'https://%' OR s.url LIKE 'builtin:%')
WHERE a.url = a.name AND a.url NOT LIKE 'http://%' AND a.url NOT LIKE 'https://%' AND a.url NOT LIKE 'builtin:%' GROUP BY a.id HAVING COUNT(*) = 1;
UPDATE CollectedItem SET sourceId = source_alias.canonical FROM source_alias WHERE CollectedItem.sourceId = source_alias.alias;
DELETE FROM Source WHERE id IN (SELECT alias FROM source_alias);
DROP TABLE source_alias;
-- Preserve orphaned and ambiguous aliases for historical articles, but stop fetching them.
UPDATE Source SET enabled = false WHERE url = name AND url NOT LIKE 'http://%' AND url NOT LIKE 'https://%' AND url NOT LIKE 'builtin:%';
UPDATE TrendTopic SET evidenceCount = (SELECT count(*) FROM TrendEvidence e WHERE e.trendTopicId = TrendTopic.id);
COMMIT;
