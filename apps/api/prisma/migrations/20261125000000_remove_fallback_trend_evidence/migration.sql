-- Older scans copied whyNow onto extra candidates. Remove a link only when
-- its reason matches a recorded trend explanation and no scan with that
-- explanation explicitly cited the item's URL.
BEGIN TRANSACTION;

CREATE TEMP TABLE fallback_evidence AS
SELECT e.id, e.trendTopicId
FROM TrendEvidence e
JOIN TrendTopic t ON t.id = e.trendTopicId
JOIN CollectedItem i ON i.id = e.itemId
WHERE EXISTS (
  SELECT 1 FROM AiAnalysis a
  WHERE a.taskType = 'trend_discovery' AND a.topic = t.title
    AND a.reason = e.aiReason AND json_valid(a.rawJson)
    AND json_type(a.rawJson, '$.evidence') = 'array'
)
AND NOT EXISTS (
  SELECT 1 FROM AiAnalysis a,
    json_each(CASE WHEN json_valid(a.rawJson) THEN a.rawJson END, '$.evidence') citation
  WHERE a.taskType = 'trend_discovery' AND a.reason = e.aiReason
    AND CASE WHEN citation.type = 'object'
      THEN json_extract(citation.value, '$.itemUrl') END = i.url
);

DELETE FROM TrendEvidence WHERE id IN (SELECT id FROM fallback_evidence);
UPDATE TrendTopic SET evidenceCount = (
  SELECT COUNT(*) FROM TrendEvidence e WHERE e.trendTopicId = TrendTopic.id
) WHERE id IN (SELECT trendTopicId FROM fallback_evidence);

DROP TABLE fallback_evidence;
COMMIT;
