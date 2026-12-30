-- Rollback for 010_query_indexes.sql
DROP INDEX IF EXISTS ix_approval_events_org_document_created;
DROP INDEX IF EXISTS ix_audit_logs_org_created;
DROP INDEX IF EXISTS ix_messages_org_conversation_created;
