CREATE INDEX mapping_entity_all ON mapping_link(project_id,entity_id,sequence);
CREATE TABLE label_definition(
    sequence bigserial PRIMARY KEY,label_id text NOT NULL UNIQUE,project_id text NOT NULL,
    name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),description text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX label_project_name ON label_definition(project_id,lower(name));
CREATE TABLE annotation(
    sequence bigserial PRIMARY KEY,annotation_id text NOT NULL UNIQUE,project_id text NOT NULL,entity_id text NOT NULL,
    label_id text NOT NULL REFERENCES label_definition(label_id),label_name text NOT NULL,
    status text NOT NULL CHECK(status IN ('ACTIVE','WITHDRAWN')),version bigint NOT NULL,
    reason text NOT NULL,basis jsonb NOT NULL,records jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX annotation_entity_page ON annotation(project_id,entity_id,sequence);
-- One effective label per entity/record. Partial overlaps cannot silently create duplicate labels.
CREATE TABLE annotation_record(
    annotation_id text NOT NULL REFERENCES annotation(annotation_id),project_id text NOT NULL,entity_id text NOT NULL,
    label_id text NOT NULL,revision_id text NOT NULL,active boolean NOT NULL,
    PRIMARY KEY(annotation_id,revision_id));
CREATE UNIQUE INDEX annotation_effective_label ON annotation_record(project_id,entity_id,revision_id,label_id) WHERE active;
CREATE TABLE annotation_event(
    event_id text PRIMARY KEY,project_id text NOT NULL,aggregate_id text NOT NULL,
    project_revision bigint NOT NULL,version bigint NOT NULL,envelope jsonb NOT NULL,
    UNIQUE(project_id,project_revision),UNIQUE(aggregate_id,version));
CREATE INDEX annotation_event_page ON annotation_event(project_id,aggregate_id,project_revision);
CREATE TABLE annotation_receipt(project_id text NOT NULL,command_id text NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,
    PRIMARY KEY(project_id,command_id));
CREATE TRIGGER annotation_event_immutable BEFORE UPDATE OR DELETE ON annotation_event
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_event();
CREATE TRIGGER label_definition_immutable BEFORE UPDATE OR DELETE ON label_definition
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_event();
CREATE FUNCTION immutable_annotation_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Annotations cannot be deleted'; END IF;
    IF ROW(NEW.annotation_id,NEW.project_id,NEW.entity_id,NEW.label_id,NEW.label_name,NEW.basis,NEW.records,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.annotation_id,OLD.project_id,OLD.entity_id,OLD.label_id,OLD.label_name,OLD.basis,OLD.records,OLD.created_at)
    THEN RAISE EXCEPTION 'Annotation basis is immutable'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER annotation_basis_immutable BEFORE UPDATE OR DELETE ON annotation
FOR EACH ROW EXECUTE FUNCTION immutable_annotation_basis();
