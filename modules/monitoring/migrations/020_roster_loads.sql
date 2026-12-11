-- Составы групп с даты (задание Иры 11.12, новые составы перед Модулем 2).
-- Загрузка действует для работ, дата которых не раньше from_date; более ранние работы
-- (Модуль 1, входное тестирование) остаются с прежними составами. Группы, которых нет в загрузке, не меняются.
-- Отменённая загрузка не действует; баллы, перенесённые при загрузке, при отмене возвращаются в прежнюю группу.

CREATE TABLE monitoring.roster_loads (
 id serial PRIMARY KEY,
 from_date date NOT NULL,
 groups_count integer NOT NULL DEFAULT 0,
 students_count integer NOT NULL DEFAULT 0,
 scores_moved integer NOT NULL DEFAULT 0,
 created_by integer NOT NULL,
 created_by_name text,
 created_at timestamptz NOT NULL DEFAULT now(),
 cancelled_by integer,
 cancelled_by_name text,
 cancelled_at timestamptz,
 CHECK ((cancelled_by IS NULL) = (cancelled_at IS NULL))
);

-- Группы, состав которых задан загрузкой.
CREATE TABLE monitoring.roster_load_groups (
 load_id integer NOT NULL REFERENCES monitoring.roster_loads(id) ON DELETE CASCADE,
 group_id integer NOT NULL,
 PRIMARY KEY (load_id, group_id)
);

-- Состав группы с даты загрузки.
CREATE TABLE monitoring.roster_load_members (
 load_id integer NOT NULL REFERENCES monitoring.roster_loads(id) ON DELETE CASCADE,
 group_id integer NOT NULL,
 student_id integer NOT NULL,
 PRIMARY KEY (load_id, group_id, student_id)
);
CREATE INDEX roster_load_members_group_idx ON monitoring.roster_load_members (group_id, load_id);

-- Полная копия составов всех текущих групп на момент загрузки: для сверки и отката.
CREATE TABLE monitoring.roster_load_snapshot (
 load_id integer NOT NULL REFERENCES monitoring.roster_loads(id) ON DELETE CASCADE,
 group_id integer NOT NULL,
 student_id integer NOT NULL,
 PRIMARY KEY (load_id, group_id, student_id)
);

-- Баллы, перенесённые вместе с учеником в новую группу.
CREATE TABLE monitoring.roster_load_score_moves (
 load_id integer NOT NULL REFERENCES monitoring.roster_loads(id) ON DELETE CASCADE,
 work_id integer NOT NULL,
 student_id integer NOT NULL,
 from_group integer NOT NULL,
 to_group integer NOT NULL,
 scores integer NOT NULL DEFAULT 0,
 moved_back_at timestamptz,
 PRIMARY KEY (load_id, work_id, student_id)
);

-- Пометка в истории баллов, например «перенесено при смене состава».
ALTER TABLE monitoring.score_history ADD COLUMN note text;
