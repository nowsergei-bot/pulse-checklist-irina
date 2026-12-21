-- Кабинет учителя PROspeaking: попытки и ответы устной части из внешнего тренажёра.
-- Только добавление таблиц, прежние таблицы не меняются. Номера из PROspeaking служат ключами, поэтому
-- повторная загрузка обновляет те же строки. Аудиофайлы в базе не хранятся.

-- Состояние синхронизации: одна строка.
CREATE TABLE monitoring.prospeaking_state (
 id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
 synced_through timestamptz,          -- отметка updated_since для следующей загрузки
 last_success_at timestamptz,
 last_full_at timestamptz,
 needs_full boolean NOT NULL DEFAULT true,
 running_since timestamptz,
 last_error text,                     -- короткий код ошибки, без адресов, ключей и имён
 last_error_at timestamptz,
 counts jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO monitoring.prospeaking_state (id) VALUES (1);

-- Учётная запись PROspeaking и ученик Пульса. ФИО, класс и школа из анкеты лежат здесь только до решения.
CREATE TABLE monitoring.prospeaking_links (
 external_id bigint PRIMARY KEY,
 student_id integer,
 status text NOT NULL CHECK (status IN ('linked', 'pending', 'rejected')),
 how text CHECK (how IN ('auto', 'manual')),
 reason text,
 profile_name text,
 profile_class text,
 profile_school text,
 decided_by integer,
 decided_by_name text,
 decided_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((status = 'linked') = (student_id IS NOT NULL))
);
CREATE INDEX prospeaking_links_student_idx ON monitoring.prospeaking_links (student_id) WHERE status = 'linked';

CREATE TABLE monitoring.prospeaking_attempts (
 id bigint PRIMARY KEY,
 external_id bigint NOT NULL REFERENCES monitoring.prospeaking_links (external_id) ON DELETE CASCADE,
 kind text,
 variant_id bigint,
 variant_title text,
 exam_type text,
 started_at timestamptz,
 finished_at timestamptz,
 updated_at timestamptz NOT NULL
);
CREATE INDEX prospeaking_attempts_owner_idx ON monitoring.prospeaking_attempts (external_id);

CREATE TABLE monitoring.prospeaking_answers (
 id bigint PRIMARY KEY,
 attempt_id bigint NOT NULL REFERENCES monitoring.prospeaking_attempts (id) ON DELETE CASCADE,
 task_id bigint,
 task_type text,
 task_title text,
 task_number smallint,                -- NULL: номер по данным задания определить нельзя
 audio_url text,                      -- только для сервера, в ответы и журналы не попадает
 created_at timestamptz,
 updated_at timestamptz NOT NULL
);
-- Материалы заданий (текст, вопросы, картинки, аудио вопросов) для показа рядом с ответом ученика.
-- Адреса файлов только для сервера: в браузер уходит содержимое, а не ссылка.
CREATE TABLE monitoring.prospeaking_tasks (
 id bigint PRIMARY KEY,
 description text,
 body text,
 questions jsonb NOT NULL DEFAULT '[]',
 images jsonb NOT NULL DEFAULT '[]',
 audio text,
 audio_questions jsonb NOT NULL DEFAULT '[]'
);

CREATE INDEX prospeaking_answers_attempt_idx ON monitoring.prospeaking_answers (attempt_id);
