\set ON_ERROR_STOP on
-- Run as wc_mapping after mapping-smoke.mjs. All intentional writes are rolled back.
BEGIN;
DO $$
DECLARE target text;
BEGIN
    SELECT mapping_id INTO target FROM mapping_link WHERE status='APPROVED' LIMIT 1;
    IF target IS NULL THEN RAISE EXCEPTION 'Run mapping-smoke.mjs first'; END IF;
    BEGIN
        UPDATE mapping_event SET envelope='{}'::jsonb WHERE mapping_id=target;
        RAISE EXCEPTION 'Journal guard did not fire';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Mapping decisions are append-only' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE mapping_link SET evidence='{}'::jsonb WHERE mapping_id=target;
        RAISE EXCEPTION 'Evidence guard did not fire';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Mapping evidence is immutable' THEN RAISE; END IF;
    END;
    BEGIN
        DELETE FROM mapping_link WHERE mapping_id=target;
        RAISE EXCEPTION 'Deletion guard did not fire';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Mapping proposals cannot be deleted' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO mapping_link(mapping_id,project_id,entity_id,db_key,log_key,status,version,evidence,reason,created_at,updated_at)
        SELECT gen_random_uuid()::text,project_id,'another-entity','another-db-key',log_key,'APPROVED',1,evidence,'test',now(),now()
        FROM mapping_link WHERE mapping_id=target;
        RAISE EXCEPTION 'Approved identifier uniqueness guard did not fire';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS immutable journal, immutable evidence, proposal retention, exclusive approved identifier';
END $$;
ROLLBACK;
