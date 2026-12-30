-- 010 Query indexes for the tables read per organization (audit 2026-12-30, SEC-12).
-- Additive and idempotent: indexes only, no data, column or constraint change. Row-level
-- security, policies and grants are untouched (an index never widens what a tenant can read).
-- Rollback: migrations/down/010_query_indexes.down.sql.

-- Conversation history: the messages of one conversation, read in chronological order.
CREATE INDEX IF NOT EXISTS ix_messages_org_conversation_created ON messages (organization_id, conversation_id, created_at);

-- Recent activity of an organization (administration screen), newest first.
CREATE INDEX IF NOT EXISTS ix_audit_logs_org_created ON audit_logs (organization_id, created_at DESC, id DESC);

-- Review history of one document.
CREATE INDEX IF NOT EXISTS ix_approval_events_org_document_created ON approval_events (organization_id, document_id, created_at);
