-- Модуль 2 (задание Иры 08.12): допустимые значения задания и номер в бланке теста.
--
-- 1. «Только 0 или максимум»: например, задания 11 класса на 2 балла, где частичного балла нет (0 или 2).
--    Как и «можно 0,5» (миграция 011), это не содержание спецификации: отметка хранится отдельно,
--    ставится при загрузке файла по столбцу G «Допустимые значения» и меняется data_admin на странице спецификации,
--    в том числе в утверждённой версии. У одного задания либо «0,5», либо «0 или максимум».
-- 2. Номер в бланке теста (Ex 6, 3; Grammar Task 2, 7): подсказка учителю на экране ввода, в расчётах не участвует.
--    Столбец H шаблона, записывается вместе с заданиями версии.

CREATE TABLE monitoring.zero_or_max_tasks (
 task_id integer PRIMARY KEY REFERENCES monitoring.spec_tasks(id) ON DELETE CASCADE,
 updated_by integer NOT NULL,
 updated_by_name text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE monitoring.spec_tasks ADD COLUMN blank_label text;

-- Проверка балла: версия группы (016), максимум, целый балл без отметки «0,5» (011), «только 0 или максимум» (017).
-- В сообщениях название задания, чтобы учитель видел, где ошибка.
CREATE OR REPLACE FUNCTION monitoring.check_task_score() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
 task_max integer;
 task_version integer;
 task_title text;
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
 RETURN NEW;
END $$;
