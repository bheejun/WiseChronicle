-- Requires entity-smoke.mjs fixtures. Every attempted change is rolled back.
BEGIN;
DO $$
DECLARE target text;
BEGIN
    SELECT annotation_id INTO target FROM annotation WHERE status='ACTIVE' LIMIT 1;
    IF target IS NULL THEN RAISE EXCEPTION 'Run entity-smoke.mjs first'; END IF;
    BEGIN
        UPDATE annotation_event SET envelope='{}'::jsonb WHERE aggregate_id=target;
        RAISE EXCEPTION 'Journal guard failed';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Mapping decisions are append-only' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE annotation SET basis='{}'::jsonb WHERE annotation_id=target;
        RAISE EXCEPTION 'Basis guard failed';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Annotation basis is immutable' THEN RAISE; END IF;
    END;
    BEGIN
        DELETE FROM annotation WHERE annotation_id=target;
        RAISE EXCEPTION 'Delete guard failed';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Annotations cannot be deleted' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE label_definition SET name='unexpected' WHERE label_id=(SELECT label_id FROM annotation WHERE annotation_id=target);
        RAISE EXCEPTION 'Label guard failed';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Mapping decisions are append-only' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS annotation journal, immutable basis, no-delete, immutable label guards';
END $$;
ROLLBACK;
