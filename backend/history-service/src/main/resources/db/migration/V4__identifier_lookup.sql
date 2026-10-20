-- Search projection only. Evidence remains in the immutable history revision.
CREATE TABLE history_identifier (
    sequence bigserial PRIMARY KEY,
    project_id text NOT NULL,
    source_id text NOT NULL,
    revision_id text NOT NULL REFERENCES history_record(revision_id),
    ordinal integer NOT NULL,
    namespace text NOT NULL,
    value text NOT NULL,
    field_path text NOT NULL,
    UNIQUE(revision_id, ordinal)
);
CREATE INDEX identifier_source_page ON history_identifier(project_id, source_id, sequence);
-- Hash expressions bound index entry size; full text equality is checked as well.
CREATE INDEX identifier_exact ON history_identifier(project_id, source_id, md5(namespace), md5(value), sequence);
CREATE INDEX identifier_value ON history_identifier(project_id, source_id, md5(value), sequence);

CREATE FUNCTION index_history_identifiers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind IN ('STATE_SNAPSHOT', 'LOG_ENTRY') THEN
        INSERT INTO history_identifier(project_id,source_id,revision_id,ordinal,namespace,value,field_path)
        SELECT NEW.project_id,NEW.source_id,NEW.revision_id,i.ordinality::integer,
               i.item->>'namespace',i.item->>'value',coalesce(i.item->>'field_path','')
        FROM jsonb_array_elements(NEW.envelope->'identifiers') WITH ORDINALITY AS i(item,ordinality);
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER history_identifier_insert AFTER INSERT ON history_record
FOR EACH ROW EXECUTE FUNCTION index_history_identifiers();

INSERT INTO history_identifier(project_id,source_id,revision_id,ordinal,namespace,value,field_path)
SELECT h.project_id,h.source_id,h.revision_id,i.ordinality::integer,
       i.item->>'namespace',i.item->>'value',coalesce(i.item->>'field_path','')
FROM history_record h CROSS JOIN LATERAL
    jsonb_array_elements(h.envelope->'identifiers') WITH ORDINALITY AS i(item,ordinality)
WHERE h.kind IN ('STATE_SNAPSHOT','LOG_ENTRY');
