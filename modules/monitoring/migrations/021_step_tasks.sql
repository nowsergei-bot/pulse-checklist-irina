-- Шаг балла в задании (задание Иры 15.12): блоки «Модуля 2» 11 класса «Grammar, повышенный, 26-30» и
-- «Vocabulary, повышенный, 36-40» стоят по 2 балла за задание, поэтому в блоке допустимы только 0, 2, 4, 6, 8, 10.
-- Как «можно 0,5» (011) и «только 0 или максимум» (017), это не содержание спецификации: правило хранится отдельно,
-- ставится при загрузке файла по столбцу G («0 / 2 / 4 / 6 / 8 / 10») и меняется data_admin на странице спецификации,
-- в том числе в утверждённой версии. У задания одно правило. Максимум делится на шаг.

CREATE TABLE monitoring.step_tasks (
 task_id integer PRIMARY KEY REFERENCES monitoring.spec_tasks(id) ON DELETE CASCADE,
 step integer NOT NULL CHECK (step >= 2),
 updated_by integer NOT NULL,
 updated_by_name text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Проверка балла: версия группы (016), максимум, целый балл без отметки «0,5» (011), «только 0 или максимум» (017),
-- шаг (021). В сообщениях название задания, чтобы учитель видел, где ошибка.
CREATE OR REPLACE FUNCTION monitoring.check_task_score() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
 task_max integer;
 task_version integer;
 task_title text;
 task_step integer;
BEGIN
 SELECT max_points, version_id, title INTO task_max, task_version, task_title FROM monitoring.spec_tasks WHERE id = NEW.task_id;
 IF task_version IS DISTINCT FROM monitoring.group_spec_version(NEW.work_id, NEW.group_id) THEN
  RAISE EXCEPTION 'Задание не относится к спецификации этой работы.'
   USING ERRCODE = 'check_violation';
 END IF;
 IF NEW.score IS NOT NULL AND NEW.score > task_max THEN
  RAISE EXCEPTION 'Задание %: балл % больше максимума задания (%).', task_title, NEW.score, task_max
   USING ERRCODE = 'check_violation';
 END IF;
 IF NEW.score IS NOT NULL AND NEW.score <> trunc(NEW.score)
    AND NOT EXISTS (SELECT 1 FROM monitoring.half_point_tasks h WHERE h.task_id = NEW.task_id) THEN
  RAISE EXCEPTION 'Задание %: балл только целый.', task_title
   USING ERRCODE = 'check_violation';
 END IF;
 IF NEW.score IS NOT NULL AND NEW.score <> 0 AND NEW.score <> task_max
    AND EXISTS (SELECT 1 FROM monitoring.zero_or_max_tasks z WHERE z.task_id = NEW.task_id) THEN
  RAISE EXCEPTION 'Задание %: можно только 0 или %.', task_title, task_max
   USING ERRCODE = 'check_violation';
 END IF;
 SELECT step INTO task_step FROM monitoring.step_tasks s WHERE s.task_id = NEW.task_id;
 IF NEW.score IS NOT NULL AND task_step IS NOT NULL AND mod(NEW.score::numeric, task_step) <> 0 THEN
  RAISE EXCEPTION 'Задание %: балл с шагом % (0, %, % ... %).', task_title, task_step, task_step, 2 * task_step, task_max
   USING ERRCODE = 'check_violation';
 END IF;
 RETURN NEW;
END $$;
