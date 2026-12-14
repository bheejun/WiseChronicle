CREATE TABLE resource_type (
  project_id text NOT NULL, id text NOT NULL, name text NOT NULL, fields jsonb NOT NULL,
  PRIMARY KEY(project_id,id)
);
CREATE UNIQUE INDEX resource_type_name ON resource_type(project_id,lower(name));

CREATE TABLE resource_object (
  project_id text NOT NULL, id text NOT NULL, type_id text NOT NULL, code text NOT NULL,
  name text NOT NULL, attributes jsonb NOT NULL, version bigint NOT NULL DEFAULT 1,
  PRIMARY KEY(project_id,id), UNIQUE(project_id,type_id,code),
  FOREIGN KEY(project_id,type_id) REFERENCES resource_type(project_id,id)
);
CREATE TABLE resource_relation (
  project_id text NOT NULL, id text NOT NULL, subject text NOT NULL, predicate text NOT NULL, target text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  PRIMARY KEY(project_id,id), CHECK(subject<>target),
  FOREIGN KEY(project_id,subject) REFERENCES resource_object(project_id,id),
  FOREIGN KEY(project_id,target) REFERENCES resource_object(project_id,id)
);
CREATE UNIQUE INDEX resource_active_edge ON resource_relation(project_id,subject,predicate,target) WHERE ended_at IS NULL;
CREATE INDEX resource_where_used ON resource_relation(project_id,target);

CREATE TABLE resource_link (
  sequence bigserial PRIMARY KEY, project_id text NOT NULL, id text NOT NULL, revision_id text NOT NULL,
  object_id text, label_id text REFERENCES label_definition(label_id), evidence jsonb NOT NULL,
  reason text NOT NULL, author jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK(status IN ('PROPOSED','APPROVED','REJECTED','WITHDRAWN')),
  version bigint NOT NULL DEFAULT 1, decision jsonb,
  CHECK(object_id IS NOT NULL OR label_id IS NOT NULL),
  UNIQUE(project_id,id), FOREIGN KEY(project_id,object_id) REFERENCES resource_object(project_id,id)
);
CREATE UNIQUE INDEX resource_live_link ON resource_link(project_id,revision_id,object_id,label_id)
  NULLS NOT DISTINCT WHERE status IN ('PROPOSED','APPROVED');
CREATE INDEX resource_review_queue ON resource_link(project_id,status,sequence);
CREATE INDEX resource_by_object ON resource_link(project_id,object_id,sequence);

CREATE TABLE resource_dataset (
  project_id text NOT NULL, id text NOT NULL, name text NOT NULL, version bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), publisher jsonb NOT NULL,
  row_count integer NOT NULL CHECK(row_count>0), checksum text NOT NULL, content text NOT NULL,
  PRIMARY KEY(project_id,id), UNIQUE(project_id,name,version)
);
CREATE TRIGGER resource_dataset_immutable BEFORE UPDATE OR DELETE ON resource_dataset
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_event();
CREATE TRIGGER resource_type_immutable BEFORE UPDATE OR DELETE ON resource_type
FOR EACH ROW EXECUTE FUNCTION immutable_mapping_event();
