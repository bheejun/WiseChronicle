ALTER TABLE annotation ADD COLUMN created_by text NOT NULL DEFAULT 'local-api-principal';
CREATE FUNCTION immutable_annotation_author() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN RAISE EXCEPTION 'Annotation author is immutable'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER annotation_author_immutable BEFORE UPDATE ON annotation FOR EACH ROW EXECUTE FUNCTION immutable_annotation_author();
