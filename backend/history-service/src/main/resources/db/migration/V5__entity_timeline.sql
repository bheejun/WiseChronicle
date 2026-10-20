ALTER TABLE read_snapshot ADD COLUMN query_hash text NOT NULL DEFAULT '';
ALTER TABLE history_identifier ADD COLUMN sort_time timestamptz;
ALTER TABLE history_identifier ADD COLUMN history_sequence bigint;
UPDATE history_identifier i SET sort_time=h.sort_time,history_sequence=h.sequence
FROM history_record h WHERE h.revision_id=i.revision_id;

CREATE OR REPLACE FUNCTION index_history_identifiers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind IN ('STATE_SNAPSHOT','TIME_MARKER','LOG_ENTRY') THEN
        INSERT INTO history_identifier(project_id,source_id,revision_id,ordinal,namespace,value,field_path,sort_time,history_sequence)
        SELECT NEW.project_id,NEW.source_id,NEW.revision_id,i.ordinality::integer,
               i.item->>'namespace',i.item->>'value',coalesce(i.item->>'field_path',''),NEW.sort_time,NEW.sequence
        FROM jsonb_array_elements(NEW.envelope->'identifiers') WITH ORDINALITY AS i(item,ordinality);
    END IF;
    RETURN NEW;
END $$;
INSERT INTO history_identifier(project_id,source_id,revision_id,ordinal,namespace,value,field_path,sort_time,history_sequence)
SELECT h.project_id,h.source_id,h.revision_id,i.ordinality::integer,
       i.item->>'namespace',i.item->>'value',coalesce(i.item->>'field_path',''),h.sort_time,h.sequence
FROM history_record h CROSS JOIN LATERAL jsonb_array_elements(h.envelope->'identifiers') WITH ORDINALITY AS i(item,ordinality)
WHERE h.kind='TIME_MARKER';
ALTER TABLE history_identifier ALTER COLUMN sort_time SET NOT NULL;
ALTER TABLE history_identifier ALTER COLUMN history_sequence SET NOT NULL;
CREATE INDEX identifier_timeline ON history_identifier(project_id,source_id,md5(namespace),md5(value),sort_time,history_sequence);
